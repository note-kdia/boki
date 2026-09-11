import Decimal from "decimal.js";

import type { DateRange } from "../balances/monthRange";
import { plainNumber, scaleOf } from "../journal/amounts";
import type { AmountValue } from "../ledger/rustledger";
import type { Measured } from "./consume";
import { daysBetween } from "./days";

/**
 * 今日の一日分。
 *
 * 期間ぜんぶのバーだけでは、今日いくらまで使えるのかが読めない。残額を今日を
 * 含む残日数で割った額を今日の枠として置き、今日の実績をそこに当てる。
 *
 * 残額は今日の実績を引いたあとの額なので、今日使うほど日割額も縮む。今日の枠を
 * 使い切ったかどうかが、その日のうちに読めるようにするため。
 *
 * 今日が期間の外にある枠には出さない。過ぎた枠もこれからの枠も、今日使える額は
 * 無い。
 */

export type Daily = {
  /** 今日使える額。残額 / 今日を含む残日数。 */
  allowance: string;
  /** 今日の実績。 */
  spent: string;
  /** 実績 / 日割額。日割額が 0 なら undefined (割れないので比を出さない)。 */
  ratio?: number;
};

export function dailyOf(
  measured: Measured,
  range: DateRange,
  spentToday: readonly AmountValue[],
  today: string,
): Daily | undefined {
  if (today < range.from || today > range.to) return undefined;

  const left = daysBetween(today, range.to) + 1;
  const allowance = divide(measured.remaining, left);
  const spent =
    spentToday.find((amount) => amount.currency === measured.currency)
      ?.number ?? zero(allowance);
  const per = new Decimal(plainNumber(allowance));

  return {
    allowance,
    spent,
    ratio: per.isZero()
      ? undefined
      : new Decimal(plainNumber(spent)).dividedBy(per).toNumber(),
  };
}

/**
 * 日割り。枠と同じ桁に、ゼロへ向かって切り捨てる。
 *
 * 割り切れない端数を足す側に丸めると、日割額を毎日使い切ったときに枠を超える。
 */
function divide(number: string, days: number): string {
  const value = plainNumber(number);
  return new Decimal(value)
    .dividedBy(days)
    .toFixed(scaleOf(value), Decimal.ROUND_DOWN);
}

/** 見本と同じ桁の 0。 */
function zero(like: string): string {
  return (0).toFixed(scaleOf(like));
}
