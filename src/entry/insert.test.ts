import { describe, expect, it } from "vitest";

import { insertEntry } from "./insert";

/**
 * 書いた directive をファイルのどこに置くかの仕様。
 *
 * 台帳としての正しさは順序に依らないので、ここで決めているのは人がテキストを
 * 読むときの読みやすさ。日付順に並んでいること、既にある行を壊さないこと、
 * 空行の入り方が手で書いたときと変わらないこと。
 */

const ledger = [
  'option "title" "家計簿"',
  "",
  'include "accounts.beancount"',
  "",
  '2025-01-25 * "勤務先" "1月分給与"',
  "  Assets:Bank:Yucho   320000 JPY",
  "  Income:Salary",
  "",
  '2025-01-28 * "スーパー" "食料品"',
  "  Expenses:Food         4200 JPY",
  "  Assets:Bank:Yucho",
  "",
].join("\n");

const entry = ['2025-01-27 * "大家" "2月分家賃"', "  Expenses:Rent   85000 JPY", "  Assets:Bank:Yucho", ""].join("\n");

describe("日付の順に置く", () => {
  it("間の日付は、後の日付の直前に入る", () => {
    const lines = insertEntry(ledger, entry, "2025-01-27").split("\n");
    const dates = lines.flatMap((line) => line.match(/^\d{4}-\d{2}-\d{2}/) ?? []);

    expect(dates).toEqual(["2025-01-25", "2025-01-27", "2025-01-28"]);
  });

  it("いちばん新しい記入は末尾に足される", () => {
    const text = insertEntry(ledger, entry.replace("01-27", "02-10"), "2025-02-10");

    expect(text.trimEnd().endsWith("  Assets:Bank:Yucho")).toBe(true);
    expect(text).toContain('2025-01-28 * "スーパー" "食料品"\n');
  });

  it("いちばん古い記入でも、option や include の下に入る", () => {
    const text = insertEntry(ledger, entry.replace("01-27", "01-01"), "2025-01-01");
    const lines = text.split("\n");

    expect(lines.indexOf('include "accounts.beancount"')).toBeLessThan(
      lines.findIndex((line) => line.startsWith("2025-01-01")),
    );
  });

  it("同じ日付が既にあれば、その最後の次に入る", () => {
    const text = insertEntry(ledger, entry.replace("01-27", "01-25"), "2025-01-25");
    const lines = text.split("\n");

    // 既にある 1/25 の posting を跨いだ後ろに入る
    expect(lines.indexOf("  Income:Salary")).toBeLessThan(
      lines.findIndex((line) => line.includes("2月分家賃")),
    );
  });
});

describe("既にある行を壊さない", () => {
  it("取引の posting の間には割り込まない", () => {
    const text = insertEntry(ledger, entry, "2025-01-27");

    expect(text).toContain(
      ['2025-01-25 * "勤務先" "1月分給与"', "  Assets:Bank:Yucho   320000 JPY", "  Income:Salary"].join("\n"),
    );
  });

  it("次の取引に付いたコメントは、その取引と離れない", () => {
    const commented = [
      '2025-01-25 * "勤務先" "1月分給与"',
      "  Assets:Bank:Yucho   320000 JPY",
      "  Income:Salary",
      "",
      "; ここから 2 月分",
      '2025-01-28 * "スーパー" "食料品"',
      "  Expenses:Food         4200 JPY",
      "  Assets:Bank:Yucho",
      "",
    ].join("\n");

    const lines = insertEntry(commented, entry, "2025-01-27").split("\n");

    expect(lines.findIndex((line) => line.includes("2月分家賃"))).toBeLessThan(
      lines.indexOf("; ここから 2 月分"),
    );
  });

  it("空行は一つだけ空き、続けて記入しても増えない", () => {
    const once = insertEntry(ledger, entry, "2025-01-27");
    const twice = insertEntry(once, entry.replace("01-27", "01-26"), "2025-01-26");

    expect(twice).not.toContain("\n\n\n");
    expect(twice.endsWith("\n")).toBe(true);
  });

  it("末尾に改行の無いファイルでも、改行で終わる", () => {
    const text = insertEntry(ledger.trimEnd(), entry.replace("01-27", "02-10"), "2025-02-10");

    expect(text.endsWith("\n")).toBe(true);
    expect(text).not.toContain("\n\n\n");
  });

  it("空のファイルには、そのまま一件だけ書かれる", () => {
    expect(insertEntry("", entry, "2025-01-27")).toBe(entry);
  });
});

describe("置き場所を決めかねるとき", () => {
  it("日付が既に前後しているファイルには、末尾に足す", () => {
    const jumbled = [
      '2025-03-01 * "後の日付" "先に書いてある"',
      "  Expenses:Food   100 JPY",
      "  Assets:Bank:Yucho",
      "",
      '2025-01-05 * "前の日付" "後に書いてある"',
      "  Expenses:Food   200 JPY",
      "  Assets:Bank:Yucho",
      "",
    ].join("\n");

    const text = insertEntry(jumbled, entry, "2025-01-27");

    expect(text.trimEnd().endsWith("  Assets:Bank:Yucho")).toBe(true);
    expect(text.indexOf("2月分家賃")).toBeGreaterThan(text.indexOf("後に書いてある"));
  });

  it("引用符が閉じていないファイルには、末尾に足す", () => {
    const broken = [
      '2025-01-25 * "勤務先 "1月分給与"',
      "  Assets:Bank:Yucho   320000 JPY",
      "  Income:Salary",
      "",
      '2025-01-28 * "スーパー" "食料品"',
      "  Expenses:Food         4200 JPY",
      "  Assets:Bank:Yucho",
      "",
    ].join("\n");

    const text = insertEntry(broken, entry, "2025-01-27");

    expect(text.trimEnd().endsWith("  Assets:Bank:Yucho")).toBe(true);
    expect(text.indexOf("2月分家賃")).toBeGreaterThan(text.indexOf("食料品"));
  });
});
