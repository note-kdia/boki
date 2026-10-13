import { beforeAll, describe, expect, it } from "vitest";

import { readAccountRoots } from "../ledger/accountRoots";
import { loadRustledger, type FileMap } from "../ledger/rustledger";
import { createLedgerWorkerCore } from "../ledger/worker/ledgerWorkerCore";
import { flatten } from "./accountTree";
import { balanceQuery, readAccountAmounts } from "./balanceQuery";
import {
  balanceSheet,
  incomeStatement,
  totalOf,
  type Statement,
} from "./statement";

/**
 * 貸借対照表と損益計算書。
 *
 * 台帳を組んで BQL に問い、返った行を計算書として読める形にするところまでを
 * 通しで見る。台帳では負の額で記録される収入・負債・純資産が正で並ぶこと、
 * 締めの一行が期待どおりであることが中心。
 */

const LEDGER: FileMap = {
  "main.beancount": `option "operating_currency" "JPY"

2024-12-01 open Assets:Bank:Yucho JPY
2024-12-01 open Assets:Cash JPY
2024-12-01 open Liabilities:Card JPY
2024-12-01 open Equity:Opening JPY
2024-12-01 open Income:Salary JPY
2024-12-01 open Expenses:Food JPY
2024-12-01 open Expenses:Food:Groceries JPY
2024-12-01 open Expenses:Rent JPY

2024-12-01 * "開始残高"
  Assets:Bank:Yucho  400000 JPY
  Equity:Opening

2024-12-20 * "スーパー" "去年の買い物"
  Expenses:Food:Groceries  3000 JPY
  Assets:Cash

2025-01-25 * "勤務先" "1月分給与"
  Assets:Bank:Yucho  320000 JPY
  Income:Salary

2025-01-27 * "大家" "1月分家賃"
  Expenses:Rent       85000 JPY
  Assets:Bank:Yucho

2025-01-28 * "スーパー" "食料品 (カード払い)"
  Expenses:Food:Groceries  4200 JPY
  Liabilities:Card

2025-01-30 * "コンビニ" "昼食"
  Expenses:Food        780 JPY
  Assets:Cash
`,
};

const JANUARY = { from: "2025-01-01", to: "2025-01-31" };

/** 台帳を組んで、その時点の貸借対照表と、その期間の損益計算書を作る。 */
let statementsOf: (
  files: FileMap,
  period: { from: string; to: string },
) => { bs: Statement; is: Statement };

beforeAll(async () => {
  const core = createLedgerWorkerCore(await loadRustledger());

  statementsOf = (files, period) => {
    const built = core.handle({
      type: "build",
      files,
      entryPoint: "main.beancount",
    });
    if (built.type !== "snapshot") throw new Error("台帳を組めなかった");

    const ask = (queryString: string) => {
      const response = core.handle({ type: "query", queryString });
      if (response.type !== "queryResult")
        throw new Error("問い合わせできなかった");
      expect(response.result.errors).toEqual([]);
      return readAccountAmounts(response.result);
    };

    const roots = readAccountRoots(files, "main.beancount");
    return {
      // 貸借対照表はその日までの累計、損益計算書はその期間の増減
      bs: balanceSheet(ask(balanceQuery({ to: period.to })), roots),
      is: incomeStatement(ask(balanceQuery(period)), roots),
    };
  };
});

/** その口座の行を、通貨1つの金額として読む。 */
function amountOf(statement: Statement, account: string): string | undefined {
  const node = statement.sections
    .flatMap((section) => flatten(section.nodes))
    .find((item) => item.account === account);
  return node?.amounts[0]?.number;
}

describe("損益計算書", () => {
  it("収入は正で並ぶ (台帳では貸方の負)", () => {
    const { is } = statementsOf(LEDGER, JANUARY);

    expect(amountOf(is, "Income:Salary")).toBe("320000");
  });

  it("費用はそのまま正で、親には子の合計が積み上がる", () => {
    const { is } = statementsOf(LEDGER, JANUARY);

    // 食費そのものの 780 と、子の食料品 4200
    expect(amountOf(is, "Expenses:Food")).toBe("4980");
    expect(amountOf(is, "Expenses")).toBe("89980");
  });

  it("締めの一行は、収入から費用を引いた当期純利益", () => {
    const { is } = statementsOf(LEDGER, JANUARY);

    // 320000 - (85000 + 4980)
    expect(is.net).toEqual([{ number: "230020", currency: "JPY" }]);
  });

  it("資産や負債は載らない", () => {
    const { is } = statementsOf(LEDGER, JANUARY);

    expect(is.sections.map((section) => section.type)).toEqual([
      "income",
      "expenses",
    ]);
  });
});

describe("貸借対照表", () => {
  it("資産は期間より前の取引も含めた、その日の残高になる", () => {
    const { bs } = statementsOf(LEDGER, JANUARY);

    // 400000 + 320000 - 85000
    expect(amountOf(bs, "Assets:Bank:Yucho")).toBe("635000");
    // 去年の買い物 3000 と、1月の昼食 780
    expect(amountOf(bs, "Assets:Cash")).toBe("-3780");
  });

  it("負債と純資産は正で並ぶ (台帳では貸方の負)", () => {
    const { bs } = statementsOf(LEDGER, JANUARY);

    expect(amountOf(bs, "Liabilities:Card")).toBe("4200");
    expect(amountOf(bs, "Equity:Opening")).toBe("400000");
  });

  it("締めの一行は、資産から負債を引いた Net", () => {
    const { bs } = statementsOf(LEDGER, JANUARY);

    // (635000 - 3780) - 4200
    expect(bs.net).toEqual([{ number: "627020", currency: "JPY" }]);
  });

  it("収入や費用は載らない", () => {
    const { bs } = statementsOf(LEDGER, JANUARY);

    expect(bs.sections.map((section) => section.type)).toEqual([
      "assets",
      "liabilities",
      "equity",
    ]);
  });

  it("根ごとの合計は、その根のツリーの頭と同じ", () => {
    const { bs } = statementsOf(LEDGER, JANUARY);

    expect(totalOf(bs.sections, "assets")).toEqual([
      { number: "631220", currency: "JPY" },
    ]);
  });
});

describe("根の名前を変えた台帳", () => {
  const RENAMED: FileMap = {
    "main.beancount": `option "operating_currency" "JPY"
option "name_assets" "資産"
option "name_income" "収入"

2025-01-01 open 資産:現金 JPY
2025-01-01 open 収入:給与 JPY

2025-01-25 * "勤務先" "1月分給与"
  資産:現金  320000 JPY
  収入:給与
`,
  };

  it("台帳が使っている名前のまま、符号だけが計算書のものになる", () => {
    const { bs, is } = statementsOf(RENAMED, JANUARY);

    expect(amountOf(bs, "資産:現金")).toBe("320000");
    expect(amountOf(is, "収入:給与")).toBe("320000");
    expect(is.net).toEqual([{ number: "320000", currency: "JPY" }]);
  });
});
