import Decimal from "decimal.js";

import type { DateRange } from "../balances/monthRange";
import { plainNumber, scaleOf } from "../journal/amounts";
import { dayCount, elapsedRatio, overlap } from "./days";

/**
 * 予算枠を、日・週・月の単位で読む。
 *
 * 期間ぜんぶの消費率だけでは、今日・今週・今月にいくらまで使えるのかが読めない。
 * 予算枠の範囲を今日・今週・今月で切り、それぞれに予算額と消化額を求める。
 *
 * 予算額は、区間の頭の時点の残額を配り直したもの。
 *
 *     予算額 = 区間の前までの残額 ÷ 区間の頭から予算枠の終わりまでの日数 × 区間の日数
 *
 * 区間の頭で決まるので、区間のあいだは動かない。前の区間で使いすぎれば、次の
 * 区間の予算額が縮む。
 *
 * 区間は予算枠の範囲で切る。月をまたぐ週で 10 月の予算枠を見れば、週は 10/1
 * からになる。
 * 範囲に重ならない単位は無い (今日が範囲の外なら日は無い)。
 *
 * 予算の画面に並ぶのは費用の予算枠なので、予算枠は正の額である前提。
 */

export type UnitName = "day" | "week" | "month";

/** 色分けに使う区別。 */
export type Pace =
  /** このままなら収まる。週・月では経過割合の内側。 */
  | "under"
  /** 週・月で、経過割合を追い越している。このままなら超える。 */
  | "over_pace"
  /** もう予算額を超えている。 */
  | "over";

/** 画面に並べる順。長い単位から。 */
export const UNIT_NAMES: readonly UnitName[] = ["month", "week", "day"];

/** 週の始まりの曜日。0 が日曜、1 が月曜 (`Date.prototype.getUTCDay` と同じ)。 */
export type Weekday = 0 | 1 | 2 | 3 | 4 | 5 | 6;

export const MONDAY: Weekday = 1;

/**
 * 今日を含む日・週・月を、予算枠の範囲で切ったもの。範囲に重ならない単位は持たない。
 */
export function unitPeriods(
  range: DateRange,
  today: string,
  weekStart: Weekday = MONDAY,
): Partial<Record<UnitName, DateRange>> {
  const back = (dayOfWeek(today) - weekStart + 7) % 7;
  const weekFrom = addDays(today, -back);
  const monthFrom = `${today.slice(0, 7)}-01`;

  const whole: Record<UnitName, DateRange> = {
    day: { from: today, to: today },
    week: { from: weekFrom, to: addDays(weekFrom, 6) },
    month: { from: monthFrom, to: addDays(addMonths(monthFrom, 1), -1) },
  };

  const periods: Partial<Record<UnitName, DateRange>> = {};
  for (const name of UNIT_NAMES) {
    const period = overlap(whole[name], range);
    if (period !== undefined) periods[name] = period;
  }
  return periods;
}

/** 一つの単位を測るのに、どの期間の実績が要るか。 */
export type UnitQuery = {
  /** `unitPeriods` が返した区間。 */
  period: DateRange;
  /**
   * 予算枠の始まりから、区間の前日まで。区間が予算枠の始まりから始まるなら無い
   * (実績は 0)。
   */
  before?: DateRange;
  /** 区間の頭から今日まで。区間がまだ来ていなければ無い (実績は 0)。 */
  upToToday?: DateRange;
};

/** 予算枠の日・週・月を測るのに要る実績の期間。範囲に重ならない単位は持たない。 */
export function unitQueries(
  range: DateRange,
  today: string,
  weekStart: Weekday = MONDAY,
): Partial<Record<UnitName, UnitQuery>> {
  const periods = unitPeriods(range, today, weekStart);

  const queries: Partial<Record<UnitName, UnitQuery>> = {};
  for (const name of UNIT_NAMES) {
    const period = periods[name];
    if (period === undefined) continue;
    queries[name] = {
      period,
      before:
        period.from > range.from
          ? { from: range.from, to: addDays(period.from, -1) }
          : undefined,
      upToToday:
        period.from <= today
          ? { from: period.from, to: today < period.to ? today : period.to }
          : undefined,
    };
  }
  return queries;
}

/** 一つの単位の、予算額と消化額。 */
export type UnitMeasure = {
  /** 区間の前までの残額を配り直した額。 */
  budget: string;
  /** 区間の頭から今日までの実績。 */
  spent: string;
  /** 消化額 / 予算額。予算額が 0 なら undefined (割れないので比を出さない)。 */
  ratio?: number;
  /**
   * 区間のうち、今日までが占める割合。日の区間では経過を比べないので持たない。
   */
  elapsedRatio?: number;
  pace: Pace;
};

export function measureUnit({
  name,
  period,
  range,
  frame,
  spentBefore,
  spent,
  today,
}: {
  name: UnitName;
  /** `unitPeriods` が返した区間。 */
  period: DateRange;
  /** 予算枠の範囲。 */
  range: DateRange;
  /** 予算枠の金額。 */
  frame: string;
  /** 予算枠の始まりから、区間の前日までの実績。 */
  spentBefore: string;
  /** 区間の頭から今日までの実績。 */
  spent: string;
  today: string;
}): UnitMeasure {
  const scale = scaleOf(plainNumber(frame));
  const left = new Decimal(plainNumber(frame)).minus(plainNumber(spentBefore));
  // 前の区間までで使い切っていれば、配る分は無い
  const remaining = Decimal.max(left, 0);
  const budget = remaining
    .times(dayCount(period))
    .dividedBy(dayCount({ from: period.from, to: range.to }))
    // 端数を足す側に丸めると、毎回使い切ったときに予算枠を超える
    .toFixed(scale, Decimal.ROUND_DOWN);

  const used = new Decimal(plainNumber(spent));
  const per = new Decimal(budget);
  const ratio = per.isZero() ? undefined : used.dividedBy(per).toNumber();
  const elapsed = name === "day" ? undefined : elapsedRatio(period, today);

  return {
    budget,
    spent,
    ratio,
    elapsedRatio: elapsed,
    pace: paceOf(ratio, used, elapsed),
  };
}

function paceOf(
  ratio: number | undefined,
  used: Decimal,
  elapsed: number | undefined,
): Pace {
  // 予算額が無いのに使っている。比は出せないが、超えていることは言える
  if (ratio === undefined) return used.greaterThan(0) ? "over" : "under";
  if (ratio > 1) return "over";
  if (elapsed !== undefined && ratio > elapsed) return "over_pace";
  return "under";
}

/** 台帳の日付は暦の日付なので、時差で日がずれないよう UTC で数える。 */
function dayOfWeek(text: string): number {
  return new Date(`${text}T00:00:00Z`).getUTCDay();
}

function addDays(text: string, days: number): string {
  const date = new Date(`${text}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/** 月の頭どうしでだけ使う。月末から足すと日が溢れる。 */
function addMonths(text: string, months: number): string {
  const date = new Date(`${text}T00:00:00Z`);
  date.setUTCMonth(date.getUTCMonth() + months);
  return date.toISOString().slice(0, 10);
}
