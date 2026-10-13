import { describe, expect, it } from "vitest";

import { expectedIn, massIn } from "./mass";
import type { Expectation } from "./expectations";

/**
 * 期待を表示期間で切り出すところ。
 *
 * 損益計算書は人が決めた期間で数字を出すので、予算枠の期間と食い違う。3 日の旅行の
 * 予算枠を月の前半で切ったらどうなるか、切った期間を足したら総額に戻るか、を見る。
 */

/** 箱根の旅行。9/12 から 9/14 までの 3 日で 50,000。 */
const TRIP: Expectation = {
  account: "Expenses:Trip",
  from: "2026-09-12",
  to: "2026-09-14",
  amounts: [{ number: "50000", currency: "JPY" }],
};

/** 家賃。10/01 の一日だけの見込み。 */
const RENT = { from: "2026-10-01", to: "2026-10-01" };

describe("期待の切り出し", () => {
  it("予算枠の期間をすべて含む表示期間には、総額が乗る", () => {
    expect(expectedIn(TRIP, { from: "2026-09-01", to: "2026-09-30" })).toEqual([
      { number: "50000", currency: "JPY" },
    ]);
  });

  it("表示期間が予算枠を割ると、日割りで切られる", () => {
    // 9/12 と 9/13 の 2 日分。3 日で割った端数はここに寄る
    expect(expectedIn(TRIP, { from: "2026-09-01", to: "2026-09-13" })).toEqual([
      { number: "33333", currency: "JPY" },
    ]);
  });

  it("切った期間を足すと、総額に戻る", () => {
    const range = { from: TRIP.from, to: TRIP.to };
    const days = ["2026-09-12", "2026-09-13", "2026-09-14"].map((day) =>
      massIn(range, "50000", { from: day, to: day }),
    );

    expect(days).toEqual(["16667", "16666", "16667"]);
    expect(days.reduce((total, day) => total + Number(day), 0)).toBe(50000);
  });

  it("予算枠に重ならない表示期間には、何も乗らない", () => {
    expect(expectedIn(TRIP, { from: "2026-09-15", to: "2026-09-30" })).toEqual([
      { number: "0", currency: "JPY" },
    ]);
    expect(expectedIn(TRIP, { from: "2026-08-01", to: "2026-09-11" })).toEqual([
      { number: "0", currency: "JPY" },
    ]);
  });

  it("日付の決まった見込みは日割りされない", () => {
    const rent = (window: { from: string; to: string }) =>
      massIn(RENT, "85000", window);

    // 範囲が 1 日なので、その日を含む期間には全額が出る
    expect(rent({ from: "2026-10-01", to: "2026-10-15" })).toBe("85000");
    expect(rent({ from: "2026-10-02", to: "2026-10-31" })).toBe("0");
  });

  it("台帳に書いた桁を保つ", () => {
    const range = { from: "2026-09-01", to: "2026-09-02" };
    const firstDay = { from: "2026-09-01", to: "2026-09-01" };

    expect(massIn(range, "10.00", firstDay)).toBe("5.00");
    expect(massIn(range, "1,000", firstDay)).toBe("500");
  });
});
