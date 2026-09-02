import { beforeAll, describe, expect, it } from "vitest";

import { loadRustledger, type DirectiveJson, type FileMap } from "../ledger/rustledger";
import { createLedgerWorkerCore } from "../ledger/worker/ledgerWorkerCore";
import { formatEntry } from "./format";
import type { EntryDraft } from "./draft";

/**
 * 記入を beancount のテキストに直す仕様。
 *
 * 見た目の取り決めと、書いたものを台帳が同じ意味で読み返せることの両方を見る。
 * 正はテキストなので、ここで書いたものがそのまま人の読むファイルに残る。
 */

/** 書いたテキストを台帳として読み直す。書いた意味が保たれているかを見るため。 */
let read: (source: string) => { directives: DirectiveJson[]; errors: string[] };

beforeAll(async () => {
  const core = createLedgerWorkerCore(await loadRustledger());
  read = (source) => {
    const files: FileMap = {
      "main.beancount": [
        "2024-01-01 open Assets:Bank:Yucho",
        "2024-01-01 open Expenses:Food",
        "2024-01-01 open Income:Salary",
        "",
        source,
      ].join("\n"),
    };
    const response = core.handle({
      type: "build",
      files,
      entryPoint: "main.beancount",
    });
    if (response.type !== "snapshot") throw new Error("台帳を組めなかった");
    return {
      directives: response.snapshot.directives,
      errors: response.snapshot.errors.map((error) => error.message),
    };
  };
});

const shopping: EntryDraft = {
  type: "transaction",
  date: "2025-01-28",
  flag: "*",
  payee: "スーパー",
  narration: "食料品",
  tags: [],
  links: [],
  postings: [
    { account: "Expenses:Food", amount: "4200", currency: "JPY" },
    { account: "Assets:Bank:Yucho", amount: "", currency: "" },
  ],
};

describe("記入をテキストに直す", () => {
  it("買い物一件が、手で書いたのと同じ形になる", () => {
    expect(formatEntry(shopping)).toBe(
      [
        '2025-01-28 * "スーパー" "食料品"',
        "  Expenses:Food      4200 JPY",
        "  Assets:Bank:Yucho",
        "",
      ].join("\n"),
    );
  });

  it("金額は縦に揃う", () => {
    const text = formatEntry({
      ...shopping,
      postings: [
        { account: "Expenses:Food", amount: "4200", currency: "JPY" },
        { account: "Assets:Bank:Yucho", amount: "-4200", currency: "JPY" },
      ],
    });

    const columns = text
      .split("\n")
      .filter((line) => line.includes("JPY"))
      .map((line) => line.indexOf("JPY"));
    expect(columns[0]).toBe(columns[1]);
  });

  it("打ち込んだ桁区切りは落として書く", () => {
    const text = formatEntry({
      ...shopping,
      postings: [
        { account: "Expenses:Food", amount: "4,200", currency: "JPY" },
        { account: "Assets:Bank:Yucho", amount: "", currency: "" },
      ],
    });

    expect(text).toContain("4200 JPY");
    expect(text).not.toContain("4,200");
  });

  it("タグとリンクは一行目の末尾に並ぶ", () => {
    const text = formatEntry({
      ...shopping,
      tags: ["groceries"],
      links: ["receipt-01"],
    });

    expect(text.split("\n")[0]).toBe(
      '2025-01-28 * "スーパー" "食料品" #groceries ^receipt-01',
    );
  });

  it("摘要だけの記入では、文字列は一つだけ書く", () => {
    const text = formatEntry({ ...shopping, payee: "", narration: "食料品" });

    expect(text.split("\n")[0]).toBe('2025-01-28 * "食料品"');
  });

  it("支払先だけの記入では、摘要の位置を空文字で保つ", () => {
    const text = formatEntry({ ...shopping, payee: "スーパー", narration: "" });

    expect(text.split("\n")[0]).toBe('2025-01-28 * "スーパー" ""');
  });

  it("どちらも無ければ、日付と記号だけの行になる", () => {
    const text = formatEntry({ ...shopping, payee: "", narration: "" });

    expect(text.split("\n")[0]).toBe("2025-01-28 *");
  });

  it("記号は書いたものが出る (未確定の記入は !)", () => {
    const text = formatEntry({ ...shopping, flag: "!" });

    expect(text.split("\n")[0]).toContain('2025-01-28 ! "スーパー"');
  });
});

describe("書いたテキストを台帳が読み返せる", () => {
  it("支払先・摘要・金額が、書いたとおりに読み返せる", () => {
    const { directives, errors } = read(formatEntry(shopping));
    const entry = directives.at(-1);

    expect(errors).toEqual([]);
    expect(entry).toMatchObject({
      type: "transaction",
      date: "2025-01-28",
      flag: "*",
      payee: "スーパー",
      narration: "食料品",
    });
  });

  it("省いた金額は、beancount が帳尻を合わせて埋める", () => {
    const { directives, errors } = read(formatEntry(shopping));
    const entry = directives.at(-1);

    expect(errors).toEqual([]);
    if (entry?.type !== "transaction") throw new Error("取引が読めていない");
    expect(entry.postings.map((posting) => posting.units)).toEqual([
      { number: "4200", currency: "JPY" },
      { number: "-4200", currency: "JPY" },
    ]);
  });

  it("タグとリンクも読み返せる", () => {
    const { directives, errors } = read(
      formatEntry({ ...shopping, tags: ["groceries"], links: ["receipt-01"] }),
    );
    const entry = directives.at(-1);

    expect(errors).toEqual([]);
    expect(entry).toMatchObject({
      tags: ["groceries"],
      links: ["receipt-01"],
    });
  });

  it("収入のように符号が逆の記入も、同じ形で書ける", () => {
    const { directives, errors } = read(
      formatEntry({
        ...shopping,
        date: "2025-01-25",
        payee: "勤務先",
        narration: "1月分給与",
        postings: [
          { account: "Assets:Bank:Yucho", amount: "320000", currency: "JPY" },
          { account: "Income:Salary", amount: "", currency: "" },
        ],
      }),
    );
    const entry = directives.at(-1);

    expect(errors).toEqual([]);
    if (entry?.type !== "transaction") throw new Error("取引が読めていない");
    expect(entry.postings[1].units).toEqual({
      number: "-320000",
      currency: "JPY",
    });
  });
});
