import { beforeAll, describe, expect, it } from "vitest";

import { loadRustledger, type FileMap } from "../ledger/rustledger";
import { createLedgerWorkerCore } from "../ledger/worker/ledgerWorkerCore";
import { readExpectations, type ExpectationsView } from "./expectations";

/**
 * 台帳に書かれた計画を、期待として読むところ。
 *
 * 台帳のテキストから組み立てて読ませる。書き方が違っても同じ期待になること
 * (内訳を一件で書く / 親を先に書いて付け替える) と、実績が混ざらないことが
 * 中心。
 */

const ACCOUNTS = `2026-09-01 open Assets:Bank:Yucho JPY
2026-09-01 open Equity:Budget JPY
2026-09-01 open Expenses:Rent JPY
2026-09-01 open Expenses:Food JPY
2026-09-01 open Expenses:Trip JPY
2026-09-01 open Expenses:Trip:Transport JPY
`;

let expectationsOf: (source: string) => ExpectationsView;

beforeAll(async () => {
  const core = createLedgerWorkerCore(await loadRustledger());

  expectationsOf = (source) => {
    const files: FileMap = { "main.beancount": ACCOUNTS + source };
    const built = core.handle({
      type: "build",
      files,
      entryPoint: "main.beancount",
    });
    if (built.type !== "snapshot") throw new Error("台帳を組めなかった");
    expect(built.snapshot.errors).toEqual([]);

    return readExpectations(built.snapshot.directives);
  };
});

/** その勘定科目の期待。通貨は 1 つだけの台帳なので、金額も 1 つに畳む。 */
function frame(view: ExpectationsView, account: string) {
  const found = view.expectations.filter((each) => each.account === account);
  return found.map(({ from, to, amounts }) => ({
    from,
    to,
    amount: amounts[0]?.number,
  }));
}

describe("期待への射影", () => {
  it("until: を書いた見込みは、その期間の予算枠になる", () => {
    const view = expectationsOf(`
2026-09-12 # "箱根の旅行"
  until: 2026-09-14
  Expenses:Trip        50000 JPY
  Assets:Bank:Yucho
`);

    expect(frame(view, "Expenses:Trip")).toEqual([
      { from: "2026-09-12", to: "2026-09-14", amount: "50000" },
    ]);
  });

  it("until: の無い見込みは、その日一日の期待になる", () => {
    const view = expectationsOf(`
2026-10-01 # "家賃"
  Expenses:Rent      85000 JPY
  Assets:Bank:Yucho
`);

    expect(frame(view, "Expenses:Rent")).toEqual([
      { from: "2026-10-01", to: "2026-10-01", amount: "85000" },
    ]);
  });

  it("実績は期待にならない", () => {
    const view = expectationsOf(`
2026-09-12 * "駅" "特急券"
  Expenses:Trip:Transport   6000 JPY
  Assets:Bank:Yucho
`);

    expect(view.expectations).toEqual([]);
  });

  it("内訳を一件で書いても、後から付け替えても、同じ期待になる", () => {
    const together = expectationsOf(`
2026-09-12 # "箱根の旅行"
  until: 2026-09-14
  Expenses:Trip:Transport   20000 JPY
  Expenses:Trip             30000 JPY
  Assets:Bank:Yucho
`);
    const moved = expectationsOf(`
2026-09-12 # "箱根の旅行"
  until: 2026-09-14
  Expenses:Trip        50000 JPY
  Assets:Bank:Yucho

2026-09-12 # "箱根 交通費"
  until: 2026-09-14
  Expenses:Trip:Transport   20000 JPY
  Expenses:Trip            -20000 JPY
`);

    // 親には残りの 30,000 が乗り、子は 20,000。部分木を足せば 50,000
    expect(frame(together, "Expenses:Trip")).toEqual([
      { from: "2026-09-12", to: "2026-09-14", amount: "30000" },
    ]);
    expect(frame(moved, "Expenses:Trip")).toEqual(
      frame(together, "Expenses:Trip"),
    );
    expect(frame(moved, "Expenses:Trip:Transport")).toEqual(
      frame(together, "Expenses:Trip:Transport"),
    );
  });

  it("金の出どころは、負の期待として返る", () => {
    const view = expectationsOf(`
2026-09-12 # "箱根の旅行"
  until: 2026-09-14
  Expenses:Trip        50000 JPY
  Assets:Bank:Yucho

2026-09-01 # "食費の枠"
  until: 2026-09-30
  Expenses:Food     50000 JPY
  Equity:Budget
`);

    // 符号はそのまま返し、予算枠として並べるかどうかは読む側が決める
    expect(frame(view, "Assets:Bank:Yucho")).toEqual([
      { from: "2026-09-12", to: "2026-09-14", amount: "-50000" },
    ]);
    expect(frame(view, "Equity:Budget")).toEqual([
      { from: "2026-09-01", to: "2026-09-30", amount: "-50000" },
    ]);
    expect(frame(view, "Expenses:Food")).toEqual([
      { from: "2026-09-01", to: "2026-09-30", amount: "50000" },
    ]);
  });

  it("付け替えだけを書いて親の予算枠が無ければ、親は負のまま残る", () => {
    const view = expectationsOf(`
2026-09-12 # "箱根 交通費"
  until: 2026-09-14
  Expenses:Trip:Transport   20000 JPY
  Expenses:Trip            -20000 JPY
`);

    expect(frame(view, "Expenses:Trip")).toEqual([
      { from: "2026-09-12", to: "2026-09-14", amount: "-20000" },
    ]);
    expect(frame(view, "Expenses:Trip:Transport")).toEqual([
      { from: "2026-09-12", to: "2026-09-14", amount: "20000" },
    ]);
  });

  it("相殺しきった勘定科目は、期待として残らない", () => {
    const view = expectationsOf(`
2026-09-12 # "箱根の旅行"
  until: 2026-09-14
  Expenses:Trip        50000 JPY
  Assets:Bank:Yucho

2026-09-12 # "やめた"
  until: 2026-09-14
  Expenses:Trip       -50000 JPY
  Assets:Bank:Yucho
`);

    expect(frame(view, "Expenses:Trip")).toEqual([]);
  });

  it("期間の違う予算枠は、足し合わさらずに別々の期待になる", () => {
    const view = expectationsOf(`
2026-09-01 # "9月の食費"
  until: 2026-09-30
  Expenses:Food     50000 JPY
  Equity:Budget

2026-10-01 # "10月の食費"
  until: 2026-10-31
  Expenses:Food     45000 JPY
  Equity:Budget
`);

    expect(frame(view, "Expenses:Food")).toEqual([
      { from: "2026-09-01", to: "2026-09-30", amount: "50000" },
      { from: "2026-10-01", to: "2026-10-31", amount: "45000" },
    ]);
  });

  it("読めない until: は誤りにせず、その日一日の期待にして記録に残す", () => {
    const view = expectationsOf(`
2026-09-12 # "箱根の旅行"
  until: "9/14"
  Expenses:Trip        50000 JPY
  Assets:Bank:Yucho
`);

    expect(frame(view, "Expenses:Trip")).toEqual([
      { from: "2026-09-12", to: "2026-09-12", amount: "50000" },
    ]);
    expect(view.ignored).toEqual([
      {
        value: "9/14",
        reason: "not_a_date",
        location: { file: "main.beancount", line: 8, end_line: 11 },
      },
    ]);
  });

  it("始まりより前の until: も、その日一日の期待にして記録に残す", () => {
    const view = expectationsOf(`
2026-09-12 # "箱根の旅行"
  until: 2026-09-10
  Expenses:Trip        50000 JPY
  Assets:Bank:Yucho
`);

    expect(frame(view, "Expenses:Trip")).toEqual([
      { from: "2026-09-12", to: "2026-09-12", amount: "50000" },
    ]);
    expect(view.ignored.map((each) => each.reason)).toEqual(["before_start"]);
  });
});
