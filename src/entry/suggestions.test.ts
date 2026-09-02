import { describe, expect, it } from "vitest";

import { collectSuggestions } from "./suggestions";
import type { DirectiveJson, LedgerOptions } from "../ledger/rustledger";

/**
 * 記入のときに挙げる候補の仕様。
 *
 * 打つ手間を省くだけでなく、綴りの揺れを防ぐためのもの。だから候補は台帳に
 * 実際に書いてあるものだけから作る。
 */

const directives: DirectiveJson[] = [
  { type: "open", date: "2024-01-01", account: "Assets:Bank:Yucho", currencies: ["JPY"] },
  { type: "open", date: "2024-01-01", account: "Expenses:Food", currencies: [] },
  {
    type: "transaction",
    date: "2025-01-28",
    flag: "*",
    payee: "スーパー",
    narration: "食料品",
    tags: ["groceries"],
    links: ["receipt-01"],
    postings: [
      { account: "Expenses:Food", units: { number: "4200", currency: "JPY" } },
      { account: "Assets:Bank:Yucho", units: { number: "-4200", currency: "JPY" } },
    ],
  },
  {
    type: "transaction",
    date: "2025-02-01",
    flag: "*",
    narration: "現金の補充",
    tags: [],
    links: [],
    postings: [
      { account: "Assets:Cash", units: { number: "20", currency: "USD" } },
      { account: "Assets:Bank:Yucho" },
    ],
  },
];

describe("台帳から候補を集める", () => {
  it("open した勘定科目も、取引に出てくる勘定科目も挙がる", () => {
    const { accounts } = collectSuggestions(directives);

    expect(accounts).toEqual([
      "Assets:Bank:Yucho",
      "Assets:Cash",
      "Expenses:Food",
    ]);
  });

  it("支払先・タグ・リンクは、書いたことのあるものだけ挙がる", () => {
    const { payees, tags, links } = collectSuggestions(directives);

    expect(payees).toEqual(["スーパー"]);
    expect(tags).toEqual(["groceries"]);
    expect(links).toEqual(["receipt-01"]);
  });

  it("運用通貨がいちばん先に出て、他の通貨が続く", () => {
    const options = { operating_currencies: ["JPY"] } as LedgerOptions;

    expect(collectSuggestions(directives, options).currencies).toEqual([
      "JPY",
      "USD",
    ]);
  });

  it("台帳がまだ空でも、候補が空で返るだけ", () => {
    expect(collectSuggestions([])).toEqual({
      accounts: [],
      currencies: [],
      payees: [],
      tags: [],
      links: [],
    });
  });
});
