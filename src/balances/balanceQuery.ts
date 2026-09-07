import { FORECAST_FLAG } from "../ledger/forecast";
import type { AmountValue, QueryResult } from "../ledger/rustledger";

/**
 * 残高を BQL から採るところ。文の組み立てと、返ってきた行の読み取り。
 *
 * 自前で directives を足さないのは、`pad` の穴埋めが directives に現れないから。
 * 足すと誤りも出ないまま残高だけが台帳とずれる。BQL は帳簿として確定した
 * あとを見るので、台帳の数字とそろう。
 */

/** 一つの口座と、その通貨ごとの金額。 */
export type AccountAmounts = {
  account: string;
  amounts: AmountValue[];
};

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * 口座ごとの合計を求める BQL。
 *
 * 日付はどちらも任意。`to` を省くと台帳の終わりまで、`from` を省くと台帳の
 * 最初からになる。両方省けば全期間の合計 (資産や負債なら現在の残高)。
 * 日付をそのまま文に混ぜるので、形は先に確かめる。
 *
 * 見込み (`#` の取引) は既定で除く。期間の上限は既定で無いので、除かないと
 * 先の予定が黙って計算書の数字に入る (`plans/forecast.md`)。
 */
export function balanceQuery({
  from,
  to,
  includeForecast = false,
}: { from?: string; to?: string; includeForecast?: boolean } = {}): string {
  for (const date of [from, to]) {
    if (date !== undefined && !DATE.test(date)) {
      throw new Error(`Not a usable date: ${date}`);
    }
  }

  const conditions: string[] = [];
  if (to !== undefined) conditions.push(`date <= ${to}`);
  if (from !== undefined) conditions.push(`date >= ${from}`);
  if (!includeForecast) conditions.push(`flag != '${FORECAST_FLAG}'`);

  return (
    `SELECT account, sum(position) ` +
    (conditions.length === 0 ? "" : `WHERE ${conditions.join(" AND ")} `) +
    `GROUP BY account ORDER BY account`
  );
}

/**
 * `balanceQuery` の結果を読む。
 *
 * 投げた文はこちらが決めているので、読めない形が返るのは boki の不具合。
 * 黙って飛ばさずに例外にする。台帳自体の誤り (`result.errors`) は別で、
 * それは呼び出し側が見せる。
 */
export function readAccountAmounts(result: QueryResult): AccountAmounts[] {
  return result.rows.map((row) => {
    const [account, total] = row;
    if (typeof account !== "string") {
      throw new Error(`Row has no readable account name: ${JSON.stringify(row)}`);
    }
    return { account, amounts: readAmounts(total) };
  });
}

/** `sum(position)` は `{ positions: [{ units }] }` で返る (通貨ごとに一つ)。 */
function readAmounts(cell: unknown): AmountValue[] {
  if (cell === null || typeof cell !== "object" || !("positions" in cell)) {
    throw new Error(`Not a readable amount: ${JSON.stringify(cell)}`);
  }

  const { positions } = cell as { positions: { units: AmountValue }[] };
  return positions.map((position) => position.units);
}
