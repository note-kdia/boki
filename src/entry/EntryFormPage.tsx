import { useMemo, useState } from "react";

import { rootNames, type AccountRoots } from "../ledger/accountRoots";
import { useLedger, type LedgerState } from "../ledger/ledgerContext";
import { includedFiles } from "../ledger/includedFiles";
import { useRayOptions } from "../ledger/useRayOptions";
import type { Messages } from "../ui/messages";
import { useMessages } from "../ui/useMessages";
import { addEntry, type AddEntryResult } from "./addEntry";
import {
  validateDraft,
  type DraftProblem,
  type EntryDraft,
  type PostingDraft,
  type TransactionDraft,
} from "./draft";
import { collectSuggestions, type EntrySuggestions } from "./suggestions";
import { chooseTarget } from "./target";

/**
 * 台帳に一件書き足す画面。
 *
 * 台帳に書き足すのは `addEntry` の仕事で、ここは欄を並べて draft を組み立てる
 * だけにする。将来の簡易入力フォームも同じ draft を作るところまでが仕事になり、
 * 下の層は変わらない。
 *
 * 種別 (取引・残高・残高調整・口座を開く・閉じる) は先に選ぶ。選ぶと欄が入れ替わる
 * ので、四つが常に見えていて、いま何を書いているかも分かるタブにする。
 *
 * 保存しても画面は閉じない。家計簿は続けて記入するのが普通なので、日付・種別・
 * 書き込み先を残して、中身だけを空にする。
 */

/** 前回選んだ書き込み先。閲覧者の状態なので台帳には書かない。 */
const TARGET_KEY = "ray.entry.target";

const KINDS = ["transaction", "balance", "pad", "open", "close"] as const;

type Kind = (typeof KINDS)[number];

/** タブと、それが出している欄の組を結ぶための id。 */
const PANEL_ID = "entry-panel";

function tabId(kind: Kind): string {
  return `entry-tab-${kind}`;
}

/**
 * 矢印キーで隣の種別へ。タブの作法 (WAI-ARIA) に合わせ、端では折り返す。
 * タブ以外のキーなら undefined を返し、そのキーはそのまま通す。
 */
function neighbour(kind: Kind, key: string): Kind | undefined {
  const at = KINDS.indexOf(kind);
  switch (key) {
    case "ArrowRight":
    case "ArrowDown":
      return KINDS[(at + 1) % KINDS.length];
    case "ArrowLeft":
    case "ArrowUp":
      return KINDS[(at - 1 + KINDS.length) % KINDS.length];
    case "Home":
      return KINDS[0];
    case "End":
      return KINDS[KINDS.length - 1];
    default:
      return undefined;
  }
}

/** 欄ごとの誤りを引くための鍵。posting の欄は位置まで含める。 */
function keyOf(problem: DraftProblem): string {
  return problem.index === undefined
    ? problem.field
    : `${problem.field}:${problem.index}`;
}

/**
 * 画面の状態。種別ごとの欄をまとめて持つ。
 *
 * 種別を切り替えても打ったものが消えないようにするため、欄は消さずに持ったまま
 * にして、draft を組むときに種別の要る欄だけを読む。
 */
type FormState = {
  kind: Kind;
  date: string;
  flag: TransactionDraft["flag"];
  payee: string;
  narration: string;
  /** 打ったままの一行。draft にするときに空白で切る。 */
  tags: string;
  links: string;
  postings: PostingDraft[];
  /** 取引以外の勘定科目。 */
  account: string;
  /** 残高調整の、差額の出どころ。 */
  source: string;
  /** 口座を開くときの通貨。空白かカンマで切る。 */
  currencies: string;
  /** 残高の確認の金額。 */
  amount: string;
  currency: string;
};

function emptyPosting(currency = ""): PostingDraft {
  return { account: "", amount: "", currency };
}

function today(): string {
  return new Date().toLocaleDateString("sv-SE");
}

function initialForm(currency: string): FormState {
  return {
    kind: "transaction",
    date: today(),
    flag: "*",
    payee: "",
    narration: "",
    tags: "",
    links: "",
    postings: [emptyPosting(currency), emptyPosting()],
    account: "",
    source: "",
    currencies: currency,
    amount: "",
    currency,
  };
}

/** 空白かカンマで区切って並びにする。打ちやすさのため両方を受ける。 */
function split(text: string): string[] {
  return text.split(/[\s,]+/).filter((part) => part !== "");
}

function toDraft(form: FormState): EntryDraft {
  switch (form.kind) {
    case "transaction":
      return {
        type: "transaction",
        date: form.date,
        flag: form.flag,
        payee: form.payee.trim(),
        narration: form.narration.trim(),
        tags: split(form.tags),
        links: split(form.links),
        postings: form.postings.map((posting) => ({
          account: posting.account.trim(),
          amount: posting.amount.trim(),
          currency: posting.currency.trim(),
        })),
      };
    case "open":
      return {
        type: "open",
        date: form.date,
        account: form.account.trim(),
        currencies: split(form.currencies),
      };
    case "close":
      return { type: "close", date: form.date, account: form.account.trim() };
    case "pad":
      return {
        type: "pad",
        date: form.date,
        account: form.account.trim(),
        source: form.source.trim(),
      };
    case "balance":
      return {
        type: "balance",
        date: form.date,
        account: form.account.trim(),
        amount: form.amount.trim(),
        currency: form.currency.trim(),
      };
  }
}

/** 台帳が読めているときの状態。フォームはこれが揃ってから組み立てる。 */
type ReadyLedger = Extract<LedgerState, { status: "ready" }>;

/**
 * 台帳が読めるまでは、フォームを組み立てない。
 *
 * 欄の初期値 (通貨) は台帳から採るので、読み込み中に組み立ててしまうと空の
 * まま残ってしまう。待つ側と欄を持つ側を分けて、初期値の要る側が台帳の
 * 揃ったあとにだけ現れるようにする。
 */
export function EntryFormPage() {
  const { state } = useLedger();
  const m = useMessages();

  if (state.status === "loading") {
    return <p className="notice">{m.status.loading}</p>;
  }
  if (state.status === "failed") {
    return <p className="notice error">{state.message}</p>;
  }

  return <EntryForm ledger={state} />;
}

function EntryForm({ ledger }: { ledger: ReadyLedger }) {
  const { check, save } = useLedger();
  const { options } = useRayOptions();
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

  const [form, setForm] = useState(() =>
    initialForm(suggestions.currencies[0] ?? ""),
  );
  const [chosen, setChosen] = useState(() => remembered());
  // 打っている最中に赤くしない。触り終えた欄と、保存を押したあとだけ見せる。
  const [touched, setTouched] = useState<string[]>([]);
  const [attempted, setAttempted] = useState(false);
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState<
    (AddEntryResult & { file?: string }) | undefined
  >(undefined);

  const target = chooseTarget(candidates, {
    chosen,
    defaultFile: options.defaultFile,
    entryPoint: snapshot.entryPoint,
  });
  const problems = validateDraft(toDraft(form), roots);
  // 打っている最中の欄は責めない。触り終えた欄と、保存を押したあとだけ見せる。
  const isShown = (problem: DraftProblem) =>
    attempted || touched.includes(keyOf(problem));
  /** その欄に、いま見せている誤りがあるか。枠の色に使う。 */
  const invalid = (key: string) =>
    problems.some((problem) => keyOf(problem) === key && isShown(problem));

  const update = (patch: Partial<FormState>) => {
    setForm((current) => ({ ...current, ...patch }));
    setResult(undefined);
  };
  const updatePosting = (index: number, patch: Partial<PostingDraft>) =>
    update({
      postings: form.postings.map((posting, at) =>
        at === index ? { ...posting, ...patch } : posting,
      ),
    });
  const touch = (key: string) =>
    setTouched((current) =>
      current.includes(key) ? current : [...current, key],
    );
  const chooseKindTab = (kind: Kind) => {
    update({ kind });
    // 別の種別で押した保存の跡を、新しい欄に持ち越さない
    setAttempted(false);
  };

  const submit = async () => {
    setAttempted(true);
    if (problems.length > 0) return;

    setSaving(true);
    try {
      const outcome = await addEntry(toDraft(form), {
        files,
        target,
        roots,
        errors: snapshot.errors,
        check,
        save,
      });
      setResult({ ...outcome, file: target });
      if (outcome.status === "saved") {
        // 続けて記入できるよう、日付と種別は残す
        setForm((current) => ({
          ...initialForm(suggestions.currencies[0] ?? ""),
          kind: current.kind,
          date: current.date,
          flag: current.flag,
        }));
        setTouched([]);
        setAttempted(false);
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <form
      className="entry-form"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <Datalists suggestions={suggestions} />

      <div
        className="entry-kind"
        role="tablist"
        aria-label={m.entry.kind}
        onKeyDown={(event) => {
          const next = neighbour(form.kind, event.key);
          if (next === undefined) return;
          event.preventDefault();
          chooseKindTab(next);
          // 選んだタブへ焦点を移す (roving tabindex)
          document.getElementById(tabId(next))?.focus();
        }}
      >
        {KINDS.map((kind) => (
          <button
            key={kind}
            type="button"
            id={tabId(kind)}
            role="tab"
            aria-selected={form.kind === kind}
            aria-controls={PANEL_ID}
            // 選んでいるタブだけが Tab で入れる場所になる
            tabIndex={form.kind === kind ? 0 : -1}
            onClick={() => chooseKindTab(kind)}
          >
            {m.entry.kinds[kind]}
          </button>
        ))}
      </div>

      <div
        className="entry-panel"
        id={PANEL_ID}
        role="tabpanel"
        aria-labelledby={tabId(form.kind)}
      >
        <div className="entry-head">
          <label>
            {m.entry.date}
            <input
              type="date"
              value={form.date}
              onChange={(event) => update({ date: event.target.value })}
              onBlur={() => touch("date")}
              aria-invalid={invalid("date")}
            />
          </label>

          {form.kind === "transaction" ? (
            <>
              <div className="entry-flag">
                {/* 記号は二つしかないので、押すたびに入れ替わる一つのボタンにする。
                    出るのは台帳に書かれる記号そのもの。名前は読み上げに残す */}
                <span>{m.entry.flag}</span>
                <button
                  type="button"
                  className="entry-flag-toggle"
                  aria-pressed={form.flag === "*"}
                  aria-label={
                    form.flag === "*" ? m.entry.cleared : m.entry.pending
                  }
                  onClick={() =>
                    update({ flag: form.flag === "*" ? "!" : "*" })
                  }
                >
                  {form.flag}
                </button>
              </div>
              <label className="wide">
                {m.entry.payee}
                <input
                  list="entry-payees"
                  value={form.payee}
                  onChange={(event) => update({ payee: event.target.value })}
                  onBlur={() => touch("payee")}
                  aria-invalid={invalid("payee")}
                />
              </label>
              <label className="wide">
                {m.entry.narration}
                <input
                  value={form.narration}
                  onChange={(event) => update({ narration: event.target.value })}
                  onBlur={() => touch("narration")}
                  aria-invalid={invalid("narration")}
                />
              </label>
            </>
          ) : (
            <label className="wide">
              {m.entry.account}
              <input
                list="entry-accounts"
                value={form.account}
                onChange={(event) => update({ account: event.target.value })}
                onBlur={() => touch("account")}
                aria-invalid={invalid("account")}
              />
            </label>
          )}

          {form.kind === "open" && (
            <label className="wide">
              {m.entry.currencies}
              <input
                value={form.currencies}
                onChange={(event) => update({ currencies: event.target.value })}
                onBlur={() => touch("currencies")}
                aria-invalid={invalid("currencies")}
              />
            </label>
          )}

          {form.kind === "pad" && (
          <label className="wide">
            {m.entry.source}
            <input
              list="entry-accounts"
              value={form.source}
              onChange={(event) => update({ source: event.target.value })}
              onBlur={() => touch("source")}
              aria-invalid={invalid("source")}
            />
          </label>
        )}

        {form.kind === "balance" && (
            <>
              <label>
                {m.entry.amount}
                <input
                  inputMode="decimal"
                  value={form.amount}
                  onChange={(event) => update({ amount: event.target.value })}
                  onBlur={() => touch("amount")}
                  aria-invalid={invalid("amount")}
                />
              </label>
              <label>
                {m.entry.currency}
                <input
                  list="entry-currencies"
                  value={form.currency}
                  onChange={(event) => update({ currency: event.target.value })}
                  onBlur={() => touch("currency")}
                  aria-invalid={invalid("currency")}
                />
              </label>
            </>
          )}
        </div>

        {form.kind === "transaction" && (
          <>
            <table className="entry-postings">
              <thead>
                <tr>
                  <th>{m.entry.account}</th>
                  <th>{m.entry.amount}</th>
                  <th>{m.entry.currency}</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {form.postings.map((posting, index) => (
                  <tr key={index}>
                    <td>
                      <input
                        list="entry-accounts"
                        aria-label={`${m.entry.account} ${index + 1}`}
                        value={posting.account}
                        onChange={(event) =>
                          updatePosting(index, { account: event.target.value })
                        }
                        onBlur={() => touch(`account:${index}`)}
                        aria-invalid={invalid(`account:${index}`)}
                      />
                    </td>
                    <td>
                      <input
                        inputMode="decimal"
                        aria-label={`${m.entry.amount} ${index + 1}`}
                        value={posting.amount}
                        onChange={(event) =>
                          updatePosting(index, { amount: event.target.value })
                        }
                        onBlur={() => touch(`amount:${index}`)}
                        aria-invalid={invalid(`amount:${index}`)}
                      />
                    </td>
                    <td>
                      <input
                        list="entry-currencies"
                        aria-label={`${m.entry.currency} ${index + 1}`}
                        value={posting.currency}
                        onChange={(event) =>
                          updatePosting(index, { currency: event.target.value })
                        }
                        onBlur={() => touch(`currency:${index}`)}
                        aria-invalid={invalid(`currency:${index}`)}
                      />
                    </td>
                    <td>
                      {form.postings.length > 2 && (
                        <button
                          type="button"
                          className="link-button"
                          onClick={() =>
                            update({
                              postings: form.postings.filter(
                                (_, at) => at !== index,
                              ),
                            })
                          }
                        >
                          {m.entry.removePosting}
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <button
              type="button"
              className="link-button"
              onClick={() =>
                update({ postings: [...form.postings, emptyPosting()] })
              }
            >
              {m.entry.addPosting}
            </button>

            <div className="entry-labels">
              <label>
                {m.entry.tags}
                <input
                  value={form.tags}
                  onChange={(event) => update({ tags: event.target.value })}
                  onBlur={() => touch("tags")}
                  aria-invalid={invalid("tags")}
                />
              </label>
              <label>
                {m.entry.links}
                <input
                  value={form.links}
                  onChange={(event) => update({ links: event.target.value })}
                  onBlur={() => touch("links")}
                  aria-invalid={invalid("links")}
                />
              </label>
            </div>
          </>
        )}

      </div>

      <div className="entry-bar">
        <label>
          {m.entry.file}
          <select
            value={target}
            onChange={(event) => {
              setChosen(event.target.value);
              remember(event.target.value);
              setResult(undefined);
            }}
          >
            {candidates.map((path) => (
              <option key={path} value={path}>
                {path}
              </option>
            ))}
          </select>
        </label>
        <button type="submit" disabled={saving}>
          {saving ? m.entry.saving : m.entry.save}
        </button>
      </div>

      <Problems problems={problems.filter(isShown)} m={m} roots={roots} />

      {result && <Outcome result={result} m={m} />}
    </form>
  );
}

/**
 * 誤りの一覧。欄の中には出さず、保存ボタンの下にまとめて出す。
 *
 * 欄ごとに文言を挿し込むと、打つたびに行が増えて下の欄が動く。どの欄のことかは
 * 欄の名前を頭に付けて示し、欄そのものは枠の色 (aria-invalid) で示す。
 */
function Problems({
  problems,
  m,
  roots,
}: {
  problems: readonly DraftProblem[];
  m: Messages;
  roots: AccountRoots;
}) {
  if (problems.length === 0) return null;

  return (
    <ul className="entry-problems" role="alert">
      {problems.map((problem) => (
        <li key={keyOf(problem)}>
          <span>{fieldLabel(problem, m)}:</span>{" "}
          <span>{problemText(problem, m, roots)}</span>
        </li>
      ))}
    </ul>
  );
}

/** どの欄のことか。posting の欄は何行目かまで言う。 */
function fieldLabel(problem: DraftProblem, m: Messages): string {
  const name = m.entry.fields[problem.field];
  return problem.index === undefined ? name : `${name} ${problem.index + 1}`;
}

function problemText(
  problem: DraftProblem,
  m: Messages,
  roots: AccountRoots,
): string {
  // 勘定科目の文言だけは、その台帳が使っている根の名前を差し込む
  const text = m.entry.problems[problem.reason];
  return typeof text === "function" ? text(rootNames(roots)) : text;
}

function Outcome({
  result,
  m,
}: {
  result: AddEntryResult & { file?: string };
  m: Messages;
}) {
  if (result.status === "saved") {
    return (
      <p className="notice" role="status">
        {m.entry.savedTo(result.file ?? "")}
      </p>
    );
  }

  const message =
    result.status === "ledger_broken"
      ? m.entry.ledgerBroken
      : m.entry.generatedBroken;

  return (
    <div className="notice error" role="alert">
      <p>{message}</p>
      <ul>
        {result.errors.map((error, index) => (
          <li key={index}>{error.message}</li>
        ))}
      </ul>
    </div>
  );
}

/** 候補は datalist で出す。打ちながら絞れて、候補に無い名前も書ける。 */
function Datalists({ suggestions }: { suggestions: EntrySuggestions }) {
  const lists: [string, string[]][] = [
    ["entry-accounts", suggestions.accounts],
    ["entry-currencies", suggestions.currencies],
    ["entry-payees", suggestions.payees],
  ];

  return (
    <>
      {lists.map(([id, values]) => (
        <datalist key={id} id={id}>
          {values.map((value) => (
            <option key={value} value={value} />
          ))}
        </datalist>
      ))}
    </>
  );
}

/**
 * 前回の書き込み先を覚えておく。読み書きできない設定 (プライベートウィンドウ
 * など) でも記入そのものは続けられるよう、失敗は黙って捨てる。
 */
function remembered(): string | undefined {
  try {
    return localStorage.getItem(TARGET_KEY) ?? undefined;
  } catch {
    return undefined;
  }
}

function remember(path: string): void {
  try {
    localStorage.setItem(TARGET_KEY, path);
  } catch {
    // 覚えられなくても、書き込み先はその場で選べる
  }
}
