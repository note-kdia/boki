import { useMemo, useState } from "react";

import { useLedger } from "../ledger/ledgerContext";
import { includedFiles } from "../ledger/includedFiles";
import { useRayOptions } from "../ledger/useRayOptions";
import type { FileMap } from "../ledger/rustledger";
import type { Messages } from "../ui/messages";
import { useMessages } from "../ui/useMessages";
import { addEntry, type AddEntryResult } from "./addEntry";
import {
  validateDraft,
  type DraftProblem,
  type EntryDraft,
  type PostingDraft,
} from "./draft";
import { collectSuggestions, type EntrySuggestions } from "./suggestions";
import { chooseTarget } from "./target";

/**
 * 複式のまま一件書く画面。
 *
 * 台帳に書き足すのは `addEntry` の仕事で、ここは欄を並べて draft を組み立てる
 * だけにする。将来の簡易入力フォームも同じ draft を作るところまでが仕事になり、
 * 下の層は変わらない。
 *
 * 保存しても画面は閉じない。家計簿は続けて記入するのが普通なので、日付と
 * 書き込み先を残して、摘要と金額だけを空にする。
 */

/** 台帳をまだ読めていないあいだのファイル群。 */
const EMPTY_FILES: FileMap = {};

/** 前回選んだ書き込み先。閲覧者の状態なので台帳には書かない。 */
const TARGET_KEY = "ray.entry.target";

/** 欄ごとの誤りを引くための鍵。posting の欄は位置まで含める。 */
function keyOf(problem: DraftProblem): string {
  return problem.index === undefined
    ? problem.field
    : `${problem.field}:${problem.index}`;
}

type FormState = {
  date: string;
  flag: EntryDraft["flag"];
  payee: string;
  narration: string;
  /** 打ったままの一行。draft にするときに空白で切る。 */
  tags: string;
  links: string;
  postings: PostingDraft[];
};

function emptyPosting(currency = ""): PostingDraft {
  return { account: "", amount: "", currency };
}

function today(): string {
  return new Date().toLocaleDateString("sv-SE");
}

function initialForm(currency: string): FormState {
  return {
    date: today(),
    flag: "*",
    payee: "",
    narration: "",
    tags: "",
    links: "",
    postings: [emptyPosting(currency), emptyPosting()],
  };
}

function toDraft(form: FormState): EntryDraft {
  return {
    type: "transaction",
    date: form.date,
    flag: form.flag,
    payee: form.payee.trim(),
    narration: form.narration.trim(),
    tags: form.tags.split(/\s+/).filter((tag) => tag !== ""),
    links: form.links.split(/\s+/).filter((link) => link !== ""),
    postings: form.postings.map((posting) => ({
      account: posting.account.trim(),
      amount: posting.amount.trim(),
      currency: posting.currency.trim(),
    })),
  };
}

export function EntryFormPage() {
  const { state, check, save } = useLedger();
  const { options } = useRayOptions();
  const m = useMessages();

  const snapshot = state.status === "ready" ? state.snapshot : undefined;
  // 台帳を読めていないあいだは空。参照を保って、候補の作り直しを起こさない。
  const files = useMemo(
    () => (state.status === "ready" ? state.files : EMPTY_FILES),
    [state],
  );

  const suggestions = useMemo(
    () => collectSuggestions(snapshot?.directives ?? [], snapshot?.options),
    [snapshot],
  );
  const candidates = useMemo(
    () =>
      snapshot === undefined ? [] : includedFiles(files, snapshot.entryPoint),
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

  if (state.status === "loading") {
    return <p className="notice">{m.status.loading}</p>;
  }
  if (state.status === "failed") {
    return <p className="notice error">{state.message}</p>;
  }

  const target = chooseTarget(candidates, {
    chosen,
    defaultFile: options.defaultFile,
    entryPoint: state.snapshot.entryPoint,
  });
  const problems = validateDraft(toDraft(form));
  const shown = (key: string) =>
    attempted || touched.includes(key)
      ? problems.find((problem) => keyOf(problem) === key)
      : undefined;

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

  const submit = async () => {
    setAttempted(true);
    if (problems.length > 0) return;

    setSaving(true);
    try {
      const outcome = await addEntry(toDraft(form), {
        files,
        target,
        errors: state.snapshot.errors,
        check,
        save,
      });
      setResult({ ...outcome, file: target });
      if (outcome.status === "saved") {
        // 続けて記入できるよう、日付と書き込み先は残す
        setForm((current) => ({
          ...initialForm(suggestions.currencies[0] ?? ""),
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

      <div className="entry-head">
        <label>
          {m.entry.date}
          <input
            type="date"
            value={form.date}
            onChange={(event) => update({ date: event.target.value })}
            onBlur={() => touch("date")}
          />
          <Problem problem={shown("date")} m={m} />
        </label>
        <fieldset className="entry-flag">
          <legend>{m.entry.flag}</legend>
          {(["*", "!"] as const).map((flag) => (
            <label key={flag}>
              <input
                type="radio"
                name="flag"
                value={flag}
                checked={form.flag === flag}
                onChange={() => update({ flag })}
              />
              {flag === "*" ? m.entry.cleared : m.entry.pending}
            </label>
          ))}
        </fieldset>
        <label>
          {m.entry.payee}
          <input
            list="entry-payees"
            value={form.payee}
            onChange={(event) => update({ payee: event.target.value })}
            onBlur={() => touch("payee")}
          />
          <Problem problem={shown("payee")} m={m} />
        </label>
        <label>
          {m.entry.narration}
          <input
            value={form.narration}
            onChange={(event) => update({ narration: event.target.value })}
            onBlur={() => touch("narration")}
          />
          <Problem problem={shown("narration")} m={m} />
        </label>
      </div>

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
                />
                <Problem problem={shown(`account:${index}`)} m={m} />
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
                />
                <Problem problem={shown(`amount:${index}`)} m={m} />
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
                />
                <Problem problem={shown(`currency:${index}`)} m={m} />
              </td>
              <td>
                {form.postings.length > 2 && (
                  <button
                    type="button"
                    className="link-button"
                    onClick={() =>
                      update({
                        postings: form.postings.filter((_, at) => at !== index),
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
      <p className="hint">{m.entry.amountHint}</p>
      <Problem problem={shown("postings")} m={m} />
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
          />
          <Problem problem={shown("tags")} m={m} />
        </label>
        <label>
          {m.entry.links}
          <input
            value={form.links}
            onChange={(event) => update({ links: event.target.value })}
            onBlur={() => touch("links")}
          />
          <Problem problem={shown("links")} m={m} />
        </label>
        <p className="hint">{m.entry.labelsHint}</p>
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

      {result && <Outcome result={result} m={m} />}
    </form>
  );
}

function Problem({ problem, m }: { problem?: DraftProblem; m: Messages }) {
  if (problem === undefined) return null;
  return <p className="field-error">{m.entry.problems[problem.reason]}</p>;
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
