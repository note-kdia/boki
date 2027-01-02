import Decimal from "decimal.js";

import { groupDigits } from "../journal/amounts";
import { rootNames, type AccountRoots } from "../ledger/accountRoots";
import type { DirectiveJson, PostingJson } from "../ledger/rustledger";
import type { Messages } from "../ui/messages";
import {
  stripGrouping,
  type BalanceDraft,
  type DraftProblem,
  type EntryDraft,
  type PostingDraft,
  type TransactionDraft,
} from "./draft";

/**
 * 記入フォームの欄の状態と、そこから導くもの。
 *
 * 新しく書くフォーム (`EntryForm`) と、台帳にある記入を編集する窓
 * (`src/journal/EntryDialog.tsx`) が同じ欄を使う。描画は `EntryFields.tsx`、
 * 状態の更新は `useEntryFields.ts` が受け持ち、ここには React に依存しない
 * 変換だけを置く。
 */

export const KINDS = ["transaction", "balance", "pad", "open", "close"] as const;

/** 取引の記号。台帳に書かれるものそのもの。押すとこの順に回る。 */
const FLAGS: readonly TransactionDraft["flag"][] = ["*", "!", "#"];

export function nextFlag(flag: TransactionDraft["flag"]): TransactionDraft["flag"] {
  return FLAGS[(FLAGS.indexOf(flag) + 1) % FLAGS.length];
}

export type Kind = (typeof KINDS)[number];

/** 欄ごとの誤りを引くための鍵。posting の欄は位置まで含める。 */
export function keyOf(problem: DraftProblem): string {
  return problem.index === undefined
    ? problem.field
    : `${problem.field}:${problem.index}`;
}

/**
 * 明細の一行。
 *
 * `sourceIndex` は、台帳にある取引から写した行が、元の取引の何番目の posting か。
 * 足した行には無い。行を足したり消したりすると並びの位置はずれるので、行に付いた
 * コメントを書き戻す先はこの番号で決める (`src/journal/editEntry.ts`)。
 */
export type PostingRow = PostingDraft & { sourceIndex?: number };

/**
 * 画面の状態。種別ごとの欄をまとめて持つ。
 *
 * 種別を切り替えても、打った欄は消さずに持ち、draft を組むときに種別の要る欄
 * だけを読む。
 */
export type FormState = {
  kind: Kind;
  date: string;
  flag: TransactionDraft["flag"];
  payee: string;
  narration: string;
  /** 打ったままの一行。draft にするときに空白で切る。 */
  tags: string;
  links: string;
  postings: PostingRow[];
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

export function emptyPosting(currency = ""): PostingRow {
  return { account: "", amount: "", currency };
}

function today(): string {
  return new Date().toLocaleDateString("sv-SE");
}

/** フォームで選べる記号ならそのまま返す。それ以外 (`P` など) は undefined。 */
export function knownFlag(flag: string): TransactionDraft["flag"] | undefined {
  return FLAGS.find((known) => known === flag);
}

/** 何も打っていない明細の行か。 */
export function isBlank(posting: PostingDraft): boolean {
  return (
    posting.account.trim() === "" &&
    posting.amount.trim() === "" &&
    posting.currency.trim() === ""
  );
}

/** 台帳に渡す明細から、末尾の空の明細を除く。 */
export function withoutTrailingBlanks(postings: readonly PostingRow[]): PostingRow[] {
  const kept = [...postings];
  while (kept.length > 0 && isBlank(kept[kept.length - 1])) kept.pop();
  return kept;
}

export function initialForm(currency: string): FormState {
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
export function typedContent(form: FormState): string {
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
 * 仕訳帳から「複製」で来たときと、台帳にある記入を編集するときに使う。日付も元の
 * directive のまま写し、いつの記入にするかは利用者が決める。
 *
 * フォームに無い種別 (price や note など) では undefined を返す。
 * 明細の原価や価格も落ちる (フォームに欄が無い)。
 */
export function formFrom(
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
        flag: knownFlag(directive.flag) ?? "*",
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
export function formFromDraft(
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

export function toDraft(form: FormState): EntryDraft {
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

/** 取引明細のリアルタイム貸借サマリ (Cognitive Artifacts)。 */
export type BalanceSummary =
  | { kind: "balanced" }
  | { kind: "autoFill"; text: string }
  | { kind: "imbalance"; text: string };

export function summarizeBalance(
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

export function problemText(
  problem: DraftProblem,
  m: Messages,
  roots: AccountRoots,
): string {
  // 勘定科目の文言だけは、その台帳が使っている根の名前を差し込む
  const text = m.entry.problems[problem.reason];
  return typeof text === "function" ? text(rootNames(roots)) : text;
}
