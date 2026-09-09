import { describe, expect, it } from "vitest";

import { accountBranches, rootBranches, under } from "./accountGroups";

/**
 * 勘定科目を選ぶときの分け方。
 *
 * 根の名前は台帳が決めるので、決め打ちにしない (`option "name_assets" "資産"`)。
 */

const ENGLISH = {
  assets: "Assets",
  liabilities: "Liabilities",
  equity: "Equity",
  income: "Income",
  expenses: "Expenses",
};

const JAPANESE = {
  assets: "資産",
  liabilities: "負債",
  equity: "純資産",
  income: "収入",
  expenses: "費用",
};

describe("根を頭にした木", () => {
  it("台帳の根の順 (資産・負債・純資産・収入・費用) に並び、その下がぶら下がる", () => {
    const branches = rootBranches(
      ["Expenses:Food", "Assets:Cash", "Liabilities:Card", "Income:Salary"],
      ENGLISH,
    );

    expect(branches.map((branch) => branch.name)).toEqual([
      "Assets",
      "Liabilities",
      "Income",
      "Expenses",
    ]);
    expect(branches[0].children.map((child) => child.name)).toEqual(["Cash"]);
  });

  it("一つも無い根は出さない", () => {
    expect(rootBranches(["Assets:Cash"], ENGLISH).map((b) => b.name)).toEqual([
      "Assets",
    ]);
  });

  it("根そのものは、台帳に open してあるときだけ選べる", () => {
    expect(rootBranches(["Assets:Cash"], ENGLISH)[0].selectable).toBe(false);
    expect(rootBranches(["Assets", "Assets:Cash"], ENGLISH)[0].selectable).toBe(
      true,
    );
  });

  it("根の名前を変えている台帳では、その名前で並ぶ", () => {
    expect(
      rootBranches(["費用:食費", "資産:現金"], JAPANESE).map((b) => b.name),
    ).toEqual(["資産", "費用"]);
  });
});

describe("選べるものに絞る", () => {
  it("その根の下だけを残す。名前が似ているだけのものは残さない", () => {
    expect(
      under(["Expenses:Food", "Expensesfoo:Bar", "Assets:Cash"], ["Expenses"]),
    ).toEqual(["Expenses:Food"]);
  });
});

describe("根の下を、親子のまま並べる", () => {
  /** 字下げで書き出す。画面に出る形をそのまま読めるように。 */
  function outline(branches: ReturnType<typeof accountBranches>, depth = 0): string {
    return branches
      .map(
        (branch) =>
          `${"  ".repeat(depth)}${branch.name}${branch.selectable ? "" : " (選べない)"}\n` +
          outline(branch.children, depth + 1),
      )
      .join("");
  }

  it("親の下に子が字下げで並ぶ", () => {
    const branches = accountBranches(
      [
        "費用:食費:食品",
        "費用:食費:コンビニ等",
        "費用:固定費:家賃",
        "費用:食費",
      ],
      "費用",
    );

    expect(outline(branches)).toBe(
      ["固定費 (選べない)", "  家賃", "食費", "  コンビニ等", "  食品", ""].join("\n"),
    );
  });

  it("台帳に無い中継ぎの節も、通り道として節にはなる (選べない)", () => {
    const [food] = accountBranches(["Expenses:Food:Grocery"], "Expenses");

    expect(food).toMatchObject({ account: "Expenses:Food", selectable: false });
    expect(food.children).toHaveLength(1);
    expect(food.children[0]).toMatchObject({
      account: "Expenses:Food:Grocery",
      name: "Grocery",
      selectable: true,
    });
  });
});
