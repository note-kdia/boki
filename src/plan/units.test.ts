import { describe, expect, it } from "vitest";

import type { DateRange } from "../balances/monthRange";
import { measureUnit, unitPeriods, type UnitName } from "./units";

/**
 * 予算枠を、日・週・月の単位で読む。
 *
 * 10 月の食費に 31,000 の予算枠を置き、10/1–10/3 に 8,000 使ったところで、
 * 10/4 (日曜) に今日・今週・今月いくらまで使えるかを見にくる。
 */

const OCTOBER: DateRange = { from: "2026-10-01", to: "2026-10-31" };

/** 予算枠の範囲で切った区間に、予算額と消化額を求める。 */
function unitOf(
  name: UnitName,
  {
    range = OCTOBER,
    frame = "31000",
    spentBefore,
    spent,
    today,
  }: {
    range?: DateRange;
    frame?: string;
    spentBefore: string;
    spent: string;
    today: string;
  },
) {
  const period = unitPeriods(range, today)[name];
  if (period === undefined) throw new Error(`${name} の区間が無い`);
  return measureUnit({ name, period, range, frame, spentBefore, spent, today });
}

describe("日・週・月の区間", () => {
  it("週は月曜に始まり、月をまたぐ週は予算枠の範囲で切られる", () => {
    // 10/4 は日曜。その週は 9/28 (月) からだが、10 月の予算枠には 10/1 から入る
    expect(unitPeriods(OCTOBER, "2026-10-04")).toEqual({
      day: { from: "2026-10-04", to: "2026-10-04" },
      week: { from: "2026-10-01", to: "2026-10-04" },
      month: { from: "2026-10-01", to: "2026-10-31" },
    });
  });

  it("週の始まりの曜日を変えられる", () => {
    // 日曜始まりなら、10/4 はその週の頭になる
    expect(unitPeriods(OCTOBER, "2026-10-04", 0).week).toEqual({
      from: "2026-10-04",
      to: "2026-10-10",
    });
  });

  it("3 日の旅行の予算枠は、その週と月に 3 日分だけ乗る", () => {
    const trip = { from: "2026-10-09", to: "2026-10-11" };

    // 旅行の前の 10/7 には、今日の区間は無い。週と月は旅行の 3 日だけ
    expect(unitPeriods(trip, "2026-10-07")).toEqual({
      week: trip,
      month: trip,
    });
  });

  it("終わった予算枠には、今日も今週も今月も無い", () => {
    const september = { from: "2026-09-01", to: "2026-09-30" };

    expect(unitPeriods(september, "2026-10-15")).toEqual({});
  });
});

describe("予算額は、区間の前までの残額を配り直す", () => {
  it("日: 前日までの残額を、今日を含む残日数で割る", () => {
    // 残り 23,000 を 10/4–10/31 の 28 日で割る
    const day = unitOf("day", {
      spentBefore: "8000",
      spent: "500",
      today: "2026-10-04",
    });

    expect(day.budget).toBe("821");
    expect(day.spent).toBe("500");
  });

  it("日: 今日使っても、今日の予算額は縮まない", () => {
    const before = unitOf("day", {
      spentBefore: "8000",
      spent: "0",
      today: "2026-10-04",
    });
    const after = unitOf("day", {
      spentBefore: "8000",
      spent: "3000",
      today: "2026-10-04",
    });

    expect(after.budget).toBe(before.budget);
  });

  it("週: 前週までの残額を残日数で割り、今週のうち予算枠に入る日数を掛ける", () => {
    // 週の頭 (10/1) の時点では何も使っていない。31,000 ÷ 31 日 × 4 日
    const week = unitOf("week", {
      spentBefore: "0",
      spent: "8000",
      today: "2026-10-04",
    });

    expect(week.budget).toBe("4000");
    expect(week.spent).toBe("8000");
  });

  it("週: 前週に使いすぎると、今週の予算額が縮む", () => {
    // 10/1–10/11 に 20,000 使った。残り 11,000 を 10/12–10/31 の 20 日に配る
    const week = unitOf("week", {
      spentBefore: "20000",
      spent: "0",
      today: "2026-10-12",
    });

    expect(week.budget).toBe("3850");
  });

  it("月: 月の予算枠なら、月の予算額は予算枠そのもの", () => {
    const month = unitOf("month", {
      spentBefore: "0",
      spent: "8000",
      today: "2026-10-04",
    });

    expect(month.budget).toBe("31000");
  });

  it("前の区間までで使い切っていれば、予算額は 0", () => {
    const day = unitOf("day", {
      spentBefore: "32000",
      spent: "0",
      today: "2026-10-20",
    });

    expect(day.budget).toBe("0");
  });

  it("割り切れない端数は切り捨てる。毎日使い切っても予算枠を超えない", () => {
    // 31,000 を 30 日 (10/2–10/31) で割ると 1,033.33…
    const day = unitOf("day", {
      spentBefore: "0",
      spent: "0",
      today: "2026-10-02",
    });

    expect(day.budget).toBe("1033");
  });
});

describe("色分けは、予算画面と同じ三つの区別", () => {
  it("日: 予算額の内なら under、超えたら over", () => {
    const within = unitOf("day", {
      spentBefore: "8000",
      spent: "800",
      today: "2026-10-04",
    });
    const beyond = unitOf("day", {
      spentBefore: "8000",
      spent: "900",
      today: "2026-10-04",
    });

    expect(within.pace).toBe("under");
    expect(beyond.pace).toBe("over");
    // 日には経過を比べる線が無い
    expect(within.elapsedRatio).toBeUndefined();
  });

  it("月: 経過割合を追い越すと over_pace", () => {
    // 10/4 は 31 日のうち 4 日目。31,000 のうち 8,000 (26%) は 4/31 (13%) より速い
    const month = unitOf("month", {
      spentBefore: "0",
      spent: "8000",
      today: "2026-10-04",
    });

    expect(month.elapsedRatio).toBeCloseTo(4 / 31);
    expect(month.pace).toBe("over_pace");
  });

  it("週: 経過割合の内なら under", () => {
    // 10/12 (月) の週の 1 日目。3,850 のうち 500 は 1/7 より遅い
    const week = unitOf("week", {
      spentBefore: "20000",
      spent: "500",
      today: "2026-10-12",
    });

    expect(week.pace).toBe("under");
  });

  it("予算額が 0 なのに使えば、比は出ないが over", () => {
    const day = unitOf("day", {
      spentBefore: "32000",
      spent: "100",
      today: "2026-10-20",
    });

    expect(day.ratio).toBeUndefined();
    expect(day.pace).toBe("over");
  });
});
