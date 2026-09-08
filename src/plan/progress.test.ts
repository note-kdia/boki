import { describe, expect, it } from "vitest";

import { measure } from "./consume";
import type { Expectation } from "./expectations";
import { progressOf } from "./progress";

/**
 * 枠の進み具合。
 *
 * 消費率と経過割合を並べて、超えそうかどうかを読むところ。月の半ばで 6 割
 * 使っているのは速く、月末に 6 割なら余っている。
 */

/** 9 月の食費。ひと月で 50,000。 */
const FOOD: Expectation = {
  account: "Expenses:Food",
  from: "2026-09-01",
  to: "2026-09-30",
  amounts: [{ number: "50000", currency: "JPY" }],
};

/** 枠自身の期間で測って、進み具合を出す (予算の画面と同じ見方)。 */
function paceOf(actual: string, today: string) {
  const range = { from: FOOD.from, to: FOOD.to };
  const measured = measure(
    FOOD,
    range,
    [{ number: actual, currency: "JPY" }],
    today,
  ).amounts[0];
  return progressOf(measured, range, today);
}

describe("枠の進み具合", () => {
  it("経過より使っていなければ、間に合っている", () => {
    // 20 日終わって (2/3) 6 割
    const progress = paceOf("30000", "2026-09-20");

    expect(progress.spentRatio).toBeCloseTo(0.6);
    expect(progress.elapsedRatio).toBeCloseTo(2 / 3);
    expect(progress.pace).toBe("under");
  });

  it("経過を追い越していれば、このままなら超える", () => {
    // 15 日終わって (半分) 6 割
    const progress = paceOf("30000", "2026-09-15");

    expect(progress.elapsedRatio).toBeCloseTo(0.5);
    expect(progress.pace).toBe("over_pace");
  });

  it("枠を超えていれば、超過として出る", () => {
    const progress = paceOf("52000", "2026-09-20");

    expect(progress.spentRatio).toBeCloseTo(1.04);
    expect(progress.pace).toBe("over");
  });

  it("期間が終わっていれば、経過割合は 1", () => {
    const progress = paceOf("42000", "2026-10-05");

    expect(progress.elapsedRatio).toBe(1);
    expect(progress.pace).toBe("under");
  });

  it("期間が来ていなければ、経過割合は 0", () => {
    const progress = paceOf("0", "2026-08-20");

    expect(progress.elapsedRatio).toBe(0);
    expect(progress.pace).toBe("under");
  });

  it("枠の無い通貨で使っていれば、比は出せないが超過とは言える", () => {
    const range = { from: FOOD.from, to: FOOD.to };
    const measured = measure(
      FOOD,
      range,
      [{ number: "80", currency: "USD" }],
      "2026-09-20",
    ).amounts[1];

    const progress = progressOf(measured, range, "2026-09-20");

    expect(progress.spentRatio).toBeUndefined();
    expect(progress.pace).toBe("over");
  });
});
