import { useMemo, useState } from "react";

import type { AccountRoots } from "../ledger/accountRoots";
import { includedFiles } from "../ledger/includedFiles";
import { useLedger, type LedgerState } from "../ledger/ledgerContext";
import { useBokiOptions } from "../ledger/useBokiOptions";
import { readLocal } from "../ui/localMemory";
import type { Messages } from "../ui/messages";
import { useMessages } from "../ui/useMessages";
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
import { collectSuggestions } from "./suggestions";
import { SuggestInput } from "./SuggestInput";
import { chooseTarget, TARGET_KEY } from "./target";

/**
 * 狭い画面 (スマホ) の記入。金額を先に打ち、次にどこからどこへかを選ぶ。
 *
 * 詳細のフォームを狭い画面に押し込めるのではなく、順番を変える。片手で持って
 * いる端末で最初に分かっているのは金額なので、それをいちばん大きく、指の届く
 * ところで打てるようにする。勘定科目のような「選ぶもの」は次の段にまとめ、
 * 打たずに押して選べるようにする。
 *
 * 書けるのは家計簿でいちばん数の多い形だけ (支出・収入と、残高の宣言)。それ
 * 以外を書きたくなったら「詳細」で詳細のフォームに移る。打った金額はそのまま
 * 持っていく (`simpleDraft` が作る draft を seed として渡す)。
 *
 * 保存したら金額の段に戻る。次の一件のために空けるのは金額・科目・支払先で、
 * 日付と向きと支払元は残す。同じ日に同じ財布から続けて打つのが普通で、毎回
 * 選び直すほうが手数が多いため。
 *
 * 段を跨いでも状態はこの部品が持つ。段は URL (`?step=details`) にあるので、
 * 端末の戻る操作でも金額の段に戻れる。
 */

/** 簡易で選べる種別。詳細の五つの部分集合。 */
const SIMPLE_KINDS: readonly SimpleKind[] = ["transaction", "balance"];

const DIRECTIONS: readonly SimpleDirection[] = ["expense", "income"];

/** 金額を打つ段と、どこからどこへかを選ぶ段。 */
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

/** その根の下にある勘定科目だけ。選べるものを、いま要る側に絞るため。 */
function under(accounts: readonly string[], roots: readonly string[]): string[] {
  return accounts.filter((account) =>
    roots.some((root) => account === root || account.startsWith(`${root}:`)),
  );
}

/** 金額を持つ側の科目 (支出なら費用、収入なら収入、残高なら口座そのもの)。 */
function accountRootsFor(
  form: SimpleState,
  roots: AccountRoots,
): { account: string[]; funding: string[] } {
  if (form.kind === "balance") {
    return { account: [roots.assets, roots.liabilities], funding: [] };
  }
  return {
    account: [form.direction === "expense" ? roots.expenses : roots.income],
    // 支払元も入金先も、財布か口座かカード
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
   * 詳細のフォームに移る。打ちかけの記入を渡すので、置いた側はそれを seed に
   * して詳細を出す。
   */
  onDetailed(draft: TransactionDraft | BalanceDraft): void;
};

/** 台帳が読めるまでは組み立てない。通貨を台帳から採るため (`EntryForm` と同じ)。 */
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
}: SimpleEntryFormProps & {
  ledger: Extract<LedgerState, { status: "ready" }>;
}) {
  const { check, save } = useLedger();
  const { options } = useBokiOptions();
  const m = useMessages();

  const { snapshot, files } = ledger;
  const roots = snapshot.accountRoots;

  const suggestions = useMemo(
    () => collectSuggestions(snapshot.directives, snapshot.options),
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
  // 選ぶものは一覧から選ぶので、誤りようがあるのは「まだ選んでいない」だけ。
  // 誤りの文言は出さず、揃うまで保存を押せなくする
  const ready = validateDraft(draft, roots).length === 0;
  const choices = accountRootsFor(form, roots);

  // 式を打っている途中か。畳むまでは金額ではないので、次の段へは進めない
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

      // 次の一件へ。日付と向きと支払元は残す (同じ日に同じ財布から続く)
      setForm((current) => ({
        ...current,
        amount: "",
        account: "",
        payee: "",
      }));
      // 書き終えた段はもう用が無いので、履歴には積み直さない
      onStep("amount", { replace: true });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="simple-entry" data-step={step}>
      {step === "amount" ? (
        <>
          <div className="entry-modes">
            {/* 簡易と詳細は同じ記入の二つの見え方なので、種別より上に置く */}
            <button
              type="button"
              className="mode-switch"
              onClick={() => onDetailed(simpleDraft(settle()))}
            >
              {m.entry.simple.detailed}
            </button>
          </div>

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
              {/* 式を打っているあいだは「=」。一度畳んでから次の段へ進む。
                  押す場所は同じなので、指を動かさずに計算して進める */}
              <button
                type="button"
                className={pending ? "simple-next simple-equals" : "simple-next"}
                // 金額を打つための段なので、打つまでは次に進めない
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
          {/* 戻り道は画面の左上。並びには入れず、上のバーのすぐ下に浮かせる */}
          <button
            type="button"
            className="simple-back"
            aria-label={m.entry.simple.back}
            // 同じところを往復しても履歴が積もらないようにする
            onClick={() => onStep("amount", { replace: true })}
          >
            <BackIcon />
          </button>

          <div className="entry-modes">
            <button
              type="button"
              className="mode-switch"
              onClick={() => onDetailed(simpleDraft(form))}
            >
              {m.entry.simple.detailed}
            </button>
          </div>

          {/* 上から、打ってきたもの (額) と、この段で決めるものを一行ずつ */}
          <div className="simple-fields">
            {/* 打ってきた額。金額の段と同じ見え方にして、同じものを見ていると
                分かるようにする。ここでは読むだけで、直すのは戻ってから */}
            <p className="simple-amount" aria-label={m.entry.amount}>
              <span className="currency">{form.currency}</span>
              <span className="number">
                {showAmount(form.amount, options.thousandsSeparator)}
              </span>
            </p>

            <label>
              {m.entry.date}
              <input
                type="date"
                value={form.date}
                onChange={(event) => update({ date: event.target.value })}
              />
            </label>

            {form.kind === "transaction" && (
              <>
                <label>
                  {m.entry.payee}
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

                <label>
                  {m.entry.narration}
                  <input
                    value={form.narration}
                    onChange={(event) =>
                      update({ narration: event.target.value })
                    }
                  />
                </label>
              </>
            )}

            <label>
              {m.entry.account}
              <AccountSelect
                options={under(suggestions.accounts, choices.account)}
                value={form.account}
                unset={m.entry.simple.unset}
                onChoose={(account) => update({ account })}
              />
            </label>

            {form.kind === "transaction" && (
              <label>
                {form.direction === "expense"
                  ? m.entry.simple.from
                  : m.entry.simple.into}
                <AccountSelect
                  options={under(suggestions.accounts, choices.funding)}
                  value={form.funding}
                  unset={m.entry.simple.unset}
                  onChoose={(funding) => update({ funding })}
                />
              </label>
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

/** 金額の段へ戻る印。絵文字は環境で絵が変わるので使わない (`SyncBar` と同じ)。 */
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

/**
 * 選べる勘定科目のプルダウン。
 *
 * 台帳に無い科目は選べない。簡易は「いつもの記入を速く」ためのものなので、
 * 新しい科目を作るような記入は詳細のフォームに任せる。
 */
function AccountSelect({
  options,
  value,
  unset,
  onChoose,
}: {
  options: readonly string[];
  value: string;
  unset: string;
  onChoose(account: string): void;
}) {
  return (
    <select value={value} onChange={(event) => onChoose(event.target.value)}>
      <option value="">{unset}</option>
      {options.map((account) => (
        <option key={account} value={account}>
          {account}
        </option>
      ))}
    </select>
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
