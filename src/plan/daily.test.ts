import { describe, expect, it } from "vitest";

import { measure } from "./consume";
import { dailyOf } from "./daily";
import type { Expectation } from "./expectations";

/**
 * 今日の一日分。
 *
 * 期間ぜんぶのバーだけでは、今日いくらまで使えるのかが読めない。残額を今日を
 * 含む残日数で割った額に、今日の実績を当てて読む。
 */

/** 9 月の食費。ひと月で 60,000。 */
const FOOD: Expectation = {
  account: "Expenses:Food",
  from: "2026-09-01",
  to: "2026-09-30",
  amounts: [{ number: "60000", currency: "JPY" }],
};

/** 枠自身の期間で測って、今日の一日分を出す (予算の画面と同じ見方)。 */
function todayOf(actual: string, spentToday: string, today: string) {
  const range = { from: FOOD.from, to: FOOD.to };
  const measured = measure(
    FOOD,
    range,
    [{ number: actual, currency: "JPY" }],
    today,
  ).amounts[0];
  return dailyOf(
    measured,
    range,
    [{ number: spentToday, currency: "JPY" }],
    today,
  );
}

describe("今日の一日分", () => {
  it("残額を、今日を含む残日数で割る", () => {
    // 9/20 の時点で 36,000 を使い、残りは 24,000。今日を含めて 11 日ある
    const daily = todayOf("36000", "2000", "2026-09-20");

    expect(daily?.allowance).toBe("2181");
    expect(daily?.spent).toBe("2000");
    expect(daily?.ratio).toBeCloseTo(2000 / 2181);
  });

  it("最終日は、残額がそのまま今日の枠になる", () => {
    const daily = todayOf("50000", "3000", "2026-09-30");

    expect(daily?.allowance).toBe("10000");
  });

  it("今日の枠を超えて使っていれば、比は 1 を超える", () => {
    // 残り 24,000 を 11 日で割って 2,181。今日はもう 5,000 使っている
    const daily = todayOf("36000", "5000", "2026-09-20");

    expect(daily?.ratio).toBeGreaterThan(1);
  });

  it("枠を使い切っていれば、今日使える額は 0", () => {
    const daily = todayOf("60000", "1000", "2026-09-20");

    expect(daily?.allowance).toBe("0");
    // 割れないので比は出さない。使ったことは額で読む
    expect(daily?.ratio).toBeUndefined();
    expect(daily?.spent).toBe("1000");
  });

  it("今日が期間の外にあれば、一日分は無い", () => {
    expect(todayOf("42000", "0", "2026-10-05")).toBeUndefined();
    expect(todayOf("0", "0", "2026-08-20")).toBeUndefined();
  });
});
