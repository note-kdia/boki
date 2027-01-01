import Decimal from "decimal.js";
import { useMemo, useRef, useState } from "react";

import { groupDigits } from "../journal/amounts";
import { rootNames, type AccountRoots } from "../ledger/accountRoots";
import { duplicatesOf, signatureOfPostings } from "../ledger/duplicates";
import { useLedger, type LedgerState } from "../ledger/ledgerContext";
import { includedFiles } from "../ledger/includedFiles";
import type { DirectiveJson, PostingJson } from "../ledger/rustledger";
import { useBokiOptions } from "../ledger/useBokiOptions";
import { readLocal, writeLocal } from "../ui/localMemory";
import type { Messages } from "../ui/messages";
import { useUnsavedWork } from "../ui/unsavedWork";
import { useMessages } from "../ui/useMessages";
import { addEntry, type AddEntryResult } from "./addEntry";
import {
  stripGrouping,
  validateDraft,
  type DraftProblem,
  type EntryDraft,
  type PostingDraft,
  type BalanceDraft,
  type TransactionDraft,
} from "./draft";
import { formatEntry } from "./format";
import { simpleFrom, type SimpleState } from "./simpleDraft";
import { SimpleSwitchDialog } from "./SimpleSwitchDialog";
import { collectSuggestions } from "./suggestions";
import { SuggestInput } from "./SuggestInput";
import { chooseTarget, TARGET_KEY } from "./target";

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

const KINDS = ["transaction", "balance", "pad", "open", "close"] as const;

/** 取引の記号。台帳に書かれるものそのもの。押すとこの順に回る。 */
const FLAGS: readonly TransactionDraft["flag"][] = ["*", "!", "#"];

function nextFlag(flag: TransactionDraft["flag"]): TransactionDraft["flag"] {
  return FLAGS[(FLAGS.indexOf(flag) + 1) % FLAGS.length];
}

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
 * 種別を切り替えても、打った欄は消さずに持ち、draft を組むときに種別の要る欄
 * だけを読む。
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

/** 何も打っていない明細の行か。 */
function isBlank(posting: PostingDraft): boolean {
  return (
    posting.account.trim() === "" &&
    posting.amount.trim() === "" &&
    posting.currency.trim() === ""
  );
}

/** 台帳に渡す明細から、末尾の空の明細を除く。 */
function withoutTrailingBlanks(postings: readonly PostingDraft[]): PostingDraft[] {
  const kept = [...postings];
  while (kept.length > 0 && isBlank(kept[kept.length - 1])) kept.pop();
  return kept;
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

/**
 * 利用者が打つ欄の中身を、突き合わせられる形にする。
 *
 * 種別・日付・記号は初めから値が入っていて、選び直しても失うものが無いので
 * 含めない。末尾の空の明細は、行の数だけの違いを入力と数えないように除く。
 */
function typedContent(form: FormState): string {
  return JSON.stringify([
    form.payee,
    form.narration,
    form.tags,
    form.links,
    withoutTrailingBlanks(form.postings).map(({ account, amount, currency }) => [
      account,
      amount,
      currency,
    ]),
    form.account,
    form.source,
    form.currencies,
    form.amount,
    form.currency,
  ]);
}

/**
 * 台帳にある directive を、フォームの状態に写す。
 *
 * 仕訳帳から「複製」で来たときに使う。日付も元の directive のまま写し、いつの
 * 記入にするかは利用者が決める。
 *
 * フォームに無い種別 (price や note など) では undefined を返す。
 * 明細の原価や価格も落ちる (フォームに欄が無い)。
 */
function formFrom(
  directive: DirectiveJson,
  currency: string,
): FormState | undefined {
  const empty = initialForm(currency);

  switch (directive.type) {
    case "transaction":
      return {
        ...empty,
        kind: "transaction",
        date: directive.date,
        flag: directive.flag === "!" ? "!" : "*",
        payee: directive.payee ?? "",
        narration: directive.narration ?? "",
        tags: directive.tags.join(" "),
        links: directive.links.join(" "),
        // 打ち足せるように、写した明細の下に空行を一つ置く
        postings: [
          ...directive.postings.map((posting: PostingJson) => ({
            account: posting.account,
            amount: posting.units?.number ?? "",
            currency: posting.units?.currency ?? "",
          })),
          emptyPosting(),
        ],
      };
    case "open":
      return {
        ...empty,
        kind: "open",
        date: directive.date,
        account: directive.account,
        currencies: directive.currencies.join(" "),
      };
    case "close":
      return {
        ...empty,
        kind: "close",
        date: directive.date,
        account: directive.account,
      };
    case "pad":
      return {
        ...empty,
        kind: "pad",
        date: directive.date,
        account: directive.account,
        source: directive.source_account,
      };
    case "balance":
      return {
        ...empty,
        kind: "balance",
        date: directive.date,
        account: directive.account,
        amount: directive.amount.number,
        currency: directive.amount.currency,
      };
    default:
      return undefined;
  }
}

/**
 * 明細一行分の記入を、フォームの状態に写す。
 *
 * 取引では、額を持つのは明細に紐づいた口座の posting で、相手科目の側は空で
 * 来る。打ち足せるように、写した明細の下に空行を一つ置くのは複製と同じ。
 * 残高の宣言は、そのまま同じ欄に入る。
 */
function formFromDraft(
  draft: TransactionDraft | BalanceDraft,
  currency: string,
): FormState {
  const empty = initialForm(currency);
  if (draft.type === "balance") {
    return {
      ...empty,
      kind: "balance",
      date: draft.date,
      account: draft.account,
      amount: draft.amount,
      currency: draft.currency,
    };
  }
  return {
    ...empty,
    kind: "transaction",
    date: draft.date,
    flag: draft.flag,
    payee: draft.payee,
    narration: draft.narration,
    tags: draft.tags.join(" "),
    links: draft.links.join(" "),
    postings: [...draft.postings, emptyPosting()],
  };
}

/** 空白かカンマで区切って並びにする関数。どちらの区切りも受ける。 */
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
        postings: withoutTrailingBlanks(form.postings).map((posting) => ({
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

  // 仕訳帳から「複製」で、取り込み画面から「記入」で来たときは、その記入を
  // 写した状態から始める
  const [form, setForm] = useState(() => {
    const currency = suggestions.currencies[0] ?? "";
    if (seed?.draft !== undefined) return formFromDraft(seed.draft, currency);
    return (
      (seed?.duplicate === undefined
        ? undefined
        : formFrom(seed.duplicate, currency)) ?? initialForm(currency)
    );
  });
  // 取り込みのプロファイルが書き込み先を決めていれば、それを選んだ状態で始める
  const [chosen, setChosen] = useState(
    () => seed?.file ?? readLocal(TARGET_KEY),
  );
  // 保存しても欄を空けず、日付から打ち直す。同じような記入を続けて打つとき用
  const [keep, setKeep] = useState(() => readLocal(KEEP_KEY) === "on");
  // 打っている最中に赤くしない。触り終えた欄と、保存を押したあとだけ見せる。
  const [touched, setTouched] = useState<string[]>([]);
  const [attempted, setAttempted] = useState(false);
  const [saving, setSaving] = useState(false);
  // 保存を押したときに、いちばん早い誤りの欄に出す吹き出し
  const [bubble, setBubble] = useState<Bubble | undefined>(undefined);
  const formElement = useRef<HTMLFormElement>(null);
  const [result, setResult] = useState<
    (AddEntryResult & { file?: string; duplicates?: number }) | undefined
  >(undefined);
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
  const draft = toDraft(form);
  const problems = validateDraft(draft, roots);
  const balance =
    form.kind === "transaction"
      ? summarizeBalance(form.postings, options.thousandsSeparator)
      : undefined;
  const previewText = formatEntry(draft, {
    currencyColumn: options.currencyColumn,
  }).trimEnd();
  // 打っている最中の欄は責めない。触り終えた欄と、保存を押したあとだけ見せる。
  const isShown = (problem: DraftProblem) =>
    attempted || touched.includes(keyOf(problem));
  /** その欄に、いま見せている誤りがあるか。枠の色に使う。 */
  const invalid = (key: string) =>
    problems.some((problem) => keyOf(problem) === key && isShown(problem));

  const update = (patch: Partial<FormState>) => {
    setForm((current) => ({ ...current, ...patch }));
    setResult(undefined);
    // 直し始めたら引っ込める。次に保存を押したときに、また今いちばん早い
    // 誤りを指す
    setBubble(undefined);
  };
  const updatePosting = (index: number, patch: Partial<PostingDraft>) => {
    const postings = form.postings.map((posting, at) =>
      at === index ? { ...posting, ...patch } : posting,
    );
    // いちばん下の行に何か入ったら、その下に空の行を出す
    if (index === postings.length - 1 && !isBlank(postings[index])) {
      postings.push(emptyPosting());
    }
    update({ postings });
  };
  const touch = (key: string) =>
    setTouched((current) =>
      current.includes(key) ? current : [...current, key],
    );
  const chooseKindTab = (kind: Kind) => {
    update({ kind });
    // 別の種別で押した保存の跡を、新しい欄に持ち越さない
    setAttempted(false);
  };

  /**
   * いま誤りのある欄のうち、画面でいちばん早いものを指して吹き出しを出す。
   *
   * 並び順は DOM から採る。
   */
  const pointAtFirstProblem = () => {
    const form = formElement.current;
    if (form === null) return;

    const shown = new Map(problems.map((problem) => [keyOf(problem), problem]));
    for (const element of form.querySelectorAll<HTMLElement>("[data-field]")) {
      const problem = shown.get(element.dataset.field ?? "");
      if (problem === undefined) continue;

      const box = element.getBoundingClientRect();
      const around = form.getBoundingClientRect();
      setBubble({
        text: problemText(problem, m, roots),
        top: box.bottom - around.top,
        left: box.left - around.left,
      });
      element.focus();
      return;
    }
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
      setForm(undo.form);
      // 台帳から消えたので、欄に戻した中身はまた未保存になる
      setSettled(typedContent(initialForm(suggestions.currencies[0] ?? "")));
      setResult(undefined);
      setSaved(undefined);
      setTouched([]);
      setAttempted(false);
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
    setAttempted(true);
    if (problems.length > 0) {
      pointAtFirstProblem();
      return;
    }

    setSaving(true);
    try {
      const outcome = await addEntry(toDraft(form), {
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
      setBubble(undefined);
      if (outcome.status === "saved") {
        setSaved(form);
        if (keep) {
          // 打ったものはそのまま残す。直すのは日付か、金額のような一部だけ
          setSettled(typedContent(form));
          focusDate();
        } else {
          // 続けて記入できるよう、日付と種別は残す
          const empty = initialForm(suggestions.currencies[0] ?? "");
          setForm((current) => ({
            ...empty,
            kind: current.kind,
            date: current.date,
            flag: current.flag,
          }));
          setSettled(typedContent(empty));
          setTouched([]);
          setAttempted(false);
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
                toDraft(form),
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
        <div className="entry-head">
          <label>
            {m.entry.date}
            <input
              type="date"
              value={form.date}
              onChange={(event) => update({ date: event.target.value })}
              onBlur={() => touch("date")}
              aria-invalid={invalid("date")}
                data-field="date"
            />
          </label>

          {form.kind === "transaction" ? (
            <>
              <div className="entry-flag">
                {/* 押すたびに次の記号へ回る。出るのは台帳に書かれる記号
                    そのものだけで、名前は読み上げに残す */}
                <span>{m.entry.flag}</span>
                <button
                  type="button"
                  className="entry-flag-toggle"
                  aria-label={m.entry.flagNames[form.flag]}
                  onClick={() => update({ flag: nextFlag(form.flag) })}
                >
                  {form.flag}
                </button>
              </div>
              <label className="wide">
                {m.entry.payee}
                <SuggestInput
                  options={suggestions.payees}
                  value={form.payee}
                  onChange={(payee) => update({ payee })}
                  label={m.entry.payee}
                  field="payee"
                  invalid={invalid("payee")}
                  onBlur={() => touch("payee")}
                  // 支払先は空のままでよい。Tab で素通りできるように、
                  // 何も打っていないうちは候補を出さない
                  suggestOnEmpty={false}
                />
              </label>
              <label className="wide">
                {m.entry.narration}
                <input
                  value={form.narration}
                  onChange={(event) => update({ narration: event.target.value })}
                  onBlur={() => touch("narration")}
                  aria-invalid={invalid("narration")}
                data-field="narration"
                />
              </label>
            </>
          ) : (
            <label className="wide">
              {m.entry.account}
              <SuggestInput
                options={suggestions.accounts}
                value={form.account}
                onChange={(account) => update({ account })}
                label={m.entry.account}
                field="account"
                invalid={invalid("account")}
                onBlur={() => touch("account")}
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
                data-field="currencies"
              />
            </label>
          )}

          {form.kind === "pad" && (
          <label className="wide">
            {m.entry.source}
            <SuggestInput
              options={suggestions.accounts}
              value={form.source}
              onChange={(source) => update({ source })}
              label={m.entry.source}
              field="source"
              invalid={invalid("source")}
              onBlur={() => touch("source")}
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
                data-field="amount"
                />
              </label>
              <label>
                {m.entry.currency}
                <SuggestInput
                  options={suggestions.currencies}
                  value={form.currency}
                  onChange={(currency) => update({ currency })}
                  label={m.entry.currency}
                  field="currency"
                  invalid={invalid("currency")}
                  onBlur={() => touch("currency")}
                />
              </label>
            </>
          )}
        </div>

        {form.kind === "transaction" && (
          <>
            <table className="entry-postings" data-field="postings">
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
                      <SuggestInput
                        options={suggestions.accounts}
                        value={posting.account}
                        onChange={(account) => updatePosting(index, { account })}
                        label={`${m.entry.account} ${index + 1}`}
                        field={`account:${index}`}
                        invalid={invalid(`account:${index}`)}
                        onBlur={() => touch(`account:${index}`)}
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
                data-field={`amount:${index}`}
                      />
                    </td>
                    <td>
                      <SuggestInput
                        options={suggestions.currencies}
                        value={posting.currency}
                        onChange={(currency) =>
                          updatePosting(index, { currency })
                        }
                        label={`${m.entry.currency} ${index + 1}`}
                        field={`currency:${index}`}
                        invalid={invalid(`currency:${index}`)}
                        onBlur={() => touch(`currency:${index}`)}
                      />
                    </td>
                    <td>
                      {/* 削除ボタンは、いちばん下の空行以外に出す */}
                      {form.postings.length > 2 &&
                        index < form.postings.length - 1 && (
                          <button
                            type="button"
                            className="remove-posting"
                            tabIndex={-1}
                            aria-label={m.entry.removePosting}
                            title={m.entry.removePosting}
                            onClick={() =>
                              update({
                                postings: form.postings.filter(
                                  (_, at) => at !== index,
                                ),
                              })
                            }
                          >
                            ×
                          </button>
                        )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>

            {balance !== undefined && (
              <p
                className={`entry-balance entry-balance-${balance.kind}`}
                role="status"
              >
                {balance.kind === "balanced"
                  ? m.entry.balanced
                  : balance.kind === "autoFill"
                    ? m.entry.autoFill(balance.text)
                    : m.entry.imbalance(balance.text)}
              </p>
            )}

            <div className="entry-labels">
              <label>
                {m.entry.tags}
                <input
                  value={form.tags}
                  onChange={(event) => update({ tags: event.target.value })}
                  onBlur={() => touch("tags")}
                  aria-invalid={invalid("tags")}
                data-field="tags"
                />
              </label>
              <label>
                {m.entry.links}
                <input
                  value={form.links}
                  onChange={(event) => update({ links: event.target.value })}
                  onBlur={() => touch("links")}
                  aria-invalid={invalid("links")}
                data-field="links"
                />
              </label>
            </div>
          </>
        )}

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

      {bubble && (
        <p
          className="field-bubble"
          role="alert"
          style={{ top: bubble.top, left: bubble.left }}
        >
          {bubble.text}
        </p>
      )}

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

/** 取引明細のリアルタイム貸借サマリ (Cognitive Artifacts)。 */
type BalanceSummary =
  | { kind: "balanced" }
  | { kind: "autoFill"; text: string }
  | { kind: "imbalance"; text: string };

function summarizeBalance(
  postings: readonly PostingDraft[],
  separator: string,
): BalanceSummary | undefined {
  const filled = postings.filter((posting) => !isBlank(posting));
  const totals = new Map<string, Decimal>();
  let priced = 0;
  let blankAmounts = 0;

  for (const posting of filled) {
    const raw = stripGrouping(posting.amount);
    if (raw === "") {
      blankAmounts += 1;
      continue;
    }
    const currency = posting.currency.trim();
    if (currency === "") continue;
    let value: Decimal;
    try {
      value = new Decimal(raw);
    } catch {
      continue;
    }
    if (!value.isFinite()) continue;
    priced += 1;
    totals.set(currency, (totals.get(currency) ?? new Decimal(0)).plus(value));
  }

  if (priced === 0) return undefined;

  const nonZero = [...totals.entries()].filter(([, sum]) => !sum.isZero());
  if (blankAmounts === 1 && nonZero.length > 0) {
    const text = nonZero
      .map(
        ([currency, sum]) =>
          `${groupDigits(sum.negated().toFixed(), separator)} ${currency}`,
      )
      .join(", ");
    return { kind: "autoFill", text };
  }
  if (blankAmounts === 0) {
    if (nonZero.length === 0) return { kind: "balanced" };
    const text = nonZero
      .map(
        ([currency, sum]) =>
          `${groupDigits(sum.toFixed(), separator)} ${currency}`,
      )
      .join(", ");
    return { kind: "imbalance", text };
  }
  return undefined;
}

/** 誤りを指す吹き出し。フォームの中の、その欄のすぐ下に置く。 */
type Bubble = { text: string; top: number; left: number };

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
