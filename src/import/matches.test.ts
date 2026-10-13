import { describe, expect, it } from "vitest";

import { loadRustledger, type FileMap } from "../ledger/rustledger";
import { matchRows, indexLedger, type ImportKey } from "./matches";

/**
 * 明細の行が、台帳のどの取引と重なっているか。
 *
 * もう一度落とした明細で、既に取り込んだ行が分かること。重なった取引をそのまま
 * 返すので、相手が実績か見込み (`#`) かは呼ぶ側が決められる。
 *
 * カードの明細を想定する。口座は `Liabilities:Card`、買い物は口座から見て負。
 * 台帳のテキストから本物の台帳を組んで数える。
 */

const CARD = "Liabilities:Card";
const WALLET = "Assets:Wallet";
const BANK = "Assets:Bank:Yucho";

const ACCOUNTS = `2026-01-01 open Liabilities:Card JPY
2026-01-01 open Assets:Bank:Yucho JPY
2026-01-01 open Assets:Wallet JPY
2026-01-01 open Expenses:Food JPY
2026-01-01 open Expenses:Daily JPY
`;

async function directivesOf(journal: string) {
  const { Ledger } = await loadRustledger();
  const files: FileMap = {
    "main.beancount": `option "operating_currency" "JPY"\ninclude "accounts.beancount"\n\n${journal}`,
    "accounts.beancount": ACCOUNTS,
  };
  return Ledger.fromFiles(files, "main.beancount").getDirectives();
}

/** 重なったかどうかだけを見る。相手そのものを見るのは最後の節で。 */
function matched(
  rows: readonly (ImportKey | undefined)[],
  tally: ReturnType<typeof indexLedger>,
): boolean[] {
  return matchRows(rows, tally).map((found) => found !== undefined);
}

/** 明細の一行。カードの利用なので、口座から見た額は負。 */
function row(date: string, yen: number): ImportKey {
  return { account: CARD, date, number: String(-yen), currency: "JPY" };
}

const VENDING = `2026-07-16 * "ミホンジハンキ" "" #imported
  Expenses:Food          200 JPY
  Liabilities:Card
`;

describe("同じ明細をもう一度落としたとき", () => {
  it("取り込んだ行は済みになり、まだの行は残る", async () => {
    const directives = await directivesOf(VENDING);

    const marks = matched(
      [row("2026-07-16", 200), row("2026-07-17", 1791)],
      indexLedger(directives, [CARD]),
    );

    expect(marks).toEqual([true, false]);
  });

  it("同じ日に同じ額が三行あって一行だけ書いてあれば、残り二行は取り込める", async () => {
    const directives = await directivesOf(VENDING);

    const marks = matched(
      [row("2026-07-16", 200), row("2026-07-16", 200), row("2026-07-16", 200)],
      indexLedger(directives, [CARD]),
    );

    // 自販機の 200 円が一日に何度も出る。一行ずつ突き合わせると、一行取り込んだ
    // だけで残りまで済みに見えてしまう
    expect(marks).toEqual([true, false, false]);
  });

  it("摘要も相手科目も違って構わない", async () => {
    const directives = await directivesOf(`2026-07-16 * "手で打った店名" "レシートを見て書いた"
  Expenses:Daily         200 JPY
  Liabilities:Card
`);

    const marks = matched([row("2026-07-16", 200)], indexLedger(directives, [CARD]));

    // 台帳に書くときに摘要は整えるし、相手科目は取り込む前には決まっていない
    expect(marks).toEqual([true]);
  });

  it("桁区切りや小数の書き方が違っても、同じ額とみなす", async () => {
    const directives = await directivesOf(`2026-07-17 * "ミホンストア" ""
  Expenses:Food       1,791.00 JPY
  Liabilities:Card
`);

    expect(matched([row("2026-07-17", 1791)], indexLedger(directives, [CARD]))).toEqual([
      true,
    ]);
  });

  it("日付が一日ずれていれば、別の行として残る", async () => {
    const directives = await directivesOf(VENDING);

    expect(matched([row("2026-07-17", 200)], indexLedger(directives, [CARD]))).toEqual([
      false,
    ]);
  });

  it("金額を読めなかった行は、取り込み済みにはしない", async () => {
    const directives = await directivesOf(VENDING);

    expect(matched([undefined], indexLedger(directives, [CARD]))).toEqual([false]);
  });
});

describe("口座ごとに数える", () => {
  it("財布から電子マネーへ入れた分は、どちらの明細から見ても済みになる", async () => {
    const directives = await directivesOf(`2026-08-01 * "" "チャージ"
  Assets:Wallet          3000 JPY
  Assets:Bank:Yucho     -3000 JPY
`);

    // 先に銀行の明細から取り込んであれば、電子マネー側の同じ行も済みとして出る。
    // どちらから作っても、二つの口座それぞれに posting が書かれるため
    const wallet = matched(
      [{ account: WALLET, date: "2026-08-01", number: "3000", currency: "JPY" }],
      indexLedger(directives, [WALLET]),
    );
    const bank = matched(
      [{ account: BANK, date: "2026-08-01", number: "-3000", currency: "JPY" }],
      indexLedger(directives, [BANK]),
    );

    expect([wallet, bank]).toEqual([[true], [true]]);
  });

  it("符号が逆の行は当たらない", async () => {
    const directives = await directivesOf(VENDING);

    // カードの返金 (口座から見て正) は、同じ額の買い物とは別の行
    expect(
      matched(
        [{ account: CARD, date: "2026-07-16", number: "200", currency: "JPY" }],
        indexLedger(directives, [CARD]),
      ),
    ).toEqual([false]);
  });

  it("残高の宣言は明細の一行ではないので数えない", async () => {
    const directives = await directivesOf(`2026-07-16 balance Liabilities:Card  -200 JPY
`);

    expect(matched([row("2026-07-16", 200)], indexLedger(directives, [CARD]))).toEqual([
      false,
    ]);
  });
});

describe("重なった相手", () => {
  it("台帳のその取引をそのまま返す", async () => {
    const directives = await directivesOf(VENDING);

    const [found] = matchRows([row("2026-07-16", 200)], indexLedger(directives, [CARD]));

    expect(found).toMatchObject({ date: "2026-07-16", payee: "ミホンジハンキ", flag: "*" });
  });

  it("見込みとも重なる。実績か見込みかは呼ぶ側が決められる", async () => {
    // 家賃の見込みが先に書いてあり、実際の引き落としがこれから来る
    const directives = await directivesOf(`2026-08-01 # "大家" "8月分家賃"
  Expenses:Daily        85000 JPY
  Liabilities:Card
`);

    const [found] = matchRows([row("2026-08-01", 85000)], indexLedger(directives, [CARD]));

    expect(found).toMatchObject({ flag: "#" });
  });
});
