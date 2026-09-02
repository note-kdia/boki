import { beforeAll, describe, expect, it } from "vitest";

import { readAccountRoots } from "../ledger/accountRoots";
import { loadRustledger, type FileMap } from "../ledger/rustledger";
import { createLedgerWorkerCore } from "../ledger/worker/ledgerWorkerCore";
import { flatten, toAccountTree } from "./accountTree";
import { balanceQuery, readAccountAmounts } from "./balanceQuery";

/**
 * 勘定科目ツリーの数字。
 *
 * 台帳を組んで BQL に問い、返った行をツリーに畳むところまでを通しで見る。
 * 何を問うか (その日までの累計か、その期間の増減か) は呼ぶ側が決めるので、
 * ここでは畳み方 — 子の積み上げ、並び順、通貨ごとの持ち方 — を見る。
 * 計算書としての読み分けは `statement.test.ts`。
 */

const LEDGER: FileMap = {
  "main.beancount": `option "operating_currency" "JPY"

2024-12-01 open Assets:Bank:Yucho JPY
2024-12-01 open Assets:Cash JPY
2024-12-01 open Income:Salary JPY
2024-12-01 open Expenses:Food JPY
2024-12-01 open Expenses:Food:Groceries JPY
2024-12-01 open Expenses:Rent JPY
2024-12-01 open Equity:Opening JPY

2024-12-01 * "開始残高"
  Assets:Bank:Yucho  100000 JPY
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

2025-01-28 * "スーパー" "食料品"
  Expenses:Food:Groceries  4200 JPY
  Assets:Cash

2025-01-30 * "コンビニ" "昼食"
  Expenses:Food        780 JPY
  Assets:Cash
`,
};

/** 台帳を組んで、問うた範囲のツリーを作る。`from` を省くと `to` までの累計。 */
let treeOf: (
  files: FileMap,
  range: { from?: string; to: string },
) => ReturnType<typeof toAccountTree>;

beforeAll(async () => {
  const core = createLedgerWorkerCore(await loadRustledger());

  treeOf = (files, range) => {
    const built = core.handle({
      type: "build",
      files,
      entryPoint: "main.beancount",
    });
    if (built.type !== "snapshot") throw new Error("台帳を組めなかった");

    const ask = (queryString: string) => {
      const response = core.handle({ type: "query", queryString });
      if (response.type !== "queryResult") throw new Error("問い合わせできなかった");
      expect(response.result.errors).toEqual([]);
      return readAccountAmounts(response.result);
    };

    const roots = readAccountRoots(files, "main.beancount");
    return toAccountTree(ask(balanceQuery(range)), roots);
  };
});

/** その口座の行を、通貨1つの金額として読む。 */
function amountOf(
  tree: ReturnType<typeof toAccountTree>,
  account: string,
): string | undefined {
  const node = flatten(tree).find((item) => item.account === account);
  return node?.amounts[0]?.number;
}

const JANUARY = { from: "2025-01-01", to: "2025-01-31" };
/** 1月末までの累計。 */
const UNTIL_JANUARY = { to: "2025-01-31" };

describe("その月のツリーを見る", () => {
  it("期間を切って問えば、その期間に動いた分だけが載る", () => {
    const tree = treeOf(LEDGER, JANUARY);

    // 食費は1月に使った 4200 + 780 だけ。去年の 3000 は入らない
    expect(amountOf(tree, "Expenses:Food")).toBe("4980");
  });

  it("期間を切らずに問えば、それまでの残高になる", () => {
    const tree = treeOf(LEDGER, UNTIL_JANUARY);

    // 100000 + 320000 - 85000
    expect(amountOf(tree, "Assets:Bank:Yucho")).toBe("335000");
    // 去年の買い物 3000 と、1月の 4980 を払った現金
    expect(amountOf(tree, "Assets:Cash")).toBe("-7980");
  });

  it("親の口座には、子の合計が積み上がる", () => {
    const tree = treeOf(LEDGER, JANUARY);

    // 食費そのものに書いた 780 と、子の食料品 4200
    expect(amountOf(tree, "Expenses:Food")).toBe("4980");
    expect(amountOf(tree, "Expenses:Food:Groceries")).toBe("4200");
    // 家賃を足したものが費用の合計
    expect(amountOf(tree, "Expenses:Rent")).toBe("85000");
    expect(amountOf(tree, "Expenses")).toBe("89980");
  });

  it("根は beancount の順に並び、その下は口座名の順", () => {
    const tree = treeOf(LEDGER, UNTIL_JANUARY);

    expect(tree.map((node) => node.account)).toEqual([
      "Assets",
      "Equity",
      "Income",
      "Expenses",
    ]);
    expect(
      flatten(tree)
        .filter((node) => node.depth === 1)
        .map((node) => node.account),
    ).toContain("Expenses:Food");
  });

  it("その期間に動きのない口座は出ない", () => {
    // 2月には何も書いていない
    const tree = treeOf(LEDGER, { from: "2025-02-01", to: "2025-02-28" });

    expect(amountOf(tree, "Expenses:Rent")).toBeUndefined();
    // 期間を切らずに問えば、動きがなくても残高として残る
    expect(amountOf(treeOf(LEDGER, { to: "2025-02-28" }), "Assets:Bank:Yucho")).toBe(
      "335000",
    );
  });

  it("表示の順は、親のすぐ下にその子が来る", () => {
    const tree = treeOf(LEDGER, JANUARY);

    const shown = flatten(tree).map((node) => node.account);
    expect(shown.indexOf("Expenses:Food:Groceries")).toBe(
      shown.indexOf("Expenses:Food") + 1,
    );
  });
});

describe("台帳の書き方に沿う", () => {
  it("pad の穴埋めも数える (台帳の残高と同じになる)", () => {
    const padded: FileMap = {
      "main.beancount": `option "operating_currency" "JPY"

2024-12-01 open Assets:Bank:Yucho JPY
2024-12-01 open Equity:Opening JPY

2025-01-10 pad Assets:Bank:Yucho Equity:Opening
2025-01-11 balance Assets:Bank:Yucho  120000 JPY
`,
    };

    // 穴埋めの取引は台帳のテキストにも directive にも現れないが、残高には効く
    expect(amountOf(treeOf(padded, UNTIL_JANUARY), "Assets:Bank:Yucho")).toBe(
      "120000",
    );
  });

  it("根の名前を変えた台帳でも、同じように畳める", () => {
    const renamed: FileMap = {
      "main.beancount": `option "operating_currency" "JPY"
option "name_assets" "資産"
option "name_income" "収入"
option "name_expenses" "費用"

2024-12-01 open 資産:銀行 JPY
2024-12-01 open 収入:給与 JPY
2024-12-01 open 費用:食費 JPY

2024-12-20 * "去年の買い物"
  費用:食費   3000 JPY
  資産:銀行

2025-01-25 * "給与"
  資産:銀行  320000 JPY
  収入:給与
`,
    };

    // 1月に動いたのは給与だけ
    const january = treeOf(renamed, JANUARY);
    expect(january.map((node) => node.account)).toEqual(["資産", "収入"]);
    expect(amountOf(january, "資産:銀行")).toBe("320000");
    expect(amountOf(january, "費用:食費")).toBeUndefined();

    // 累計なら去年の買い物も効く
    const untilJanuary = treeOf(renamed, UNTIL_JANUARY);
    expect(amountOf(untilJanuary, "資産:銀行")).toBe("317000");
    expect(amountOf(untilJanuary, "費用:食費")).toBe("3000");
  });

  it("多通貨の口座は、通貨ごとに並ぶ", () => {
    const multi: FileMap = {
      "main.beancount": `2024-12-01 open Assets:Cash
2024-12-01 open Equity:Opening

2025-01-05 * "円とドルを持つ"
  Assets:Cash   10000 JPY
  Assets:Cash     100 USD
  Equity:Opening -10000 JPY
  Equity:Opening   -100 USD
`,
    };

    const cash = flatten(treeOf(multi, JANUARY)).find(
      (node) => node.account === "Assets:Cash",
    );
    expect(cash?.amounts).toEqual([
      { number: "10000", currency: "JPY" },
      { number: "100", currency: "USD" },
    ]);
  });
});
