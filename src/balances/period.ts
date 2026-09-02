/**
 * 計算書の既定の期間。書いていなければ今月 (一枚だった頃と変えない)。
 *
 * その土地の暦で数える。台帳の日付は暦日で、時差で前後させると
 * 「今月」がずれるため。
 */

export function startOfThisMonth(): string {
  const today = new Date();
  return date(new Date(today.getFullYear(), today.getMonth(), 1));
}

export function endOfThisMonth(): string {
  const today = new Date();
  return date(new Date(today.getFullYear(), today.getMonth() + 1, 0));
}

/** `YYYY-MM-DD`。 */
function date(value: Date): string {
  return value.toLocaleDateString("sv-SE");
}
