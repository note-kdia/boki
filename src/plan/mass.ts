import Decimal from "decimal.js";

import { plainNumber, scaleOf } from "../journal/amounts";
import type { DateRange } from "../balances/monthRange";
import type { AmountValue } from "../ledger/rustledger";
import type { Expectation } from "./expectations";

/**
 * 期待の金額を、表示期間で切り出す。
 *
 * 金額は範囲に一様に配ってある。旅行の 3 日で 50,000 の枠を、損益計算書が
 * 2 日目までで切れば 2 日分が出る。日付の決まった見込みは範囲が 1 日なので、
 * 割れずに全額が出るか、まったく出ないかのどちらかになる。
 *
 * 切り出しは、期間ごとに掛け算するのではなく、範囲の頭からの累積の差で出す。
 * 割り算は割り切れないので、期間ごとに独立に丸めると、連続した期間を足しても
 * 総額に戻らない。累積の差にすれば、どこで切っても足せば総額になる。
 *
 * 桁は台帳に書かれた金額に合わせる。50,000 JPY を 3 日で割った日は
 * 16,667 / 16,666 / 16,667 になり、足すと 50,000 に戻る。
 */

/** 期待のうち、表示期間に乗る分。通貨ごとに一つ。 */
export function expectedIn(
  expectation: Expectation,
  window: DateRange,
): AmountValue[] {
  const range = { from: expectation.from, to: expectation.to };
  return expectation.amounts.map(({ number, currency }) => ({
    number: massIn(range, number, window),
    currency,
  }));
}

/** 範囲に一様に配った金額のうち、表示期間に乗る分。 */
export function massIn(
  range: DateRange,
  number: string,
  window: DateRange,
): string {
  const total = new Decimal(plainNumber(number));
  const scale = scaleOf(plainNumber(number));
  const days = dayCount(range.from, range.to);

  /** 範囲の頭から n 日分に乗る額。 */
  const upTo = (n: number) =>
    total.times(clamp(n, 0, days)).dividedBy(days).toFixed(scale);

  // 表示期間の前日までに乗った分を、終わりまでに乗った分から引く
  const before = daysBetween(range.from, window.from);
  const through = daysBetween(range.from, window.to) + 1;
  if (through <= before) return new Decimal(0).toFixed(scale);

  return new Decimal(upTo(through)).minus(upTo(before)).toFixed(scale);
}

/** 両端を含む日数。同じ日なら 1。 */
function dayCount(from: string, to: string): number {
  return daysBetween(from, to) + 1;
}

/** `from` から `to` までの日数。同じ日なら 0、`to` が前なら負。 */
function daysBetween(from: string, to: string): number {
  return (day(to) - day(from)) / 86_400_000;
}

/**
 * 日付を数として読む。ここに来るのは台帳が受けた日付だけなので、読めない
 * ものは boki の不具合として例外にする。
 */
function day(text: string): number {
  const value = Date.parse(`${text}T00:00:00Z`);
  if (Number.isNaN(value)) throw new Error(`Not a usable date: ${text}`);
  return value;
}

function clamp(value: number, low: number, high: number): number {
  return Math.min(Math.max(value, low), high);
}
