import { beforeAll, describe, expect, it } from "vitest";

import { loadRustledger, type DirectiveJson } from "../ledger/rustledger";
import { createLedgerWorkerCore } from "../ledger/worker/ledgerWorkerCore";
import type { FileMap } from "../ledger/rustledger";
import {
  collectAccounts,
  filterEntries,
  toJournalEntries,
  type JournalEntry,
} from "./journalEntries";

/**
 * 仕訳帳を「どう並べ、どう絞るか」の仕様。
 *
 * 台帳は実際に rustledger に通したものを使う。手で組んだ directive では
 * 並び順やフィールドの有無が本物とずれ、仕様として読めなくなるため。
 */

const LEDGER: FileMap = {
  "main.beancount": `option "operating_currency" "JPY"

2025-01-01 open Assets:Bank:Yucho   JPY
2025-01-01 open Income:Salary       JPY
2025-01-01 open Expenses:Food       JPY
2025-01-01 open Expenses:Rent       JPY

2025-01-25 * "勤務先" "1月分給与"
  Assets:Bank:Yucho   320000 JPY
  Income:Salary

2025-01-27 * "大家" "2月分家賃"
  Expenses:Rent        85000 JPY
  Assets:Bank:Yucho

2025-01-28 * "スーパー" "食料品" #groceries
  Expenses:Food         4200 JPY
  Assets:Bank:Yucho

2025-02-03 ! "コンビニ" "昼食"
  Expenses:Food          780 JPY
  Assets:Bank:Yucho

2025-02-10 balance Assets:Bank:Yucho   230020 JPY
`,
};

let directives: DirectiveJson[];
let entries: JournalEntry[];

beforeAll(async () => {
  const core = createLedgerWorkerCore(await loadRustledger());
  const response = core.handle({
    type: "build",
    files: LEDGER,
    entryPoint: "main.beancount",
  });
  if (response.type !== "snapshot") throw new Error("台帳を組めなかった");
  directives = response.snapshot.directives;
  entries = toJournalEntries(directives);
});

describe("仕訳帳に並べる", () => {
  it("取引も、口座を開いた記録も残高の確認も、新しい順に混ざって並ぶ", () => {
    expect(
      entries.map((entry) => [entry.date, entry.kind ?? entry.flag]),
    ).toEqual([
      ["2025-02-10", "balance"],
      ["2025-02-03", "!"],
      ["2025-01-28", "*"],
      ["2025-01-27", "*"],
      ["2025-01-25", "*"],
      // 同じ日付のものは台帳に書いた順の逆
      ["2025-01-01", "open"],
      ["2025-01-01", "open"],
      ["2025-01-01", "open"],
      ["2025-01-01", "open"],
    ]);
  });

  it("取引は相手先と摘要が見出しになり、posting を展開して見せられる", () => {
    const salary = entries.find((entry) => entry.date === "2025-01-25")!;

    expect(salary.title).toBe("勤務先 — 1月分給与");
    expect(
      salary.postings.map((posting) => [posting.account, posting.units?.number]),
    ).toEqual([
      ["Assets:Bank:Yucho", "320000"],
      // 金額を省いた posting も、確定した額つきで見える
      ["Income:Salary", "-320000"],
    ]);
  });

  it("取引でない行は、種別に応じて読める見出しになる", () => {
    const balance = entries[0];
    const open = entries.at(-1)!;

    // 金額は posting と同じ列に並べたいので、見出しではなく units に載る
    expect(balance.title).toBe("Assets:Bank:Yucho");
    expect(balance.units).toEqual({ number: "230020", currency: "JPY" });
    expect(balance.postings).toEqual([]);
    expect(open.title).toBe("Assets:Bank:Yucho (JPY)");
  });

  it("台帳に出てくる口座を、絞り込みの候補として集められる", () => {
    expect(collectAccounts(entries)).toEqual([
      "Assets:Bank:Yucho",
      "Expenses:Food",
      "Expenses:Rent",
      "Income:Salary",
    ]);
  });
});

describe("仕訳帳を絞り込む", () => {
  const titles = (found: JournalEntry[]) => found.map((entry) => entry.title);

  it("条件を指定しなければ、すべての行が残る", () => {
    expect(filterEntries(entries, {})).toHaveLength(entries.length);
  });

  it("口座で絞ると、その口座に触れた行だけが残る", () => {
    expect(titles(filterEntries(entries, { account: "Expenses:Food" }))).toEqual([
      "コンビニ — 昼食",
      "スーパー — 食料品",
      "Expenses:Food (JPY)",
    ]);
  });

  it("親の口座で絞ると、その下の口座もまとめて残る", () => {
    expect(titles(filterEntries(entries, { account: "Expenses" }))).toEqual([
      "コンビニ — 昼食",
      "スーパー — 食料品",
      "大家 — 2月分家賃",
      "Expenses:Rent (JPY)",
      "Expenses:Food (JPY)",
    ]);
  });

  it("口座名が前方一致するだけの別口座は残らない", () => {
    expect(filterEntries(entries, { account: "Income:Sal" })).toEqual([]);
  });

  it("期間で絞ると、その両端を含む範囲だけが残る", () => {
    const january = filterEntries(entries, {
      from: "2025-01-25",
      to: "2025-01-28",
    });

    expect(titles(january)).toEqual([
      "スーパー — 食料品",
      "大家 — 2月分家賃",
      "勤務先 — 1月分給与",
    ]);
  });

  it("全文検索は、相手先・摘要・口座名・タグのどれに当たっても残す", () => {
    expect(titles(filterEntries(entries, { text: "スーパー" }))).toEqual([
      "スーパー — 食料品",
    ]);
    expect(titles(filterEntries(entries, { text: "#groceries" }))).toEqual([
      "スーパー — 食料品",
    ]);
    expect(titles(filterEntries(entries, { text: "yucho" }))).toHaveLength(6);
  });

  it("空白で区切った語は、すべて含む行だけを残す", () => {
    expect(titles(filterEntries(entries, { text: "食料品 スーパー" }))).toEqual([
      "スーパー — 食料品",
    ]);
    expect(filterEntries(entries, { text: "食料品 大家" })).toEqual([]);
  });

  it("口座と期間と全文を重ねると、すべてを満たす行だけが残る", () => {
    const found = filterEntries(entries, {
      account: "Expenses",
      from: "2025-02-01",
      text: "昼食",
    });

    expect(titles(found)).toEqual(["コンビニ — 昼食"]);
  });
});
