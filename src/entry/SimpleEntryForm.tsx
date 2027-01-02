import {
  useEffect,
  useMemo,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";

import type { AccountRoots } from "../ledger/accountRoots";
import { includedFiles } from "../ledger/includedFiles";
import { useLedger, type LedgerState } from "../ledger/ledgerContext";
import { useBokiOptions } from "../ledger/useBokiOptions";
import { readLocal } from "../ui/localMemory";
import type { Messages } from "../ui/messages";
import { useSoftKeyboardVisible } from "../ui/softKeyboard";
import { useUnsavedWork } from "../ui/unsavedWork";
import { useMessages } from "../ui/useMessages";
import { rootBranches, under, type AccountBranch } from "./accountGroups";
import { addEntry, type AddEntryResult } from "./addEntry";
import type { BalanceDraft, TransactionDraft } from "./draft";
import { validateDraft } from "./draft";
import { BackspaceButton, Keypad } from "./Keypad";
import {
  evaluate,
  hasOperator,
  pressKey,
  showAmount,
  type KeypadKey,
} from "./keypad";
import {
  emptySimple,
  simpleDraft,
  type SimpleDirection,
  type SimpleKind,
  type SimpleState,
} from "./simpleDraft";
import {
  quickAccounts,
  readRecent,
  recentIn,
  rememberAccount,
  shortName,
} from "./recentAccounts";
import { collectSuggestions, recentPayees } from "./suggestions";
import { SuggestInput } from "./SuggestInput";
import { chooseTarget, TARGET_KEY } from "./target";

/**
 * 狭い画面 (スマホ) の記入。金額を先に打ち、次にどこからどこへかを選ぶ。
 *
 * 詳細のフォームを狭い画面に押し込めるのではなく、順番を変える。片手で持った
 * 端末で最初に分かっているのは金額なので、金額をいちばん大きく、
 * 指の届くところで打てるようにする。勘定科目のような「選ぶもの」は次の段にまとめ、
 * 打たずに押して選べるようにする。
 *
 * 書けるのは家計簿でいちばん数の多い形だけ (支出・収入と、残高の宣言)。それ
 * 以外を書きたくなったら「詳細」で詳細のフォームに移る。打った金額はそのまま
 * 持っていく (`simpleDraft` が作る draft を seed として渡す)。
 *
 * 保存したら金額の段に戻る。次の一件のために空けるのは金額・科目・支払先で、
 * 日付と向きと出金元は残す。
 *
 * 段を跨いでも状態はこの部品が持つ。段は URL (`?step=details`) にあるので、
 * 端末の戻る操作でも金額の段に戻れる。
 */

/** 簡易で選べる種別。詳細の五つの部分集合。 */
const SIMPLE_KINDS: readonly SimpleKind[] = ["transaction", "balance"];

const DIRECTIONS: readonly SimpleDirection[] = ["expense", "income"];

/**
 * 記入の段。
 *
 * 金額を打つ段、どこからどこへかを決める段、そして勘定科目と出金元を選ぶ段。
 * 選ぶものは画面いっぱいの一覧にする。狭い画面では、選択肢を小さな窓に
 * 押し込めるより、画面ごと入れ替えたほうが選びやすい。
 */
export type SimpleStep = "amount" | "details" | "account" | "funding";

function tabId(kind: SimpleKind): string {
  return `simple-tab-${kind}`;
}

const PANEL_ID = "simple-panel";

/** 矢印キーで隣の種別へ。タブの作法 (WAI-ARIA) に合わせ、端では折り返す。 */
function neighbour(kind: SimpleKind, key: string): SimpleKind | undefined {
  const at = SIMPLE_KINDS.indexOf(kind);
  switch (key) {
    case "ArrowRight":
    case "ArrowDown":
      return SIMPLE_KINDS[(at + 1) % SIMPLE_KINDS.length];
    case "ArrowLeft":
    case "ArrowUp":
      return SIMPLE_KINDS[(at - 1 + SIMPLE_KINDS.length) % SIMPLE_KINDS.length];
    default:
      return undefined;
  }
}

function today(): string {
  return new Date().toLocaleDateString("sv-SE");
}

/**
 * 利用者が打つ・選ぶ欄の中身を、突き合わせられる形にする。初めから値の入っている
 * 種別・向き・日付は、選び直しても失うものが無いので含めない。
 */
function typedContent(form: SimpleState): string {
  return JSON.stringify([
    form.amount,
    form.currency,
    form.account,
    form.funding,
    form.payee,
    form.narration,
  ]);
}

/**
 * 金額を持つ側の科目。
 *
 * 支出は費用を先頭に、資産・負債も含める（電子マネーへのチャージやカード引き落とし、
 * 同一口座間の記帳も簡易入力でそのまま書けるようにする）。収入は収入のみ、残高は口座。
 */
function accountRootsFor(
  form: SimpleState,
  roots: AccountRoots,
): { account: string[]; funding: string[] } {
  if (form.kind === "balance") {
    return { account: [roots.assets, roots.liabilities], funding: [] };
  }
  return {
    account:
      form.direction === "expense"
        ? [roots.expenses, roots.assets, roots.liabilities]
        : [roots.income],
    // 出金元も入金先も、財布か口座かカード
    funding: [roots.assets, roots.liabilities],
  };
}

export type SimpleEntryFormProps = {
  /** 詳細から戻ってきたときの、写した状態。無ければ空から始める。 */
  initial?: SimpleState;
  /** いま出ている段。URL が正で、端末の戻る操作でも変わる。 */
  step: SimpleStep;
  /** 段を移る。進むときは履歴に積み、戻るときは積まない。 */
  onStep(step: SimpleStep, options?: { replace?: boolean }): void;
  /**
   * 詳細のフォームに移るときに呼び出す関数。打ちかけの記入を draft で渡し、
   * 置いた側はそれを seed にして詳細を出す。
   */
  onDetailed(draft: TransactionDraft | BalanceDraft): void;
  /** 記入をやめる。どこへ戻るかは置いた側が決める。 */
  onClose(): void;
};

/** 通貨を台帳から採るので、台帳が読めてから組み立てる (`EntryForm` と同じ)。 */
export function SimpleEntryForm(props: SimpleEntryFormProps) {
  const { state } = useLedger();
  const m = useMessages();

  if (state.status === "loading") {
    return <p className="notice">{m.status.loading}</p>;
  }
  if (state.status === "failed") {
    return <p className="notice error">{state.message}</p>;
  }

  return <LoadedSimpleForm ledger={state} {...props} />;
}

function LoadedSimpleForm({
  ledger,
  initial,
  step,
  onStep,
  onDetailed,
  onClose,
}: SimpleEntryFormProps & {
  ledger: Extract<LedgerState, { status: "ready" }>;
}) {
  const { check, save, accountOrder } = useLedger();
  const { options } = useBokiOptions();
  const m = useMessages();

  const { snapshot, files } = ledger;
  const roots = snapshot.accountRoots;

  const suggestions = useMemo(
    () =>
      collectSuggestions(
        snapshot.directives,
        snapshot.options,
        accountOrder,
        roots,
      ),
    [snapshot, accountOrder, roots],
  );
  const latelyPaid = useMemo(
    () => recentPayees(snapshot.directives, today(), QUICK_PAYEES),
    [snapshot],
  );
  const candidates = useMemo(
    () => includedFiles(files, snapshot.entryPoint),
    [files, snapshot],
  );
  const currency = suggestions.currencies[0] ?? "";

  const [form, setForm] = useState<SimpleState>(
    () => initial ?? emptySimple(today(), currency),
  );
  // 通貨を打ち替えているあいだだけ、金額の脇が入力欄になる
  const [editingCurrency, setEditingCurrency] = useState(false);
  const [saving, setSaving] = useState(false);
  // 保存の結果。次の一件を打ち始めるまで、金額の段に出しておく
  const [result, setResult] = useState<
    (AddEntryResult & { file: string }) | undefined
  >(undefined);
  // 失っても困らない中身。詳細から打ちかけを持ってきたときも空と比べるので、
  // 持ってきた分は未保存の入力になる
  const [settled, setSettled] = useState(() =>
    typedContent(emptySimple(today(), currency)),
  );
  useUnsavedWork(saving || typedContent(form) !== settled);

  // キーボードが出たら、打っている欄を見える範囲の上へ送る。欄の下に開く
  // サジェストまで、キーボードに隠れずに見えるようにする
  const keyboardVisible = useSoftKeyboardVisible();
  useEffect(() => {
    if (!keyboardVisible) return;
    document.activeElement
      ?.closest(".simple-field")
      ?.scrollIntoView({ block: "start" });
  }, [keyboardVisible]);

  const target = chooseTarget(candidates, {
    chosen: readLocal(TARGET_KEY),
    defaultFile: options.defaultFile,
    entryPoint: snapshot.entryPoint,
  });

  const update = (patch: Partial<SimpleState>) => {
    setForm((current) => ({ ...current, ...patch }));
    // 打ち始めたら、前の一件の知らせは引っ込める
    setResult(undefined);
  };
  const press = (key: KeypadKey) =>
    update({ amount: pressKey(form.amount, key) });

  const draft = simpleDraft(form);
  // 勘定科目などは一覧から選ぶので、起こりうる誤りは「まだ選んでいない」だけ。
  // 誤りの文言は出さず、揃うまで保存を押せなくする
  const ready = validateDraft(draft, roots).length === 0;
  const choices = accountRootsFor(form, roots);

  // 式を打っている途中か。次の段へ進めるのは、式を計算して一つの数にしてから
  const pending = hasOperator(form.amount);

  /** 打った式を一つの数に畳んでから次へ進む。 */
  const settle = (): SimpleState => {
    const settled = { ...form, amount: evaluate(form.amount) };
    setForm(settled);
    return settled;
  };

  const submit = async () => {
    setSaving(true);
    try {
      const outcome = await addEntry(draft, {
        files,
        target,
        roots,
        currencyColumn: options.currencyColumn,
        errors: snapshot.errors,
        check,
        save,
      });
      setResult({ ...outcome, file: target });
      if (outcome.status !== "saved") return;

      // 書けたものだけを覚える。次の記入で選択画面の頭に出る
      rememberAccount("account", form.account);
      if (form.kind === "transaction") {
        rememberAccount("funding", form.funding);
      }

      // 次の一件へ。日付と向きと出金元は残す (同じ日に同じ財布から続く)
      const cleared = { amount: "", account: "", payee: "" };
      setForm((current) => ({ ...current, ...cleared }));
      // 残した出金元などは、いま保存した記入と同じもの
      setSettled(typedContent({ ...form, ...cleared }));
      // 書き終えた段へ「戻る」で戻らないよう、履歴は置き換える
      onStep("amount", { replace: true });
    } finally {
      setSaving(false);
    }
  };

  if (step === "account" || step === "funding") {
    const choosing = step === "account";
    const label = choosing
      ? m.entry.account
      : form.direction === "expense"
        ? m.entry.simple.from
        : m.entry.simple.into;

    return (
      <div className="simple-entry" data-step={step}>
        <StepHead
          icon={<BackIcon />}
          label={m.entry.simple.back}
          title={label}
          onPress={() => onStep("details", { replace: true })}
        />

        <AccountPicker
          label={label}
          options={under(
            suggestions.accounts,
            choosing ? choices.account : choices.funding,
          )}
          recent={readRecent(choosing ? "account" : "funding")}
          roots={roots}
          rootOrder={choosing ? choices.account : choices.funding}
          value={choosing ? form.account : form.funding}
          onChoose={(account) => {
            update(choosing ? { account } : { funding: account });
            // 選んだら元の段へ。往復で履歴を積まない
            onStep("details", { replace: true });
          }}
        />
      </div>
    );
  }

  return (
    <div className="simple-entry" data-step={step}>
      {step === "amount" ? (
        <>
          {/* 入口の段なので、戻るのではなく閉じる */}
          <StepHead
            icon={<CloseIcon />}
            label={m.entry.close}
            title={m.nav.newEntry}
            onPress={onClose}
            onDetailed={() => onDetailed(simpleDraft(settle()))}
          />

          <div
            className="entry-kind"
            role="tablist"
            aria-label={m.entry.kind}
            onKeyDown={(event) => {
              const next = neighbour(form.kind, event.key);
              if (next === undefined) return;
              event.preventDefault();
              update({ kind: next });
              // 選んだタブへ焦点を移す (roving tabindex)
              document.getElementById(tabId(next))?.focus();
            }}
          >
            {SIMPLE_KINDS.map((kind) => (
              <button
                key={kind}
                type="button"
                id={tabId(kind)}
                role="tab"
                aria-selected={form.kind === kind}
                aria-controls={PANEL_ID}
                tabIndex={form.kind === kind ? 0 : -1}
                onClick={() => update({ kind })}
              >
                {m.entry.kinds[kind]}
              </button>
            ))}
          </div>

          <div
            className="simple-panel"
            id={PANEL_ID}
            role="tabpanel"
            aria-labelledby={tabId(form.kind)}
          >
            {/* 残高の宣言に向きは無い (その口座にいくらあるか、を書くだけ) */}
            {form.kind === "transaction" && (
              <div
                className="simple-direction"
                role="group"
                aria-label={m.entry.simple.direction}
              >
                {DIRECTIONS.map((direction) => (
                  <button
                    key={direction}
                    type="button"
                    className="toggle"
                    aria-pressed={form.direction === direction}
                    onClick={() => update({ direction })}
                  >
                    {m.entry.simple[direction]}
                  </button>
                ))}
              </div>
            )}

            {/* 打つたびに読み上げられるよう <output> にする */}
            <output className="simple-amount" aria-label={m.entry.amount}>
              {/* 通貨は押すと打ち替えられる。旅先の記入もここで書けるように */}
              {editingCurrency ? (
                <SuggestInput
                  options={suggestions.currencies}
                  value={form.currency}
                  onChange={(next) => update({ currency: next })}
                  label={m.entry.currency}
                  field="currency"
                  onBlur={() => {
                    // 空のままにはしない。消したら台帳の通貨に戻す
                    if (form.currency.trim() === "") update({ currency });
                    setEditingCurrency(false);
                  }}
                />
              ) : (
                <button
                  type="button"
                  className="currency"
                  aria-label={m.entry.currency}
                  onClick={() => setEditingCurrency(true)}
                >
                  {form.currency}
                </button>
              )}
              <span className="number">
                {form.amount === ""
                  ? "0"
                  : showAmount(form.amount, options.thousandsSeparator)}
              </span>
              {/* 打ち直すときは、一字ずつ消さずにここでまとめて消す */}
              {form.amount !== "" && (
                <button
                  type="button"
                  className="simple-clear"
                  aria-label={m.entry.simple.clear}
                  onClick={() => update({ amount: "" })}
                >
                  ×
                </button>
              )}
            </output>

            <Keypad onPress={press} />

            {/* 打ち終わりの行。真ん中に次へ、右端に一字消す */}
            <div className="keypad-actions">
              {/* 式を打っているあいだは「=」。式を一つの数にしてから次の段へ
                  進む。「=」は「次へ」と同じ場所に出す */}
              <button
                type="button"
                className={pending ? "simple-next simple-equals" : "simple-next"}
                // 次へ進めるのは、金額を打ってから
                disabled={form.amount === ""}
                aria-label={pending ? m.entry.simple.equals : undefined}
                onClick={() => {
                  const settled = settle();
                  // 畳んだだけ。結果を見てから次へ進んでもらう
                  if (pending) return;
                  // 数にならない式 (0 で割ったなど) は畳めない。打ち直してもらう
                  if (settled.amount === "") return;
                  onStep("details");
                }}
              >
                {pending ? "=" : m.entry.simple.next}
              </button>
              <BackspaceButton onPress={() => press("backspace")} />
            </div>

            {result && <Outcome result={result} m={m} />}
          </div>
        </>
      ) : (
        <div className="simple-details">
          <StepHead
            icon={<BackIcon />}
            label={m.entry.simple.back}
            title={m.nav.newEntry}
            // 同じところを往復しても履歴が積もらないようにする
            onPress={() => onStep("amount", { replace: true })}
            onDetailed={() => onDetailed(simpleDraft(form))}
          />

          {/* 上から、打ってきたもの (額) と、この段で決めるもの */}
          <div className="simple-fields">
            {/* 額は表示だけで、直すのは金額の段に戻ってから。日付は今日のままの
                ことが多いので、狭い画面では額と一行に並べる */}
            <div className="simple-summary">
              <p className="simple-amount" aria-label={m.entry.amount}>
                <span className="currency">{form.currency}</span>
                <span className="number">
                  {showAmount(form.amount, options.thousandsSeparator)}
                </span>
              </p>

              <label>
                <span className="label">{m.entry.date}</span>
                <input
                  type="date"
                  value={form.date}
                  onChange={(event) => update({ date: event.target.value })}
                />
              </label>
            </div>

            {/* 押すだけで決まる必須の欄を上に、打つ欄 (空でもよい) を下に置く。
                いつもの記入なら、キーボードを出さずに保存まで進める */}
            <AccountField
              label={m.entry.account}
              value={form.account}
              options={under(suggestions.accounts, choices.account)}
              recent={readRecent("account")}
              onChoose={(account) => update({ account })}
              onOpen={() => onStep("account")}
            />

            {form.kind === "transaction" && (
              <>
                <AccountField
                  label={
                    form.direction === "expense"
                      ? m.entry.simple.from
                      : m.entry.simple.into
                  }
                  value={form.funding}
                  options={under(suggestions.accounts, choices.funding)}
                  recent={readRecent("funding")}
                  onChoose={(funding) => update({ funding })}
                  onOpen={() => onStep("funding")}
                />

                <div className="simple-field">
                  <label>
                    <span className="label">{m.entry.payee}</span>
                    <SuggestInput
                      options={suggestions.payees}
                      value={form.payee}
                      onChange={(payee) => update({ payee })}
                      label={m.entry.payee}
                      field="payee"
                      // 支払先は空のままでよい。何も打っていないうちは候補を出さない
                      suggestOnEmpty={false}
                    />
                  </label>
                  <QuickChips
                    label={m.entry.payee}
                    chips={latelyPaid.map((payee) => ({
                      value: payee,
                      name: payee,
                    }))}
                    value={form.payee}
                    onChoose={(payee) => update({ payee })}
                  />
                </div>

                <div className="simple-field">
                  <label>
                    <span className="label">{m.entry.narration}</span>
                    <input
                      value={form.narration}
                      onChange={(event) =>
                        update({ narration: event.target.value })
                      }
                    />
                  </label>
                </div>
              </>
            )}
          </div>

          <div className="simple-actions">
            <button
              type="button"
              className="simple-next"
              disabled={!ready || saving}
              onClick={() => void submit()}
            >
              {saving ? m.entry.saving : m.entry.save}
            </button>
          </div>

          {result && result.status !== "saved" && <Outcome result={result} m={m} />}
        </div>
      )}
    </div>
  );
}

/**
 * 段の頭の行。左に戻る (または閉じる) 印、その右にいまの段の名前。記入の段では
 * 右端に、詳細のフォームへ移るボタンを置く。
 *
 * 上のバーの直下に固定する (sticky)。
 */
function StepHead({
  icon,
  label,
  title,
  onPress,
  onDetailed,
}: {
  icon: ReactNode;
  /** 読み上げに出す、印の意味 (戻る・閉じる)。 */
  label: string;
  title: string;
  onPress(): void;
  /** 詳細のフォームへ移る。渡さない段 (勘定科目の選択) ではボタンを出さない。 */
  onDetailed?(): void;
}) {
  const m = useMessages();

  return (
    <div className="step-head">
      <button
        type="button"
        className="step-back"
        aria-label={label}
        onClick={onPress}
      >
        {icon}
      </button>
      <h2>{title}</h2>
      {onDetailed && (
        <button type="button" className="mode-switch" onClick={onDetailed}>
          {m.entry.simple.detailed}
        </button>
      )}
    </div>
  );
}

/** 記入をやめて、元いた画面に戻る印。 */
function CloseIcon() {
  return (
    <svg
      viewBox="0 0 16 16"
      width="18"
      height="18"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      aria-hidden="true"
    >
      <path d="M3.5 3.5 12.5 12.5M12.5 3.5 3.5 12.5" />
    </svg>
  );
}

/** 金額の段へ戻る印。SVG で描く (`SyncBar` と同じ)。 */
function BackIcon() {
  return (
    <svg
      viewBox="0 0 16 16"
      width="18"
      height="18"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M13 8H3" />
      <path d="M7 3.5 2.5 8 7 12.5" />
    </svg>
  );
}

/** 欄の下に出しておく候補の数。多いと一画面に収まらない。 */
const QUICK_ACCOUNTS = 6;
const QUICK_PAYEES = 5;

/**
 * 勘定科目の欄。選択画面を開く行の下に、よく使う候補を最初から出しておく。
 *
 * いつもの科目なら一度押すだけで決まり、それ以外は行から選択画面へ移って探す。
 */
function AccountField({
  label,
  value,
  options,
  recent,
  onChoose,
  onOpen,
}: {
  label: string;
  value: string;
  options: readonly string[];
  recent: readonly string[];
  onChoose(account: string): void;
  onOpen(): void;
}) {
  const m = useMessages();
  const accounts = quickAccounts(recent, options, QUICK_ACCOUNTS);

  return (
    <div className="simple-field">
      <ChoiceRow
        label={label}
        value={value}
        unset={m.entry.simple.unset}
        onOpen={onOpen}
      />
      <QuickChips
        label={label}
        chips={accounts.map((account) => ({
          value: account,
          name: shortName(account, accounts),
        }))}
        value={value}
        onChoose={onChoose}
      />
    </div>
  );
}

/** 押すとその場で欄に入る候補。欄に入っているものは押した状態で出す。 */
function QuickChips({
  label,
  chips,
  value,
  onChoose,
}: {
  label: string;
  /** `value` が欄に入る値、`name` が見せる短い名前。 */
  chips: readonly { value: string; name: string }[];
  value: string;
  onChoose(value: string): void;
}) {
  const m = useMessages();
  if (chips.length === 0) return null;

  return (
    <div
      className="simple-quick-chips"
      role="group"
      aria-label={m.entry.simple.candidates(label)}
    >
      {chips.map((chip) => (
        <button
          key={chip.value}
          type="button"
          title={chip.value}
          aria-pressed={value === chip.value}
          onClick={() => onChoose(chip.value)}
        >
          {chip.name}
        </button>
      ))}
    </div>
  );
}

/**
 * 勘定科目を選ぶ行。押すと選択画面へ移る。
 *
 * 欄の見出しと、いま選んでいるものを一行に出す。選んでいなければそう出す。
 */
function ChoiceRow({
  label,
  value,
  unset,
  onOpen,
}: {
  label: string;
  value: string;
  unset: string;
  onOpen(): void;
}) {
  return (
    <button type="button" className="simple-choice" onClick={onOpen}>
      <span className="label">{label}</span>
      <span className="value" data-unset={value === ""}>
        {value === "" ? unset : value}
      </span>
    </button>
  );
}

/** 「最近使った」に出す数。 */
const RECENT_SHOWN = 8;

/**
 * 選べる勘定科目。画面いっぱいに並べ、押すと選んで元の段に戻る。
 *
 * 二段にする。上はこの端末で最近使ったもの、下は台帳にあるすべてで、こちらは
 * 根ごとに分ける。選べるのは台帳にある科目だけで、新しい科目を使う記入は詳細の
 * フォームで行う。
 */
function AccountPicker({
  label,
  options,
  recent,
  roots,
  rootOrder,
  value,
  onChoose,
}: {
  label: string;
  options: readonly string[];
  recent: readonly string[];
  roots: AccountRoots;
  rootOrder?: readonly string[];
  value: string;
  onChoose(account: string): void;
}) {
  const { accountOrder } = useLedger();
  const m = useMessages();
  const lately = recentIn(recent, options, RECENT_SHOWN);

  return (
    <div className="account-picker">
      <section aria-label={m.entry.simple.recent}>
        <h3>{m.entry.simple.recent}</h3>
        {lately.length === 0 ? (
          <p className="notice">{m.entry.simple.noRecent(label)}</p>
        ) : (
          <AccountList options={lately} value={value} onChoose={onChoose} />
        )}
      </section>

      <section aria-label={m.entry.simple.all}>
        <h3>{m.entry.simple.all}</h3>
        {/* 根 (資産・負債・費用…) を頭にした木。名前は台帳に書いてあるとおり */}
        <AccountTree
          branches={rootBranches(options, roots, accountOrder, rootOrder)}
          value={value}
          onChoose={onChoose}
        />
      </section>
    </div>
  );
}

function AccountList({
  options,
  value,
  onChoose,
}: {
  options: readonly string[];
  value: string;
  onChoose(account: string): void;
}) {
  return (
    <ul>
      {options.map((account) => (
        <li key={account}>
          <button
            type="button"
            aria-current={account === value}
            onClick={() => onChoose(account)}
          >
            {account}
          </button>
        </li>
      ))}
    </ul>
  );
}

/**
 * 一覧の中身。親子のまま、字下げで並べる。
 *
 * 出すのは末尾の区分だけ。
 * 台帳に無い中継ぎの節は、押せない見出しとして置く。
 */
function AccountTree({
  branches,
  value,
  onChoose,
  depth = 0,
}: {
  branches: readonly AccountBranch[];
  value: string;
  onChoose(account: string): void;
  /**
   * 根からの深さ。子を持つ行は、スクロールしているあいだ上に固定される (sticky)。
   * 固定される高さを深さで決めるので、CSS に渡す (`--depth`)。
   */
  depth?: number;
}) {
  return (
    <ul className={depth === 0 ? "account-tree" : undefined}>
      {branches.map((branch) => {
        const parent = branch.children.length > 0;
        const at = { "--depth": depth } as CSSProperties;

        return (
          <li key={branch.account} className={parent ? "has-children" : undefined}>
            {branch.selectable ? (
              <button
                type="button"
                style={at}
                aria-current={branch.account === value}
                onClick={() => onChoose(branch.account)}
              >
                {branch.name}
              </button>
            ) : (
              <p className="branch" style={at}>
                {branch.name}
              </p>
            )}
            {parent && (
              <AccountTree
                branches={branch.children}
                value={value}
                onChoose={onChoose}
                depth={depth + 1}
              />
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** 保存の結果。書けたときは書き込み先を、駄目だったときは誤りを出す。 */
function Outcome({
  result,
  m,
}: {
  result: AddEntryResult & { file: string };
  m: Messages;
}) {
  if (result.status === "saved") {
    return (
      <p className="notice entry-saved" role="status">
        {m.entry.savedTo(result.file)}
      </p>
    );
  }

  return (
    <div className="notice error" role="alert">
      <p>
        {result.status === "ledger_broken"
          ? m.entry.ledgerBroken
          : m.entry.generatedBroken}
      </p>
      <ul>
        {result.errors.map((error, index) => (
          <li key={index}>{error.message}</li>
        ))}
      </ul>
    </div>
  );
}
