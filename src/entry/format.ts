import stringWidth from "string-width";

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
 * 別の道具の仕事にする。揃え方は台帳に書かれた `currency_column` だけで決まる。
 */

/** posting のインデント幅。設定にはしない (要るという声が出てから)。 */
const INDENT = "  ";

/** 通貨が入り切らないときに、勘定科目と数値のあいだに残す空白 (Fava と同じ)。 */
const MIN_GAP = 1;

export type FormatOptions = {
  /** 通貨を始める桁 (1 始まり)。boki-option の `currency_column`。 */
  currencyColumn: number;
};

/**
 * 一つの directive のテキスト。末尾は改行で終わり、前後の空行は付けない。
 * どこにどう置くかは差し込む側が決める。
 */
export function formatEntry(draft: EntryDraft, options: FormatOptions): string {
  switch (draft.type) {
    case "transaction":
      return formatTransaction(draft, options);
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

function formatTransaction(
  draft: TransactionDraft,
  options: FormatOptions,
): string {
  const header = [
    draft.date,
    draft.flag,
    ...describe(draft.payee, draft.narration),
    ...draft.tags.map((tag) => `#${tag}`),
    ...draft.links.map((link) => `^${link}`),
  ].join(" ");

  return [
    header,
    ...formatPostings(draft.postings, options.currencyColumn),
    "",
  ].join("\n");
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
 * posting の行。通貨が `currencyColumn` の桁から始まるように空白を置く。
 * 取引の中だけで揃えるのではないので、取引をまたいでも金額が縦に並ぶ。
 * 勘定科目と数値で桁を使い切ったときは詰めずに桁を越える。
 * 金額を省いた posting は勘定科目だけを書く。
 *
 * 桁は等幅フォントで見たときの見た目で数える。`String.length` は UTF-16 の
 * 要素数なので、全角を含む勘定科目 (`費用:食料品` は 6 文字で 11 桁) では
 * 揃わない。Ambiguous 幅の文字 (○ ± × など) は 1 桁として数える
 * (string-width の既定)。等幅フォントは欧文フォントに CJK を継ぐ形が多く、
 * そこでは 1 桁で描かれる。
 */
function formatPostings(
  postings: readonly PostingDraft[],
  currencyColumn: number,
): string[] {
  return postings.map((posting) => {
    const account = `${INDENT}${posting.account}`;
    const number = stripGrouping(posting.amount);
    if (number === "") return account;

    // 通貨の手前は空白一つなので、数値は currencyColumn の二つ手前で終わる
    const gap = Math.max(
      currencyColumn - 2 - stringWidth(account) - stringWidth(number),
      MIN_GAP,
    );

    return `${account}${" ".repeat(gap)}${number} ${posting.currency}`;
  });
}
