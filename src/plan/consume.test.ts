import { describe, expect, it } from "vitest";

import { measure, shareActuals } from "./consume";
import type { Expectation } from "./expectations";

/**
 * 期待と実績の突き合わせ。
 *
 * 旅行の予算枠を例に、まだ来ていないとき・途中のとき・終わったときで、残りと
 * 予測がどうなるかを見る。予測は「予算枠は使い切る」前提で、ペースからの外挿では
 * ない (月末にまとめて払う固定費で、計画の数字が勝手に縮まないように)。
 */

/** 箱根の旅行。9/12 から 9/14 までの 3 日で 50,000。 */
const TRIP: Expectation = {
  account: "Expenses:Trip",
  from: "2026-09-12",
  to: "2026-09-14",
  amounts: [{ number: "50000", currency: "JPY" }],
};

const SEPTEMBER = { from: "2026-09-01", to: "2026-09-30" };

/** 予算枠自身の期間で測る (予算の画面と同じ見方)。 */
function inFrame(actual: string, today: string) {
  const window = { from: TRIP.from, to: TRIP.to };
  const yen = [{ number: actual, currency: "JPY" }];
  return measure(TRIP, window, yen, today).amounts[0];
}

describe("期待と実績の突き合わせ", () => {
  it("まだ来ていない予算枠は、期待がそのまま予測になる", () => {
    const yen = inFrame("0", "2026-09-01");

    expect(yen.remaining).toBe("50000");
    expect(yen.projected).toBe("50000");
  });

  it("途中で使い残していても、予測は予算枠のまま", () => {
    // 3 日のうち 2 日目で 5,000。ペースは遅いが、予算枠は使い切る前提で読む
    const yen = inFrame("5000", "2026-09-13");

    expect(yen.remaining).toBe("45000");
    expect(yen.projected).toBe("50000");
  });

  it("実績が予算枠を超えたら、予測は実績になる", () => {
    const yen = inFrame("62000", "2026-09-13");

    expect(yen.remaining).toBe("0");
    expect(yen.projected).toBe("62000");
  });

  it("終わった予算枠の使い残しは計上しない", () => {
    const yen = inFrame("42000", "2026-09-20");

    expect(yen.remaining).toBe("0");
    expect(yen.projected).toBe("42000");
  });

  it("過ぎた期間を見ているあいだは、予算枠の期間が残っていても使い残しは計上しない", () => {
    // 9/25 まである予算枠を、9/15 までの損益計算書で見る。今日は 9/20
    const long = { ...TRIP, to: "2026-09-25" };
    const window = { from: "2026-09-01", to: "2026-09-15" };
    const yen = measure(
      long,
      window,
      [{ number: "3000", currency: "JPY" }],
      "2026-09-20",
    ).amounts[0];

    expect(yen.expected).toBe("14286");
    expect(yen.remaining).toBe("0");
    expect(yen.projected).toBe("3000");
  });

  it("表示期間が予算枠を割ると、期待も残りもその期間の分になる", () => {
    // 9/12 と 9/13 の 2 日分 = 33,333。実績はまだ無い
    const window = { from: "2026-09-01", to: "2026-09-13" };
    const yen = measure(TRIP, window, [], "2026-09-01").amounts[0];

    expect(yen.frame).toBe("50000");
    expect(yen.expected).toBe("33333");
    expect(yen.projected).toBe("33333");
  });

  it("予算枠を書いていない通貨の実績も、行に並ぶ", () => {
    const measured = measure(
      TRIP,
      SEPTEMBER,
      [
        { number: "20000", currency: "JPY" },
        { number: "80", currency: "USD" },
      ],
      "2026-09-13",
    );

    expect(measured.amounts.map((each) => each.currency)).toEqual([
      "JPY",
      "USD",
    ]);
    // 予算枠の無い通貨は、使った分がそのまま予測になる
    expect(measured.amounts[1]).toMatchObject({
      frame: "0",
      expected: "0",
      actual: "80",
      remaining: "0",
      projected: "80",
    });
  });
});

describe("同じ期間の予算枠どうしで実績を分け合う", () => {
  /** 旅行の予算枠 50,000 のうち、20,000 を交通費の内訳として書いてある。 */
  const parent: Expectation = {
    ...TRIP,
    amounts: [{ number: "30000", currency: "JPY" }],
  };
  const child: Expectation = {
    ...TRIP,
    account: "Expenses:Trip:Transport",
    amounts: [{ number: "20000", currency: "JPY" }],
  };

  /** 部分木の実績。交通費に 18,000、宿に 25,000。 */
  const subtreeOf = (account: string) => {
    const spent: Record<string, string> = {
      "Expenses:Trip": "43000",
      "Expenses:Trip:Transport": "18000",
      "Expenses:Trip:Lodging": "25000",
    };
    return spent[account] === undefined
      ? []
      : [{ number: spent[account], currency: "JPY" }];
  };

  it("予算枠のある子の実績は子の予算枠から差し引き、親の予算枠からは残りを差し引く", () => {
    const shared = shareActuals([parent, child], subtreeOf);

    // 交通費に予算枠があるので、親が見るのは宿の 25,000 だけ
    expect(shared.get(parent)).toEqual([{ number: "25000", currency: "JPY" }]);
    expect(shared.get(child)).toEqual([{ number: "18000", currency: "JPY" }]);
  });

  it("子に予算枠が無ければ、親が部分木ぜんぶを見る", () => {
    const shared = shareActuals([parent], subtreeOf);

    expect(shared.get(parent)).toEqual([{ number: "43000", currency: "JPY" }]);
  });

  it("期間が違う予算枠とは分け合わない", () => {
    const otherWeek = { ...child, from: "2026-09-20", to: "2026-09-21" };
    const shared = shareActuals([parent, otherWeek], subtreeOf);

    expect(shared.get(parent)).toEqual([{ number: "43000", currency: "JPY" }]);
  });
});
