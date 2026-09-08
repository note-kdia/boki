import { add, isPositive, negate, scaleOf } from "../journal/amounts";
import type { DateRange } from "../balances/monthRange";
import type { AmountValue } from "../ledger/rustledger";
import { overlap } from "./days";
import type { Expectation } from "./expectations";
import { massIn } from "./mass";

/**
 * 期待を実績と突き合わせる。
 *
 * 実績は期待を食い、食い残しが未来の予測になる。旅行の枠が 50,000 で 30,000 を
 * 使っていれば、予測は 50,000 のまま (残りの 20,000 も使う前提)。42,000 を使って
 * 旅行が終わっていれば、予測は 42,000。詳しくは `plans/budget_forecast.md`。
 *
 * どの期間で測るかは呼ぶ側が決める。予算の画面は枠自身の期間を渡し、損益計算書は
 * 表示している期間を渡す。期間が枠を割るときは、期待の側が日割りで切られる。
 *
 * 実績は、期間と部分木で当てたものを受け取る。どう集めるかは呼ぶ側の話
 * (BQL と勘定科目ツリー) で、ここは数字だけを見る。
 */

/** 一つの通貨についての、期待と実績。 */
export type Measured = {
  currency: string;
  /** 枠そのもの。期間で切る前の、範囲ぜんぶの金額。 */
  frame: string;
  /** 測る期間に乗る期待。 */
  expected: string;
  /** 測る期間に入る実績。 */
  actual: string;
  /** 使い残し。枠がもう生きていなければ 0。 */
  remaining: string;
  /** 実績 + 残り。 */
  projected: string;
};

export type Measurement = {
  expectation: Expectation;
  /** 通貨ごとに一つ。期待にある通貨と、実績にある通貨の両方を並べる。 */
  amounts: Measured[];
};

export function measure(
  expectation: Expectation,
  window: DateRange,
  actual: readonly AmountValue[],
  today: string,
): Measurement {
  const range = { from: expectation.from, to: expectation.to };
  // 今日以降にまだ枠が生きていて、測る期間がそこに重なるか。過ぎた枠にも、
  // 過ぎた期間を見ているときにも、使い残しは立たない
  const alive = overlap(window, {
    from: today > range.from ? today : range.from,
    to: range.to,
  });

  return {
    expectation,
    amounts: currenciesOf(expectation, actual).map((currency) => {
      const frame = expectation.amounts.find(
        (amount) => amount.currency === currency,
      )?.number;
      const spent =
        actual.find((amount) => amount.currency === currency)?.number ??
        zero(frame ?? "0");

      const expected =
        frame === undefined ? zero(spent) : massIn(range, frame, window);
      const unspent = add(expected, negate(spent));
      const remaining =
        alive !== undefined && isPositive(unspent) ? unspent : zero(unspent);

      return {
        currency,
        frame: frame ?? zero(spent),
        expected,
        actual: spent,
        remaining,
        projected: add(spent, remaining),
      };
    }),
  };
}

/** 期待と実績に出てくる通貨。並びは期待が先で、最初に現れた順。 */
function currenciesOf(
  expectation: Expectation,
  actual: readonly AmountValue[],
): string[] {
  const currencies = expectation.amounts.map((amount) => amount.currency);
  for (const { currency } of actual) {
    if (!currencies.includes(currency)) currencies.push(currency);
  }
  return currencies;
}

/** 見本と同じ桁の 0。台帳に書いた桁を、引き算の前後で落とさない。 */
function zero(like: string): string {
  return (0).toFixed(scaleOf(like));
}
