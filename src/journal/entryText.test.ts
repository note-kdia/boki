import { describe, expect, it } from "vitest";

import { readBlock, removeBlock, replaceBlock } from "./entryText";

/**
 * 仕訳帳の行から台帳の該当箇所を開くときに、テキストのどこを取るか。
 * 行の範囲は rustledger が directive ごとに返すもの。
 */

const LEDGER = `option "operating_currency" "JPY"

2025-01-25 * "勤務先" "1月分給与"
  Assets:Bank:Yucho   320000 JPY
  Income:Salary

2025-01-28 * "スーパー" "食料品"
  Expenses:Food         4200 JPY
  Assets:Bank:Yucho
`;

describe("記入の書いてある場所を取り出す", () => {
  it("取引は、見出しの行から最後の明細の行まで", () => {
    expect(
      readBlock(LEDGER, { file: "main.beancount", line: 3, end_line: 5 }),
    ).toBe(`2025-01-25 * "勤務先" "1月分給与"
  Assets:Bank:Yucho   320000 JPY
  Income:Salary`);
  });

  it("一行の directive は、その一行だけ", () => {
    expect(
      readBlock(`2024-12-01 open Assets:Cash JPY\n`, {
        file: "main.beancount",
        line: 1,
        end_line: 1,
      }),
    ).toBe("2024-12-01 open Assets:Cash JPY");
  });

  it("台帳が短くなっていても、取れるところまでを返す", () => {
    // 開いたあとにファイルが縮んだ場合。例外にはせず、末尾で止める
    expect(
      readBlock(`2024-12-01 open Assets:Cash JPY\n`, {
        file: "main.beancount",
        line: 1,
        end_line: 9,
      }),
    ).toBe("2024-12-01 open Assets:Cash JPY");
  });
});

describe("書き換えた記入をテキストに戻す", () => {
  it("その記入の行だけが入れ替わり、前後は動かない", () => {
    const written = replaceBlock(
      LEDGER,
      { file: "main.beancount", line: 7, end_line: 9 },
      `2025-01-28 * "スーパー" "食料品"
  Expenses:Food         4500 JPY
  Assets:Bank:Yucho`,
    );

    expect(written).toBe(`option "operating_currency" "JPY"

2025-01-25 * "勤務先" "1月分給与"
  Assets:Bank:Yucho   320000 JPY
  Income:Salary

2025-01-28 * "スーパー" "食料品"
  Expenses:Food         4500 JPY
  Assets:Bank:Yucho
`);
  });

  it("行が増える書き換えでも、後ろの仕訳はそのまま続く", () => {
    const written = replaceBlock(
      LEDGER,
      { file: "main.beancount", line: 3, end_line: 5 },
      `2025-01-25 * "勤務先" "1月分給与"
  Assets:Bank:Yucho   320000 JPY
  Income:Salary
  ; 手取り`,
    );

    expect(written).toContain(`  Income:Salary
  ; 手取り

2025-01-28 * "スーパー" "食料品"`);
  });
});

describe("記入を台帳から消す", () => {
  it("その行が消え、前後の仕訳を隔てる空行は一つ残る", () => {
    expect(
      removeBlock(LEDGER, { file: "main.beancount", line: 3, end_line: 5 }),
    ).toBe(`option "operating_currency" "JPY"

2025-01-28 * "スーパー" "食料品"
  Expenses:Food         4200 JPY
  Assets:Bank:Yucho
`);
  });

  it("末尾の記入を消しても、ファイルは改行で終わる", () => {
    expect(
      removeBlock(LEDGER, { file: "main.beancount", line: 7, end_line: 9 }),
    ).toBe(`option "operating_currency" "JPY"

2025-01-25 * "勤務先" "1月分給与"
  Assets:Bank:Yucho   320000 JPY
  Income:Salary
`);
  });

  it("先頭の記入を消すと、ファイルは空行から始まらない", () => {
    const ledger = `2025-01-25 * "勤務先" "1月分給与"
  Assets:Bank:Yucho   320000 JPY
  Income:Salary

2025-01-28 open Expenses:Food JPY
`;

    expect(
      removeBlock(ledger, { file: "main.beancount", line: 1, end_line: 3 }),
    ).toBe(`2025-01-28 open Expenses:Food JPY
`);
  });
});
