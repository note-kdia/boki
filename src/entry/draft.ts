/**
 * フォームが組み立てる、これから台帳に書き足す directive。
 *
 * `DirectiveJson` (パース結果) とは別の型にしてある。入力には結果の型では
 * 表せない状態があるため。金額は打った文字列のまま、通貨はまだ空、金額を
 * 省いた posting が一つある、といった途中の形を持てる必要がある。
 *
 * 欄はすべて文字列で、空文字が未入力を表す。フォームの状態をそのまま持てる形に
 * しておき、テキストに直すのは `format.ts`、確かめるのは `validateDraft`。
 * 汎用フォームも将来の簡易入力フォームも、この型を作るところまでが仕事になる。
 *
 * 種別は `type` で分かれる。どの種別も日付を持ち、それ以外の欄は種別ごとに
 * 違う。書けない組み合わせ (close に金額) は型で作れないようにしてある。
 */

import { rootNames, type AccountRoots } from "../ledger/accountRoots";
import { isLabelName } from "../ledger/labels";

export type EntryDraft =
  | TransactionDraft
  | OpenDraft
  | CloseDraft
  | BalanceDraft
  | PadDraft;

export type TransactionDraft = {
  type: "transaction";
  /** `YYYY-MM-DD`。 */
  date: string;
  /**
   * 記帳済み (`*`)、未確定 (`!`)、見込み (`#`)。
   *
   * `#` はまだ起きていないものの印。台帳には普通の取引として書かれるので
   * 仕訳帳にも残高にも入るが、計算書は既定で除く (`plans/forecast.md`)。
   */
  flag: "*" | "!" | "#";
  payee: string;
  narration: string;
  /** `#` を含まない名前。 */
  tags: string[];
  /** `^` を含まない名前。 */
  links: string[];
  postings: PostingDraft[];
};

/** 口座を開く。 */
export type OpenDraft = {
  type: "open";
  date: string;
  account: string;
  /** 空ならこの口座の通貨を限らない。 */
  currencies: string[];
};

/** 口座を閉じる。以後その口座には書けなくなる。 */
export type CloseDraft = {
  type: "close";
  date: string;
  account: string;
};

/** その日の残高を宣言し、台帳の計算と突き合わせる。 */
export type BalanceDraft = {
  type: "balance";
  date: string;
  account: string;
  /** 打った文字列のまま。省けない (突き合わせる相手が要る)。 */
  amount: string;
  currency: string;
};

/**
 * 残高の差額を、もう一つの勘定科目から補う。
 *
 * 金額は書かない。次の balance との差を beancount が計算して、その額の取引を
 * 自動で作る。開始残高を入れるときによく使う。
 */
export type PadDraft = {
  type: "pad";
  date: string;
  /** 差額を入れる先。 */
  account: string;
  /** 差額の出どころ (`Equity:Opening-Balances` など)。 */
  source: string;
};

export type PostingDraft = {
  account: string;
  /** 打った文字列のまま。空なら金額を省いて書き、貸借の帳尻は beancount に任せる。 */
  amount: string;
  currency: string;
};

/** 入力の誤り。文言は持たず、どの欄が何で駄目かだけを返す。 */
export type DraftProblem = {
  field: DraftField;
  /** posting の欄のとき、何番目か。 */
  index?: number;
  reason: DraftProblemReason;
};

export type DraftField =
  | "date"
  | "payee"
  | "narration"
  | "tags"
  | "links"
  /** open に書く通貨の並び。 */
  | "currencies"
  /** pad の、差額の出どころ。 */
  | "source"
  /** posting の並び全体に関わるもの。 */
  | "postings"
  | "account"
  | "amount"
  | "currency";

export type DraftProblemReason =
  /** 空欄。 */
  | "missing"
  /** `YYYY-MM-DD` でないか、その日が実在しない。 */
  | "date_format"
  /** 勘定科目の綴りとして通らない。 */
  | "account_name"
  /** 数として読めない。 */
  | "amount_number"
  /** 通貨コードの綴りとして通らない。 */
  | "currency_name"
  /** タグ・リンクに使えない字がある (非 ASCII は P0012 になる)。 */
  | "label_name"
  /** 改行かダブルクォートが混ざっている。 */
  | "quote_or_newline"
  /** posting が一つしかない。 */
  | "too_few_postings"
  /** 金額を省いた posting が二つ以上ある。 */
  | "too_many_blank_amounts";

/**
 * 根より下の区分。rustledger の字句規則 (`Token::Account` の正規表現、
 * `is_valid_account_name` が正) をそのまま写す。
 *
 * 頭は大文字 (Lu)・caseless (Lo)・titlecase (Lt) か ASCII 数字。小文字始まりは
 * パースエラーになり (`Expenses:food`)、`ー` のような修飾文字 (Lm) や非 ASCII の
 * 数字も頭には置けない。二文字目からは Unicode の文字・ASCII 数字・`-` に加えて
 * 非 ASCII なら何でも通る (`費用:音楽:カラオケ・スタジオ` は有効)。ASCII の記号は
 * `-` だけで、`_` と `.` は通らない。
 */
const SEGMENT = /^[\p{Lu}\p{Lo}\p{Lt}0-9][\p{L}0-9\-\u{80}-\u{10FFFF}]*$/u;

/**
 * 勘定科目として通るか。根の名前は台帳が決める (`option "name_assets" "資産"`
 * を書いた台帳では `資産:銀行` が正しく、`Assets:Bank` は通らない)。
 */
function isAccountName(account: string, roots: AccountRoots): boolean {
  const [root, ...rest] = account.split(":");
  if (!rootNames(roots).includes(root)) return false;
  return rest.length > 0 && rest.every((segment) => SEGMENT.test(segment));
}

/** 通貨コード。beancount の綴りに合わせる。 */
const CURRENCY = /^[A-Z][A-Z0-9'._-]{0,22}[A-Z0-9]$/;

const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

/**
 * テキストに直す前に分かる誤りを挙げる。
 *
 * ここで見るのは、この一つの directive だけで判じられること。未 open の勘定科目や
 * 貸借の不一致は他の directive を見ないと分からないので見ない。それらは台帳を
 * 組み直したあとの誤り一覧に出る。
 */
export function validateDraft(
  draft: EntryDraft,
  roots: AccountRoots,
): DraftProblem[] {
  return [...checkDate(draft.date), ...checkBody(draft, roots)];
}

function checkBody(draft: EntryDraft, roots: AccountRoots): DraftProblem[] {
  switch (draft.type) {
    case "transaction":
      return checkTransaction(draft, roots);
    case "open":
      return [
        ...checkAccount(draft.account, roots),
        ...draft.currencies.flatMap((currency) =>
          CURRENCY.test(currency)
            ? []
            : [{ field: "currencies", reason: "currency_name" } as const],
        ),
      ];
    case "close":
      return checkAccount(draft.account, roots);
    case "balance":
      return [
        ...checkAccount(draft.account, roots),
        ...checkAmount(draft.amount, draft.currency),
      ];
    case "pad":
      return [
        ...checkAccount(draft.account, roots),
        // 二つ目の勘定科目も同じ見方をする。誤りだけ別の欄に付け替える。
        ...checkAccount(draft.source, roots).map((problem) => ({
          ...problem,
          field: "source" as const,
        })),
      ];
  }
}

function checkDate(date: string): DraftProblem[] {
  if (date === "") return [{ field: "date", reason: "missing" }];
  if (!isRealDate(date)) return [{ field: "date", reason: "date_format" }];
  return [];
}

function checkAccount(
  account: string,
  roots: AccountRoots,
  index?: number,
): DraftProblem[] {
  const at = index === undefined ? {} : { index };
  if (account === "") return [{ field: "account", ...at, reason: "missing" }];
  if (!isAccountName(account, roots))
    return [{ field: "account", ...at, reason: "account_name" }];
  return [];
}

/** 金額と通貨の組。省けない場所で使う (取引は空欄を許すので自前で見る)。 */
function checkAmount(
  amount: string,
  currency: string,
  index?: number,
): DraftProblem[] {
  const at = index === undefined ? {} : { index };
  const problems: DraftProblem[] = [];

  if (amount === "") problems.push({ field: "amount", ...at, reason: "missing" });
  else if (!isNumber(amount))
    problems.push({ field: "amount", ...at, reason: "amount_number" });

  if (currency === "")
    problems.push({ field: "currency", ...at, reason: "missing" });
  else if (!CURRENCY.test(currency))
    problems.push({ field: "currency", ...at, reason: "currency_name" });

  return problems;
}

function checkTransaction(
  draft: TransactionDraft,
  roots: AccountRoots,
): DraftProblem[] {
  const problems: DraftProblem[] = [];

  if (hasQuoteOrNewline(draft.payee))
    problems.push({ field: "payee", reason: "quote_or_newline" });
  if (hasQuoteOrNewline(draft.narration))
    problems.push({ field: "narration", reason: "quote_or_newline" });

  for (const tag of draft.tags) {
    if (!isLabelName(tag)) problems.push({ field: "tags", reason: "label_name" });
  }
  for (const link of draft.links) {
    if (!isLabelName(link))
      problems.push({ field: "links", reason: "label_name" });
  }

  if (draft.postings.length < 2)
    problems.push({ field: "postings", reason: "too_few_postings" });

  let blanks = 0;
  draft.postings.forEach((posting, index) => {
    problems.push(...checkAccount(posting.account, roots, index));

    if (posting.amount === "") {
      blanks++;
      // 金額を省いた posting に通貨だけ書いてある。書けないので金額を求める。
      if (posting.currency !== "")
        problems.push({ field: "amount", index, reason: "missing" });
      return;
    }

    problems.push(...checkAmount(posting.amount, posting.currency, index));
  });

  if (blanks > 1)
    problems.push({ field: "postings", reason: "too_many_blank_amounts" });

  return problems;
}

/** 実在する日付か。`2025-02-30` のような、形だけ合っているものを落とす。 */
export function isRealDate(text: string): boolean {
  const match = DATE.exec(text);
  if (match === null) return false;

  const [year, month, day] = match.slice(1).map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

/**
 * 数として読めるか。台帳には `1,000.50` のような桁区切り付きも書けるので、
 * 打ったものも同じように受ける (書き出すときに区切りは落とす)。
 */
function isNumber(text: string): boolean {
  return /^-?\d+(\.\d+)?$/.test(stripGrouping(text));
}

/** 桁区切りと空白を落とす。 */
export function stripGrouping(text: string): string {
  return text.replace(/[,\s]/g, "");
}

/**
 * 文字列にできない字が入っているか。beancount の文字列に改行は書けず、
 * ダブルクォートはエスケープが要る。家計簿で要ることは稀なので受けない。
 */
function hasQuoteOrNewline(text: string): boolean {
  return /["\n\r]/.test(text);
}
