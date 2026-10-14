import type { DateRange } from "../balances/monthRange";

/**
 * 期待の日数まわり。
 *
 * 台帳の日付がその土地の暦の日付であることを前提に、時差で日がずれないよう
 * UTC で数える。ここに来るのが台帳の受けた日付だけであることを前提に、読めない
 * ものは boki の不具合として例外にする。
 */

/** 両端を含む日数。同じ日なら 1。 */
export function dayCount(range: DateRange): number {
  return daysBetween(range.from, range.to) + 1;
}

/** `from` から `to` までの日数。同じ日なら 0、`to` が前なら負。 */
export function daysBetween(from: string, to: string): number {
  return (day(to) - day(from)) / 86_400_000;
}

/** 二つの期間の重なり。重ならなければ undefined。 */
export function overlap(a: DateRange, b: DateRange): DateRange | undefined {
  const from = a.from > b.from ? a.from : b.from;
  const to = a.to < b.to ? a.to : b.to;
  return from > to ? undefined : { from, to };
}

/**
 * その期間のうち、今日までが占める割合。
 *
 * 今日は経った日として数える (半分過ぎた期間で 0.5 になるように)。期間の前なら
 * 0、後なら 1。
 */
export function elapsedRatio(range: DateRange, today: string): number {
  const passed = daysBetween(range.from, today) + 1;
  return Math.min(Math.max(passed, 0), dayCount(range)) / dayCount(range);
}

function day(text: string): number {
  const value = Date.parse(`${text}T00:00:00Z`);
  if (Number.isNaN(value)) throw new Error(`Not a usable date: ${text}`);
  return value;
}
