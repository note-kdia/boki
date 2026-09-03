import { describe, expect, it } from "vitest";

import { insertEntry } from "./insert";

/**
 * 書いた directive をファイルのどこに置くかの仕様。
 *
 * 台帳としての正しさは順序に依らないので、ここで決めているのは人がテキストを
 * 読むときの読みやすさ。日付順に並んでいること、既にある行を壊さないこと、
 * 空行の入り方が手で書いたときと変わらないこと。
 *
 * ファイル全体が日付順とはかぎらない。open を冒頭にまとめる、古い分を後から
 * 末尾に足す、といった書き方があるので、日付が昇順に続いている区間を単位に
 * 置き場所を決める。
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

describe("日付順に並んでいない部分があるファイル", () => {
  /** 勘定科目の open を冒頭にまとめ、その下に取引を日付順に書いてある。 */
  const withHeader = [
    "2030-01-01 open Assets:Bank:Yucho JPY",
    "2030-01-02 open Expenses:Food JPY",
    "",
    '2025-01-05 * "スーパー" "食料品"',
    "  Expenses:Food   200 JPY",
    "  Assets:Bank:Yucho",
    "",
    '2025-01-28 * "スーパー" "食料品"',
    "  Expenses:Food   300 JPY",
    "  Assets:Bank:Yucho",
    "",
  ].join("\n");

  it("冒頭の open より後の日付でも、取引の並びのほうに入る", () => {
    const lines = insertEntry(withHeader, entry, "2025-01-27").split("\n");
    const dates = lines.flatMap((line) => line.match(/^\d{4}-\d{2}-\d{2}/) ?? []);

    expect(dates).toEqual([
      "2030-01-01",
      "2030-01-02",
      "2025-01-05",
      "2025-01-27",
      "2025-01-28",
    ]);
  });

  it("取引のどれよりも古い日付は、open の下、取引の先頭に入る", () => {
    const lines = insertEntry(withHeader, entry.replace("01-27", "01-01"), "2025-01-01").split("\n");
    const dates = lines.flatMap((line) => line.match(/^\d{4}-\d{2}-\d{2}/) ?? []);

    expect(dates).toEqual([
      "2030-01-01",
      "2030-01-02",
      "2025-01-01",
      "2025-01-05",
      "2025-01-28",
    ]);
  });

  /** 2024 年分を書いた後に、2023 年の積み残しを末尾へ足してある。 */
  const twoSections = [
    ";; 2024",
    '2024-01-05 * "スーパー" "食料品"',
    "  Expenses:Food   100 JPY",
    "  Assets:Bank:Yucho",
    "",
    '2024-12-01 * "スーパー" "食料品"',
    "  Expenses:Food   200 JPY",
    "  Assets:Bank:Yucho",
    "",
    ";; 2023 の積み残し",
    '2023-05-01 * "スーパー" "食料品"',
    "  Expenses:Food   300 JPY",
    "  Assets:Bank:Yucho",
    "",
    '2023-07-01 * "スーパー" "食料品"',
    "  Expenses:Food   400 JPY",
    "  Assets:Bank:Yucho",
    "",
  ].join("\n");

  it("後ろの区間に収まらない日付は、前の区間の日付順の位置に入る", () => {
    const lines = insertEntry(twoSections, entry.replace("2025-01-27", "2024-06-01"), "2024-06-01").split("\n");
    const dates = lines.flatMap((line) => line.match(/^\d{4}-\d{2}-\d{2}/) ?? []);

    expect(dates).toEqual([
      "2024-01-05",
      "2024-06-01",
      "2024-12-01",
      "2023-05-01",
      "2023-07-01",
    ]);
    // 区間の切れ目にある見出しは、後ろの区間に付いたままにする
    expect(lines.indexOf(";; 2023 の積み残し")).toBeLessThan(
      lines.findIndex((line) => line.startsWith("2023-05-01")),
    );
  });

  it("後ろの区間に収まる日付は、そちらの日付順の位置に入る", () => {
    const lines = insertEntry(twoSections, entry.replace("2025-01-27", "2023-06-01"), "2023-06-01").split("\n");
    const dates = lines.flatMap((line) => line.match(/^\d{4}-\d{2}-\d{2}/) ?? []);

    expect(dates).toEqual([
      "2024-01-05",
      "2024-12-01",
      "2023-05-01",
      "2023-06-01",
      "2023-07-01",
    ]);
  });

  it("どの区間にも収まらない日付は、いちばん末尾に近い区間の切れ目に入る", () => {
    // 2023-08-01 は 2024 の区間より古く、2023 の区間より新しい。どちらの中にも
    // 日付順の位置が無いので、後ろの区間の直後 (ここでは末尾) に置く。
    const text = insertEntry(twoSections, entry.replace("2025-01-27", "2023-08-01"), "2023-08-01");

    expect(text.trimEnd().endsWith("  Assets:Bank:Yucho")).toBe(true);
    expect(text.indexOf("2月分家賃")).toBeGreaterThan(text.indexOf("2023-07-01"));
  });

  it("どの区間よりも新しい日付は、末尾に足す", () => {
    const text = insertEntry(twoSections, entry.replace("2025-01-27", "2025-03-01"), "2025-03-01");

    expect(text.trimEnd().endsWith("  Assets:Bank:Yucho")).toBe(true);
    expect(text.indexOf("2月分家賃")).toBeGreaterThan(text.indexOf("2023-07-01"));
  });
});

describe("置き場所を決めかねるとき", () => {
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
