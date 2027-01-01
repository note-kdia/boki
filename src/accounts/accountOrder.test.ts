import { describe, expect, it } from "vitest";

import { DEFAULT_ACCOUNT_ROOTS } from "../ledger/accountRoots";
import {
  compareAccounts,
  EMPTY_ACCOUNT_ORDER,
  formatAccountOrder,
  moveSibling,
  parseAccountOrder,
  sortAccounts,
} from "./accountOrder";

describe("勘定科目の並び順の読み書き", () => {
  it("整形した JSON をそのまま読み戻せる", () => {
    const order = {
      Expenses: ["Expenses:Food", "Expenses:Rent"],
      Assets: ["Assets:Cash", "Assets:Bank"],
    };

    const parsed = parseAccountOrder(formatAccountOrder(order));

    expect(parsed).toEqual(order);
  });

  it("空や壊れた入力は空の並び順として扱う", () => {
    expect(parseAccountOrder(undefined)).toEqual(EMPTY_ACCOUNT_ORDER);
    expect(parseAccountOrder("")).toEqual(EMPTY_ACCOUNT_ORDER);
    expect(parseAccountOrder("{broken")).toEqual(EMPTY_ACCOUNT_ORDER);
    expect(parseAccountOrder('{"order": "not-an-object"}')).toEqual(
      EMPTY_ACCOUNT_ORDER,
    );
  });
});

describe("勘定科目の並び替えと比較", () => {
  it("親ごとの並び順が子孫にも波及する", () => {
    const order = {
      Expenses: ["Expenses:Rent", "Expenses:Food"],
      "Expenses:Food": ["Expenses:Food:Dining", "Expenses:Food:Groceries"],
    };

    const sorted = sortAccounts(
      [
        "Expenses:Food:Groceries",
        "Expenses:Food:Dining",
        "Expenses:Food",
        "Expenses:Rent",
        "Expenses:Utilities",
        "Assets:Cash",
      ],
      order,
      DEFAULT_ACCOUNT_ROOTS,
    );

    expect(sorted).toEqual([
      "Assets:Cash",
      "Expenses:Rent",
      "Expenses:Food",
      "Expenses:Food:Dining",
      "Expenses:Food:Groceries",
      // 未登録の科目は指定済みの後ろに名前順で続く
      "Expenses:Utilities",
    ]);
  });

  it("moveSibling で兄弟の位置を入れ替えられる", () => {
    const siblings = ["Expenses:Food", "Expenses:Rent", "Expenses:Utilities"];

    const moved = moveSibling(EMPTY_ACCOUNT_ORDER, "Expenses", siblings, 2, 0);

    expect(moved).toEqual({
      Expenses: ["Expenses:Utilities", "Expenses:Food", "Expenses:Rent"],
    });
    expect(
      compareAccounts(
        "Expenses:Utilities",
        "Expenses:Food",
        moved,
        DEFAULT_ACCOUNT_ROOTS,
      ),
    ).toBeLessThan(0);
  });
});
