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
 * いまは transaction だけ。他の種別は `type` で分かれる変種として足す。
 */

export type EntryDraft = TransactionDraft;

export type TransactionDraft = {
  type: "transaction";
  /** `YYYY-MM-DD`。 */
  date: string;
  flag: "*" | "!";
  payee: string;
  narration: string;
  /** `#` を含まない名前。 */
  tags: string[];
  /** `^` を含まない名前。 */
  links: string[];
  postings: PostingDraft[];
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
 * 勘定科目。rustledger が受ける形をそのまま写す。根の名前は beancount の既定
 * (`name_assets` などは追わない)。
 *
 * 区分の頭は小文字では始められない (`Expenses:food` はパースエラー)。ASCII の
 * 大文字である必要はなく、`Expenses:食費` も `Expenses:Übrig` も書ける。区切りの
 * `:` 以外に使える記号は `-` だけで、`_` と `.` は通らない。
 */
const ACCOUNT =
  /^(Assets|Liabilities|Equity|Income|Expenses)(:(?!\p{Ll})[\p{L}\p{N}][\p{L}\p{N}-]*)+$/u;

/** 通貨コード。beancount の綴りに合わせる。 */
const CURRENCY = /^[A-Z][A-Z0-9'._-]{0,22}[A-Z0-9]$/;

/** タグとリンクの名前。非 ASCII は rustledger が P0012 で撥ねる。 */
const LABEL = /^[A-Za-z0-9\-_/.]+$/;

const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

/**
 * テキストに直す前に分かる誤りを挙げる。
 *
 * ここで見るのは、この一つの directive だけで判じられること。未 open の勘定科目や
 * 貸借の不一致は他の directive を見ないと分からないので見ない。それらは台帳を
 * 組み直したあとの誤り一覧に出る。
 */
export function validateDraft(draft: EntryDraft): DraftProblem[] {
  const problems: DraftProblem[] = [];
  const add = (field: DraftField, reason: DraftProblemReason, index?: number) =>
    problems.push(index === undefined ? { field, reason } : { field, index, reason });

  if (draft.date === "") add("date", "missing");
  else if (!isRealDate(draft.date)) add("date", "date_format");

  if (hasQuoteOrNewline(draft.payee)) add("payee", "quote_or_newline");
  if (hasQuoteOrNewline(draft.narration)) add("narration", "quote_or_newline");

  for (const tag of draft.tags) {
    if (!LABEL.test(tag)) add("tags", "label_name");
  }
  for (const link of draft.links) {
    if (!LABEL.test(link)) add("links", "label_name");
  }

  if (draft.postings.length < 2) add("postings", "too_few_postings");

  let blanks = 0;
  draft.postings.forEach((posting, index) => {
    if (posting.account === "") add("account", "missing", index);
    else if (!ACCOUNT.test(posting.account)) add("account", "account_name", index);

    if (posting.amount === "") {
      blanks++;
      // 金額を省いた posting に通貨だけ書いてある。書けないので金額を求める。
      if (posting.currency !== "") add("amount", "missing", index);
      return;
    }

    if (!isNumber(posting.amount)) add("amount", "amount_number", index);
    if (posting.currency === "") add("currency", "missing", index);
    else if (!CURRENCY.test(posting.currency)) add("currency", "currency_name", index);
  });

  if (blanks > 1) add("postings", "too_many_blank_amounts");

  return problems;
}

/** 実在する日付か。`2025-02-30` のような、形だけ合っているものを落とす。 */
function isRealDate(text: string): boolean {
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
