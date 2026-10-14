import { FORECAST_FLAG } from "../ledger/forecast";
import type { AmountValue, QueryResult } from "../ledger/rustledger";

/**
 * 残高を BQL から取得するモジュール。BQL の文の組み立てと、返ってきた行の
 * 読み取りを受け持つ。
 *
 * `pad` の穴埋めが directives には現れず、BQL の結果には反映されることを前提に、
 * 残高は directives を自前で足し上げずに BQL から取得する。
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
 * 日付は、BQL の文に埋め込む前に形を確かめる。
 *
 * 見込み (`#` の取引) は既定で除く (`plans/forecast.md`)。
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
 * `balanceQuery` の結果を読む関数。
 *
 * BQL の文を boki が組み立てていることを前提に、読めない形の行は boki の不具合
 * として例外にする。台帳自体の誤り (`result.errors`) は、呼び出し側が表示する。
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
