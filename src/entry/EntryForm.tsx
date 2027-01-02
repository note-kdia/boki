import { useMemo, useRef, useState } from "react";

import { duplicatesOf, signatureOfPostings } from "../ledger/duplicates";
import { useLedger, type LedgerState } from "../ledger/ledgerContext";
import { includedFiles } from "../ledger/includedFiles";
import type { DirectiveJson } from "../ledger/rustledger";
import { useBokiOptions } from "../ledger/useBokiOptions";
import { readLocal, writeLocal } from "../ui/localMemory";
import type { Messages } from "../ui/messages";
import { useUnsavedWork } from "../ui/unsavedWork";
import { useMessages } from "../ui/useMessages";
import { addEntry, type AddEntryResult } from "./addEntry";
import type { BalanceDraft, TransactionDraft } from "./draft";
import { EntryFields } from "./EntryFields";
import {
  formFrom,
  formFromDraft,
  initialForm,
  KINDS,
  typedContent,
  type FormState,
  type Kind,
} from "./entryFormState";
import { formatEntry } from "./format";
import { simpleFrom, type SimpleState } from "./simpleDraft";
import { SimpleSwitchDialog } from "./SimpleSwitchDialog";
import { collectSuggestions } from "./suggestions";
import { chooseTarget, TARGET_KEY } from "./target";
import { useEntryFields } from "./useEntryFields";

/**
 * 台帳に一件書き足すフォーム。
 *
 * 画面ではなく部品にしてある。記入の画面のほかに、仕訳帳の頭と、どの画面からでも
 * 開ける窓に同じものが出る。置く側から渡すのは、書き始める中身 (`seed`) と、
 * 書けたときに呼び出す関数 (`onSaved`) だけ。台帳の読み込み待ちもこの部品の中で
 * 扱う。
 *
 * 台帳への書き足しは `addEntry` が行い、この部品は欄を並べて draft を組み立てる
 * ところまでを受け持つ。
 *
 * 種別 (取引・残高・残高調整・口座を開く・閉じる) は先に選び、タブで切り替える。
 *
 * 保存後もフォームは開いたままにし、日付・種別・書き込み先を残して、ほかの欄を
 * 空にする。
 */

/** 書き始める中身。仕訳帳からの複製や、取り込み画面からの一行が渡ってくる。 */
export type EntrySeed = {
  /** 仕訳帳の窓から複製したい directive。 */
  duplicate?: DirectiveJson;
  /** 取り込み画面から渡ってきた、明細一行分の記入。 */
  draft?: TransactionDraft | BalanceDraft;
  /** 書き込み先。取り込みのプロファイルが決めていれば、それを選んだ状態で始める。 */
  file?: string;
  /**
   * 渡した `draft` が、簡易で打ちかけたものか。複製や取り込みの一行は履歴に残って
   * いて開き直せるが、打ちかけはここにしか無いので、未保存の入力として扱う。
   */
  typed?: boolean;
};

/** 書けたときに渡すもの。取り消すのに要る、書く前と後の本文。 */
export type EntrySaved = {
  file: string;
  before: string;
  after: string;
};

/** 連続入力にしてあるか。書き込み先と同じく、閲覧者の都合として覚えておく。 */
const KEEP_KEY = "boki.entry.keep";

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

/** 台帳が読めているときの状態。フォームはこれが揃ってから組み立てる。 */
type ReadyLedger = Extract<LedgerState, { status: "ready" }>;

/**
 * フォームは台帳が読めてから組み立てる。欄の初期値 (通貨) を台帳から採るので、
 * 台帳を待つコンポーネントと欄を持つコンポーネントを分け、欄を持つ側は
 * 台帳が読めてから描画する。
 */
export function EntryForm({ seed, onSaved, onSimple }: EntryFormProps) {
  const { state } = useLedger();
  const m = useMessages();

  if (state.status === "loading") {
    return <p className="notice">{m.status.loading}</p>;
  }
  if (state.status === "failed") {
    return <p className="notice error">{state.message}</p>;
  }

  return (
    <LoadedEntryForm
      ledger={state}
      seed={seed}
      onSaved={onSaved}
      onSimple={onSimple}
    />
  );
}

type EntryFormProps = {
  seed?: EntrySeed;
  /**
   * 簡易の記入に戻る。渡されたときだけ、種別の右肩に行き来のリンクを出す
   * (記入の画面だけ。窓や仕訳帳の頭に置いたフォームには URL が無い)。
   *
   * 打ってあるものを写した簡易の状態を渡す。写せない欄があるときは、移る前に
   * 確かめてから呼ぶ。
   */
  onSimple?(state: SimpleState): void;
  /**
   * 一件書けたときに呼び出す関数。フォームは次の一件に備えて開いたままになり、
   * そこで終わりにするか (窓を閉じる、別の画面へ移る) は置いた側が決める。
   * 連続入力にしてあるかも渡す。
   */
  onSaved?(saved: EntrySaved, context: { keep: boolean }): void;
};

function LoadedEntryForm({
  ledger,
  seed,
  onSaved,
  onSimple,
}: EntryFormProps & { ledger: ReadyLedger }) {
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

  const [result, setResult] = useState<
    (AddEntryResult & { file?: string; duplicates?: number }) | undefined
  >(undefined);
  // 仕訳帳から「複製」で、取り込み画面から「記入」で来たときは、その記入を
  // 写した状態から始める
  const formElement = useRef<HTMLFormElement>(null);
  const fields = useEntryFields(
    formElement,
    () => {
      const currency = suggestions.currencies[0] ?? "";
      if (seed?.draft !== undefined) return formFromDraft(seed.draft, currency);
      return (
        (seed?.duplicate === undefined
          ? undefined
          : formFrom(seed.duplicate, currency)) ?? initialForm(currency)
      );
    },
    roots,
    () => setResult(undefined),
  );
  const { form, draft, update, replace } = fields;
  // 取り込みのプロファイルが書き込み先を決めていれば、それを選んだ状態で始める
  const [chosen, setChosen] = useState(
    () => seed?.file ?? readLocal(TARGET_KEY),
  );
  // 保存しても欄を空けず、日付から打ち直す。同じような記入を続けて打つとき用
  const [keep, setKeep] = useState(() => readLocal(KEEP_KEY) === "on");
  const [saving, setSaving] = useState(false);
  // 保存を取り消したときに戻す、保存する直前の欄の内容
  const [saved, setSaved] = useState<FormState | undefined>(undefined);
  // 簡易に戻ると落ちるものがあるとき、確かめてから渡す状態
  const [switching, setSwitching] = useState<SimpleState | undefined>(undefined);
  // 失っても困らない中身 (開いたときの初期値か、保存したもの)。ここから
  // 変わっていれば、未保存の入力がある
  const [settled, setSettled] = useState(() =>
    typedContent(
      seed?.typed ? initialForm(suggestions.currencies[0] ?? "") : form,
    ),
  );
  useUnsavedWork(saving || typedContent(form) !== settled);

  const target = chooseTarget(candidates, {
    chosen,
    defaultFile: options.defaultFile,
    entryPoint: snapshot.entryPoint,
  });
  const previewText = formatEntry(draft, {
    currencyColumn: options.currencyColumn,
  }).trimEnd();

  const chooseKindTab = (kind: Kind) => {
    update({ kind });
    // 別の種別で押した保存の跡を、新しい欄に持ち越さない
    fields.setAttempted(false);
  };

  /**
   * 保存のあと、次の一件を打ち始める欄に移る。
   *
   * 日付と種別は残るので、次に打つのはその次の欄 (取引なら支払先、それ以外なら
   * 勘定科目)。どれがそれかは DOM の並びから採る。
   */
  const focusFirstAfterDate = () => {
    const element = formElement.current?.querySelector<HTMLElement>(
      "input[data-field]:not([data-field='date'])",
    );
    element?.focus();
  };

  /** 連続入力のとき、保存のあとに戻る欄。まず日付を確かめてもらう。 */
  const focusDate = () => {
    formElement.current
      ?.querySelector<HTMLElement>("input[data-field='date']")
      ?.focus();
  };

  /**
   * 書いた記入を取り消して、フォームを打っていた内容に戻す関数。
   *
   * 台帳のテキストは、差分を当てるのではなく保存の直前の本文に戻す。取り消せる
   * のは、その後だれもそのファイルを触っていないとき (中身が書いたままのとき)
   * だけ。
   */
  const cancelSaved = async (undo: {
    file: string;
    before: string;
    form: FormState;
  }) => {
    setSaving(true);
    try {
      await save(undo.file, undo.before);
      replace(undo.form);
      // 台帳から消えたので、欄に戻した中身はまた未保存になる
      setSettled(typedContent(initialForm(suggestions.currencies[0] ?? "")));
      setResult(undefined);
      setSaved(undefined);
    } finally {
      setSaving(false);
    }
  };

  /**
   * 取り消しに要るもの。書いたものがそのまま残っているときだけ揃う (誰かが
   * そのファイルを触ったあとに戻すと、その編集まで消してしまう)。
   */
  const undo =
    result?.status === "saved" &&
    saved !== undefined &&
    result.file !== undefined &&
    files[result.file] === result.after
      ? { file: result.file, before: result.before, form: saved }
      : undefined;

  const submit = async () => {
    if (!fields.validate()) return;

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
      setResult({
        ...outcome,
        file: target,
        // 書き足す前の台帳と突き合わせ、同じ記入を二度書いていないかを調べる
        duplicates: countDuplicates(form, snapshot.directives),
      });
      if (outcome.status === "saved") {
        setSaved(form);
        if (keep) {
          // 打ったものはそのまま残す。直すのは日付か、金額のような一部だけ
          setSettled(typedContent(form));
          focusDate();
        } else {
          // 続けて記入できるよう、日付と種別は残す
          const empty = initialForm(suggestions.currencies[0] ?? "");
          replace((current) => ({
            ...empty,
            kind: current.kind,
            date: current.date,
            flag: current.flag,
          }));
          setSettled(typedContent(empty));
          // 続けて記入できるよう、次に打つ欄に移っておく
          focusFirstAfterDate();
        }
        // 次にどうするかは置いた側が決める (窓を閉じる、取り込み画面へ返す)
        onSaved?.(
          { file: target, before: outcome.before, after: outcome.after },
          { keep },
        );
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <form
      className="entry-form"
      ref={formElement}
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >

      <div className="entry-modes">
        {onSimple && (
          <button
            type="button"
            className="mode-switch"
            onClick={() => {
              const { state, lost } = simpleFrom(
                draft,
                suggestions.currencies[0] ?? "",
                roots,
              );
              // 落ちるものがあるときだけ訊く。無ければそのまま移る
              if (lost) setSwitching(state);
              else onSimple(state);
            }}
          >
            {m.entry.simple.simple}
          </button>
        )}
      </div>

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
        <EntryFields
          fields={fields}
          suggestions={suggestions}
          separator={options.thousandsSeparator}
        />
      </div>

      <details className="entry-preview">
        <summary>{m.entry.preview}</summary>
        <pre>{previewText}</pre>
      </details>

      <div className="entry-bar">
        {/* 書き込み先の欄には見出しを置かず、ファイルの名前だけを出す */}
        <select
          aria-label={m.entry.file}
          value={target}
          onChange={(event) => {
            setChosen(event.target.value);
            writeLocal(TARGET_KEY, event.target.value);
            setResult(undefined);
          }}
        >
          {candidates.map((path) => (
            <option key={path} value={path}>
              {path}
            </option>
          ))}
        </select>
        {/* 保存と、その振る舞いを決めるトグルは、行の右端にまとめる */}
        <div className="entry-actions">
          {/* 入り切りの設定は、仕訳帳の種別のトグルと同じ形にする */}
          <button
            type="button"
            className="toggle"
            aria-pressed={keep}
            onClick={() => {
              setKeep(!keep);
              writeLocal(KEEP_KEY, keep ? "off" : "on");
            }}
          >
            {m.entry.keep}
          </button>
          <button type="submit" disabled={saving}>
            {saving ? m.entry.saving : m.entry.save}
          </button>
        </div>
      </div>

      {result && (
        <Outcome
          result={result}
          m={m}
          onCancel={undo && (() => void cancelSaved(undo))}
          disabled={saving}
        />
      )}

      {switching && (
        <SimpleSwitchDialog
          onCancel={() => setSwitching(undefined)}
          onConfirm={() => {
            setSwitching(undefined);
            onSimple?.(switching);
          }}
        />
      )}
    </form>
  );
}

/**
 * これから書く一件が、台帳にある何件と重なるか。
 *
 * 取引だけを見る。残高の確認や口座を開く記入は、同じものが二度あっても
 * 重複ではない (`src/ledger/duplicates.ts`)。
 */
function countDuplicates(
  form: FormState,
  directives: readonly DirectiveJson[],
): number {
  if (form.kind !== "transaction") return 0;

  const signature = signatureOfPostings(
    form.date,
    form.postings.map((posting) => ({
      account: posting.account.trim(),
      units:
        posting.amount.trim() === "" || posting.currency.trim() === ""
          ? undefined
          : {
              number: posting.amount.trim(),
              currency: posting.currency.trim(),
            },
    })),
  );
  return duplicatesOf(signature, directives).length;
}

function Outcome({
  result,
  m,
  onCancel,
  disabled,
}: {
  result: AddEntryResult & { file?: string; duplicates?: number };
  m: Messages;
  /** 書いた記入を取り消せるときだけ渡ってくる。 */
  onCancel?: () => void;
  disabled: boolean;
}) {
  if (result.status === "saved") {
    return (
      <div className="notice entry-saved" role="status">
        <p>
          {m.entry.savedTo(result.file ?? "")}
          {result.duplicates !== undefined && result.duplicates > 0 && (
            <span className="duplicate-note">
              {m.entry.duplicateFound(result.duplicates)}
            </span>
          )}
        </p>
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
