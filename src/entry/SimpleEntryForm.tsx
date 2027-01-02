import { useMemo, useState, type ReactNode } from "react";

import type { AccountRoots } from "../ledger/accountRoots";
import { includedFiles } from "../ledger/includedFiles";
import { useLedger, type LedgerState } from "../ledger/ledgerContext";
import { useBokiOptions } from "../ledger/useBokiOptions";
import { readLocal } from "../ui/localMemory";
import type { Messages } from "../ui/messages";
import { useUnsavedWork } from "../ui/unsavedWork";
import { useMessages } from "../ui/useMessages";
import { addEntry, type AddEntryResult } from "./addEntry";
import type { BalanceDraft, TransactionDraft } from "./draft";
import { validateDraft } from "./draft";
import type { EntrySaved } from "./EntryForm";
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
import { rememberAccount } from "./recentAccounts";
import { SimpleDetails } from "./SimpleDetails";
import { collectSuggestions } from "./suggestions";
import { SuggestInput } from "./SuggestInput";
import { chooseTarget, TARGET_KEY } from "./target";

/**
 * 狭い画面 (スマホ) の記入。金額を先に打ち、次にどこからどこへかを選ぶ。
 *
 * 詳細のフォームを狭い画面に押し込めるのではなく、順番を変える。片手で持った
 * 端末で最初に分かっているのは金額なので、金額をいちばん大きく、
 * 指の届くところで打てるようにする。勘定科目のような「選ぶもの」は次の段
 * (`SimpleDetails`) にまとめ、打たずに押して選べるようにする。
 *
 * 書けるのは家計簿でいちばん数の多い形だけ (支出・収入と、残高の宣言)。それ
 * 以外を書きたくなったら「詳細」で詳細のフォームに移る。打った金額はそのまま
 * 持っていく (`simpleDraft` が作る draft を seed として渡す)。
 *
 * 保存したら金額の段に戻る。次の一件のために空けるのは金額・科目・支払先・摘要で、
 * 日付と向きと出金元は残す。
 *
 * 段を跨いでも状態はこの部品が持つ。段は URL (`?step=details`) にあるので、
 * 端末の戻る操作でも金額の段に戻れる。
 */

/** 簡易で選べる種別。詳細の五つの部分集合。 */
const SIMPLE_KINDS: readonly SimpleKind[] = ["transaction", "balance"];

const DIRECTIONS: readonly SimpleDirection[] = ["expense", "income"];

/** 記入の段。金額を打つ段と、どこからどこへかを決める段 (`SimpleDetails`)。 */
export type SimpleStep = "amount" | "details";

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
  /** 詳細の段に入ったとき、最初に選ぶ欄。 */
  startAt: "account" | "funding";
  /** 勘定科目の一覧で、いま開いている階層の経路。 */
  drillPath: readonly string[];
  /** 段を移る。進むときは履歴に積み、戻るときは積まない。 */
  onStep(step: SimpleStep, options?: { replace?: boolean }): void;
  /** 子を持つ科目を開いて下の階層へ移る。 */
  onDrillOpen(account: string): void;
  /** 一つ上の階層へ戻る。 */
  onDrillBack(): void;
  /** 階層を根の直下に戻す。 */
  onDrillReset(): void;
  /**
   * 詳細のフォームに移るときに呼び出す関数。打ちかけの記入を draft で渡し、
   * 置いた側はそれを seed にして詳細を出す。
   */
  onDetailed(draft: TransactionDraft | BalanceDraft): void;
  /** 保存できたときに呼び出す。行き先 (仕訳帳など) は置いた側が決める。 */
  onSaved?(saved: EntrySaved): void;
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
  startAt,
  drillPath,
  onStep,
  onDrillOpen,
  onDrillBack,
  onDrillReset,
  onDetailed,
  onSaved,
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
  const candidates = useMemo(
    () => includedFiles(files, snapshot.entryPoint),
    [files, snapshot],
  );
  const currency = suggestions.currencies[0] ?? "";
  const blank = useMemo(() => emptySimple(today(), currency), [currency]);

  const [form, setForm] = useState<SimpleState>(() => initial ?? blank);
  // 通貨を打ち替えているあいだだけ、金額の脇が入力欄になる
  const [editingCurrency, setEditingCurrency] = useState(false);
  const [saving, setSaving] = useState(false);
  // 保存の結果。次の一件を打ち始めるまで、金額の段に出しておく
  const [result, setResult] = useState<SaveResult | undefined>(undefined);
  // 失っても困らない中身。詳細から打ちかけを持ってきたときも空と比べるので、
  // 持ってきた分は未保存の入力になる
  const [settled, setSettled] = useState(() => typedContent(blank));
  useUnsavedWork(saving || typedContent(form) !== settled);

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

  // 式を打っている途中か。次の段へ進めるのは、式を計算して一つの数にしてから
  const pending = hasOperator(form.amount);

  /** 打った式を一つの数に畳んでから次へ進む。 */
  const settle = (): SimpleState => {
    const settled = { ...form, amount: evaluate(form.amount) };
    setForm(settled);
    return settled;
  };

  // 同じところを往復しても履歴が積もらないようにする
  const backToAmount = () => onStep("amount", { replace: true });

  /**
   * 記入を台帳に書く。
   *
   * 取引先と摘要は、いま欄に見えている字を受け取る。変換中の字はまだ `form` に
   * 入っていないので、`form` だけを見ると保存から漏れる。
   */
  const submit = async (typed: Pick<SimpleState, "payee" | "narration">) => {
    const written = { ...form, ...typed };
    const draft = simpleDraft(written);
    setForm(written);
    if (validateDraft(draft, roots).length > 0) return;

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
      setResult({ ...outcome, file: target, form: written });
      if (outcome.status !== "saved") return;

      // 書けたものだけを覚える。次の記入で「最近使用」の先頭に出る
      rememberAccount("account", written.account);
      if (written.kind === "transaction") {
        rememberAccount("funding", written.funding);
      }

      // 次の一件へ。日付と向きと出金元は残す (同じ日に同じ財布から続く)
      const next = {
        ...written,
        amount: "",
        account: "",
        payee: "",
        narration: "",
      };
      setForm(next);
      // 残した出金元などは、いま保存した記入と同じもの
      setSettled(typedContent(next));
      if (onSaved !== undefined) {
        onSaved({ file: target, before: outcome.before, after: outcome.after });
        return;
      }
      // 書き終えた段へ「戻る」で戻らないよう、履歴は置き換える
      backToAmount();
    } finally {
      setSaving(false);
    }
  };

  /**
   * 取り消せる保存の結果。書いたものがそのまま残っているときだけ揃う (誰かが
   * そのファイルを触ったあとに戻すと、その編集まで消してしまう)。
   */
  const undo =
    result?.status === "saved" && files[result.file] === result.after
      ? result
      : undefined;

  /** 台帳を保存の直前の本文に戻し、打っていた内容も欄に戻す。 */
  const cancelSaved = async (saved: NonNullable<typeof undo>) => {
    setSaving(true);
    try {
      await save(saved.file, saved.before);
      setForm(saved.form);
      // 台帳から消えたので、欄に戻した中身はまた未保存になる
      setSettled(typedContent(emptySimple(today(), currency)));
      setResult(undefined);
    } finally {
      setSaving(false);
    }
  };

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

            {/* 保存の知らせは金額の上に置き、そのぶん金額の余白を詰める。
                知らせが出入りしても、テンキーの位置が動かない */}
            {result?.status === "saved" && (
              <Outcome
                result={result}
                m={m}
                onCancel={undo && (() => void cancelSaved(undo))}
                disabled={saving}
              />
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

            {result && result.status !== "saved" && (
              <Outcome result={result} m={m} />
            )}
          </div>
        </>
      ) : (
        <SimpleDetails
          form={form}
          amount={
            form.amount === ""
              ? "0"
              : showAmount(form.amount, options.thousandsSeparator)
          }
          problems={validateDraft(simpleDraft(form), roots)}
          saving={saving}
          startAt={startAt}
          choices={accountRootsFor(form, roots)}
          roots={roots}
          suggestions={suggestions}
          directives={snapshot.directives}
          head={
            <StepHead
              icon={<BackIcon />}
              label={m.entry.simple.back}
              title={m.nav.newEntry}
              onPress={backToAmount}
              onDetailed={() => onDetailed(simpleDraft(form))}
            />
          }
          failure={
            result &&
            result.status !== "saved" && <Outcome result={result} m={m} />
          }
          drillPath={drillPath}
          onDrillOpen={onDrillOpen}
          onDrillBack={onDrillBack}
          onDrillReset={onDrillReset}
          onUpdate={update}
          onEditAmount={backToAmount}
          onSave={(typed) => void submit(typed)}
        />
      )}
    </div>
  );
}

/**
 * 段の頭の行。左に戻る (または閉じる) 印、その右にいまの段の名前、右端に詳細の
 * フォームへ移るボタンを置く。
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
  /** 詳細のフォームへ移る。 */
  onDetailed(): void;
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
      <button type="button" className="mode-switch" onClick={onDetailed}>
        {m.entry.simple.detailed}
      </button>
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

/** 保存の結果と、書き込み先・書いた内容。内容は取り消したときに欄へ戻す。 */
type SaveResult = AddEntryResult & { file: string; form: SimpleState };

/** 保存の結果。書けたときは書き込み先と取り消しを、駄目だったときは誤りを出す。 */
function Outcome({
  result,
  m,
  onCancel,
  disabled = false,
}: {
  result: SaveResult;
  m: Messages;
  /** 書いた記入を取り消せるときだけ渡ってくる。 */
  onCancel?: () => void;
  disabled?: boolean;
}) {
  if (result.status === "saved") {
    return (
      <div className="notice entry-saved" role="status">
        <p>{m.entry.savedTo(result.file)}</p>
        {onCancel && (
          <button
            type="button"
            className="link-button"
            disabled={disabled}
            onClick={onCancel}
          >
            {m.entry.cancelSaved}
          </button>
        )}
      </div>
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
