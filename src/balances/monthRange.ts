/**
 * 「今月」「先月」が指す期間。
 *
 * 台帳の日付がその土地の暦の日付であることを前提に、UTC ではなく手元の暦で
 * 数える。
 * `offset` は今月からさかのぼる月数 (0 が今月、1 が先月)。
 */

export type DateRange = { from: string; to: string };

export function monthRange(today: Date, offset: number): DateRange {
  const year = today.getFullYear();
  const month = today.getMonth() - offset;
  // 日に 0 を渡すと前の月の末日。閏年も 31 日ない月もこれで足りる
  return {
    from: isoDate(new Date(year, month, 1)),
    to: isoDate(new Date(year, month + 1, 0)),
  };
}

export function isoDate(date: Date): string {
  const year = String(date.getFullYear()).padStart(4, "0");
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}
