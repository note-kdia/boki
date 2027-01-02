import { describe, expect, it } from "vitest";

import { DEFAULT_ACCOUNT_ROOTS } from "../ledger/accountRoots";
import {
  collectSuggestions,
  recentLedgerAccounts,
  recentPayees,
} from "./suggestions";
import type { DirectiveJson, LedgerOptions } from "../ledger/rustledger";

/** 一つの科目に、財布から払った取引。 */
function paid(date: string, payee: string, account: string): DirectiveJson {
  return {
    type: "transaction",
    date,
    flag: "*",
    payee,
    narration: "",
    tags: [],
    links: [],
    postings: [
      { account, units: { number: "100", currency: "JPY" } },
      { account: "Assets:Cash" },
    ],
  };
}

describe("台帳の直近の取引から候補を採る", () => {
  const TODAY = "2025-03-01";
  const history = [
    paid("2025-01-10", "大家", "Expenses:Rent"),
    paid("2025-02-01", "スーパー", "Expenses:Food"),
    paid("2025-02-01", "食堂", "Expenses:Food"),
    paid("2025-02-10", "書店", "Expenses:Books"),
    paid("2025-04-01", "旅館", "Expenses:Travel"),
  ];

  it("取引先は新しい順に出て、先の日付の見込みは数えない", () => {
    // 同じ日なら、後に書いた食堂が新しい
    expect(recentPayees(history, TODAY, 5)).toEqual([
      "書店",
      "食堂",
      "スーパー",
      "大家",
    ]);
  });

  it("勘定科目を選んでいれば、その科目の相手が先で、残りを全体から補う", () => {
    expect(recentPayees(history, TODAY, 3, "Expenses:Rent")).toEqual([
      "大家",
      "書店",
      "食堂",
    ]);
  });

  it("支出の勘定科目は費用と振替先だけを挙げ、支払元や給与の入金先は混ぜない", () => {
    const withTransferAndIncome: DirectiveJson[] = [
      ...history,
      {
        type: "transaction",
        date: "2025-02-15",
        flag: "*",
        payee: "勤務先",
        narration: "給与",
        tags: [],
        links: [],
        postings: [
          { account: "Assets:Bank", units: { number: "300000", currency: "JPY" } },
          { account: "Income:Salary" },
        ],
      },
      {
        type: "transaction",
        date: "2025-02-20",
        flag: "*",
        narration: "チャージ",
        tags: [],
        links: [],
        postings: [
          { account: "Assets:Suica", units: { number: "3000", currency: "JPY" } },
          { account: "Assets:Cash" },
        ],
      },
    ];

    expect(
      recentLedgerAccounts(
        withTransferAndIncome,
        TODAY,
        "expense-account",
        DEFAULT_ACCOUNT_ROOTS,
      ),
    ).toEqual([
      "Assets:Suica",
      "Expenses:Books",
      "Expenses:Food",
      "Expenses:Rent",
    ]);

    expect(
      recentLedgerAccounts(
        withTransferAndIncome,
        TODAY,
        "expense-funding",
        DEFAULT_ACCOUNT_ROOTS,
      ),
    ).toEqual(["Assets:Cash"]);

    expect(
      recentLedgerAccounts(
        withTransferAndIncome,
        TODAY,
        "income-account",
        DEFAULT_ACCOUNT_ROOTS,
      ),
    ).toEqual(["Income:Salary"]);

    expect(
      recentLedgerAccounts(
        withTransferAndIncome,
        TODAY,
        "income-funding",
        DEFAULT_ACCOUNT_ROOTS,
      ),
    ).toEqual(["Assets:Suica", "Assets:Bank"]);
  });
});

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
