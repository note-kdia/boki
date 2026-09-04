import { describe, expect, it } from "vitest";

import { loadRustledger } from "./rustledger";

/**
 * boki が rustledger に期待する最小限の振る舞いを、家計簿の実例で確かめる。
 *
 * ここで確かめるのは「口座定義と仕訳を別ファイルに分けて書いた家計簿を、
 * include をまたいで読み、仕訳として取り出し、口座残高を集計できる」こと。
 * Phase 3 の仕訳帳ビューと Phase 4 のエディタは、この土台の上に乗る。
 */

const ACCOUNTS = `2025-01-01 open Assets:Bank:Yucho JPY
2025-01-01 open Income:Salary JPY
2025-01-01 open Expenses:Food JPY
2025-01-01 open Expenses:Rent JPY
`;

const JOURNAL = `option "title" "家計簿"
option "operating_currency" "JPY"
include "accounts.beancount"

2025-01-25 * "勤務先" "1月分給与"
  Assets:Bank:Yucho   320000 JPY
  Income:Salary

2025-01-27 * "大家" "2月分家賃"
  Expenses:Rent        85000 JPY
  Assets:Bank:Yucho

2025-01-28 * "スーパー" "食料品"
  Expenses:Food         4200 JPY
  Assets:Bank:Yucho
`;

const household = {
  "main.beancount": JOURNAL,
  "accounts.beancount": ACCOUNTS,
};

describe("複数ファイルに分けた家計簿を読む", () => {
  it("include 先の口座定義まで含めて、エラーなく読める", async () => {
    const { Ledger } = await loadRustledger();
    const ledger = Ledger.fromFiles(household, "main.beancount");

    expect(ledger.getErrors()).toEqual([]);
    expect(ledger.isValid()).toBe(true);
    expect(ledger.getOptions().title).toBe("家計簿");
  });

  it("金額を省いた側の記帳を補完した状態で、仕訳を取り出せる", async () => {
    const { Ledger } = await loadRustledger();
    const ledger = Ledger.fromFiles(household, "main.beancount");

    const salary = ledger
      .getDirectives()
      .find((d) => d.type === "transaction" && d.narration === "1月分給与");

    // 給与の仕訳は貸方の金額を書いていないが、借方から補完されて取れる
    expect(salary).toMatchObject({
      type: "transaction",
      date: "2025-01-25",
      payee: "勤務先",
      postings: [
        {
          account: "Assets:Bank:Yucho",
          units: { number: "320000", currency: "JPY" },
        },
        {
          account: "Income:Salary",
          units: { number: "-320000", currency: "JPY" },
        },
      ],
    });
  });

  it("口座ごとの残高を集計できる", async () => {
    const { Ledger } = await loadRustledger();
    const ledger = Ledger.fromFiles(household, "main.beancount");

    const balances = new Map(
      ledger.balances().rows.map(([account, balance]) => [account, balance]),
    );

    // 320000 - 85000 - 4200
    expect(balances.get("Assets:Bank:Yucho")).toMatchObject({
      positions: [{ units: { number: "230800", currency: "JPY" } }],
    });
    expect(balances.get("Expenses:Rent")).toMatchObject({
      positions: [{ units: { number: "85000", currency: "JPY" } }],
    });
  });
});

describe("仕訳がテキストのどこに書いてあるかを知る", () => {
  it("directive は、書いてあるファイルと行を持つ", async () => {
    const { Ledger } = await loadRustledger();
    const ledger = Ledger.fromFiles(household, "main.beancount");

    const rent = ledger
      .getDirectives()
      .find((d) => d.type === "transaction" && d.narration === "2月分家賃");

    // 取引は見出しの行から最後の明細の行まで。ここを開けば記入を直せる
    expect(rent?.location).toEqual({
      file: "main.beancount",
      line: 9,
      end_line: 11,
    });
  });

  it("include したファイルの directive は、そのファイルを指す", async () => {
    const { Ledger } = await loadRustledger();
    const ledger = Ledger.fromFiles(household, "main.beancount");

    const food = ledger
      .getDirectives()
      .find((d) => d.type === "open" && d.account === "Expenses:Food");

    expect(food?.location).toEqual({
      file: "accounts.beancount",
      line: 3,
      end_line: 3,
    });
  });

  it("キャッシュから戻した台帳も、同じ場所を返す", async () => {
    const { Ledger } = await loadRustledger();
    const ledger = Ledger.fromFiles(household, "main.beancount");
    const restored = Ledger.fromCache(ledger.serialize());

    expect(restored.getDirectives().map((d) => d.location)).toEqual(
      ledger.getDirectives().map((d) => d.location),
    );
  });
});

describe("誤りのある家計簿を読む", () => {
  it("貸借が合わない仕訳を、位置と差額つきで指摘する", async () => {
    const { Ledger } = await loadRustledger();
    const ledger = Ledger.fromFiles(
      {
        "main.beancount": `2025-01-01 open Assets:Bank:Yucho JPY
2025-01-01 open Expenses:Food JPY

2025-01-28 * "スーパー" "食料品"
  Expenses:Food         4200 JPY
  Assets:Bank:Yucho    -4000 JPY
`,
      },
      "main.beancount",
    );

    expect(ledger.isValid()).toBe(false);
    expect(ledger.getErrors()).toMatchObject([
      {
        phase: "validate",
        severity: "error",
        file: "main.beancount",
        line: 4,
        message: expect.stringContaining("200 JPY"),
      },
    ]);
  });

  it("include 先の構文エラーを、書いてある場所つきで指摘する", async () => {
    const { Ledger } = await loadRustledger();
    const ledger = Ledger.fromFiles(
      {
        ...household,
        // タグに非 ASCII を打ってしまった。編集中には当たり前に起きる
        "accounts.beancount": `${ACCOUNTS}
2025-02-14 * "コンビニ" "昼食" #日用品
  Expenses:Food    780 JPY
  Assets:Bank:Yucho
`,
      },
      "main.beancount",
    );

    // ファイル全体が読めないと言われるのではなく、直す行が分かる
    const parse = ledger
      .getErrors()
      .filter((error) => error.phase === "parse");
    expect(parse.length).toBeGreaterThan(0);
    expect(parse).toMatchObject(
      parse.map(() => ({
        code: "P0012",
        file: "accounts.beancount",
        line: 6,
      })),
    );
  });
});
