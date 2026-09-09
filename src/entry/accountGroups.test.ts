import { describe, expect, it } from "vitest";

import { groupByRoot, under, withoutRoot } from "./accountGroups";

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

describe("根で分ける", () => {
  it("台帳の根の順 (資産・負債・純資産・収入・費用) に並ぶ", () => {
    const grouped = groupByRoot(
      ["Expenses:Food", "Assets:Cash", "Liabilities:Card", "Income:Salary"],
      ENGLISH,
    );

    expect(grouped).toEqual([
      { root: "Assets", accounts: ["Assets:Cash"] },
      { root: "Liabilities", accounts: ["Liabilities:Card"] },
      { root: "Income", accounts: ["Income:Salary"] },
      { root: "Expenses", accounts: ["Expenses:Food"] },
    ]);
  });

  it("一つも無い根は出さない", () => {
    expect(groupByRoot(["Assets:Cash"], ENGLISH)).toEqual([
      { root: "Assets", accounts: ["Assets:Cash"] },
    ]);
  });

  it("根の名前を変えている台帳では、その名前で分かれる", () => {
    expect(groupByRoot(["費用:食費", "資産:現金"], JAPANESE)).toEqual([
      { root: "資産", accounts: ["資産:現金"] },
      { root: "費用", accounts: ["費用:食費"] },
    ]);
  });
});

describe("選べるものに絞る", () => {
  it("その根の下だけを残す。名前が似ているだけのものは残さない", () => {
    expect(
      under(["Expenses:Food", "Expensesfoo:Bar", "Assets:Cash"], ["Expenses"]),
    ).toEqual(["Expenses:Food"]);
  });
});

describe("分類の見出しの下では、根を繰り返さない", () => {
  it("根の分だけ短くする", () => {
    expect(withoutRoot("資産:銀行:ゆうちょ", "資産")).toBe("銀行:ゆうちょ");
    expect(withoutRoot("Expenses:Food", "Expenses")).toBe("Food");
  });

  it("根そのものは、そのまま出す (落とすと何も残らない)", () => {
    expect(withoutRoot("Assets", "Assets")).toBe("Assets");
  });
});
