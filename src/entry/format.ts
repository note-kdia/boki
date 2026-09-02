import {
  stripGrouping,
  type EntryDraft,
  type PostingDraft,
  type TransactionDraft,
} from "./draft";

/**
 * draft を beancount のテキストに直す。
 *
 * 正はテキストなので、ここで書いたものがそのまま台帳に残り、人がエディタで
 * 読み、将来 git が追う。手で書いたものと並べて違和感がない形にする。
 *
 * 台帳の他の場所に合わせにいくことはしない (既存の書き方を推測して真似ると、
 * 揃っていない台帳で結果が予測できなくなる)。いつでも同じ形で書き、整形は
 * 別の道具の仕事にする。
 */

/** posting のインデント幅。設定にはしない (要るという声が出てから)。 */
const INDENT = "  ";

/**
 * 一つの directive のテキスト。末尾は改行で終わり、前後の空行は付けない。
 * どこにどう置くかは差し込む側が決める。
 */
export function formatEntry(draft: EntryDraft): string {
  switch (draft.type) {
    case "transaction":
      return formatTransaction(draft);
    case "open":
      // 通貨を書かなければ、この口座の通貨は限らない
      return line(draft.date, "open", draft.account, draft.currencies.join(","));
    case "close":
      return line(draft.date, "close", draft.account);
    case "pad":
      return line(draft.date, "pad", draft.account, draft.source);
    case "balance":
      return line(
        draft.date,
        "balance",
        draft.account,
        stripGrouping(draft.amount),
        draft.currency,
      );
  }
}

/** 一行で終わる directive。空の欄は書かずに詰める。 */
function line(...parts: string[]): string {
  return `${parts.filter((part) => part !== "").join(" ")}\n`;
}

function formatTransaction(draft: TransactionDraft): string {
  const header = [
    draft.date,
    draft.flag,
    ...describe(draft.payee, draft.narration),
    ...draft.tags.map((tag) => `#${tag}`),
    ...draft.links.map((link) => `^${link}`),
  ].join(" ");

  return [header, ...formatPostings(draft.postings), ""].join("\n");
}

/**
 * 支払先と摘要。beancount は文字列一つなら摘要、二つなら支払先と摘要と読む。
 * 支払先だけ書いたときは、摘要を空文字で置いて位置を保つ。
 */
function describe(payee: string, narration: string): string[] {
  if (payee === "") return narration === "" ? [] : [quote(narration)];
  return [quote(payee), quote(narration)];
}

function quote(text: string): string {
  return `"${text}"`;
}

/**
 * posting の行。勘定科目の幅と数の幅を揃えて、金額が縦に並ぶようにする。
 * 金額を省いた posting は勘定科目だけを書く。
 */
function formatPostings(postings: readonly PostingDraft[]): string[] {
  const numbers = postings.map((posting) => stripGrouping(posting.amount));
  const accountWidth = width(postings.map((posting) => posting.account));
  const numberWidth = width(numbers);

  return postings.map((posting, index) => {
    const line = `${INDENT}${posting.account}`;
    if (numbers[index] === "") return line;

    return (
      `${line.padEnd(INDENT.length + accountWidth)}  ` +
      `${numbers[index].padStart(numberWidth)} ${posting.currency}`
    );
  });
}

function width(values: readonly string[]): number {
  return values.reduce((longest, value) => Math.max(longest, value.length), 0);
}
