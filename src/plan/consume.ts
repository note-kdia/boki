import {
  add,
  isPositive,
  negate,
  scaleOf,
  sumByCurrency,
} from "../journal/amounts";
import type { DateRange } from "../balances/monthRange";
import { isUnder } from "../ledger/accountRoots";
import type { AmountValue } from "../ledger/rustledger";
import { overlap } from "./days";
import type { Expectation } from "./expectations";
import { massIn } from "./mass";

/**
 * 期待を実績と突き合わせる。
 *
 * 実績を期待から差し引き、使い残しを未来の予測に含める。旅行の予算枠が 50,000
 * で 30,000 を使っていれば、予測は 50,000 のまま (残りの 20,000 も使う前提)。42,000 を使って
 * 旅行が終わっていれば、予測は 42,000。詳しくは `plans/budget_forecast.md`。
 *
 * 符号は台帳のまま。費用の期待は正、収入の期待は負の額で、使い残しはその向きに
 * 残る。計算書の向きに直すのは読む側の仕事。
 *
 * どの期間で測るかは呼ぶ側が決める。予算の画面は予算枠自身の期間を渡し、損益計算書は
 * 表示している期間を渡す。期間が予算枠を割るときは、期待の側が日割りで切られる。
 *
 * 実績は、期間と部分木で当てたものを受け取る。どう集めるかは呼ぶ側の話
 * (BQL と勘定科目ツリー) で、ここは数字だけを見る。
 */

/** 一つの通貨についての、期待と実績。 */
export type Measured = {
  currency: string;
  /** 予算枠そのもの。期間で切る前の、範囲ぜんぶの金額。 */
  frame: string;
  /** 測る期間に乗る期待。 */
  expected: string;
  /** 測る期間に入る実績。 */
  actual: string;
  /** 使い残し。予算枠の期間がもう終わっていれば 0。 */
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
  // 予算枠の期間が今日以降にも残っていて、測る期間がそこに重なるか。終わった
  // 予算枠にも、過ぎた期間を見ているときにも、使い残しは計上しない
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
        alive !== undefined && frame !== undefined && toCome(unspent, frame)
          ? unspent
          : zero(unspent);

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

/**
 * まだ来ていない分か。
 *
 * 費用の予算枠は正の額、収入の見込みは負の額。使い残しは予算枠と同じ向きに残る。
 */
function toCome(unspent: string, frame: string): boolean {
  return isPositive(frame) ? isPositive(unspent) : isPositive(negate(unspent));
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

/**
 * 同じ期間の期待どうしで、実績を分け合う。
 *
 * 予算枠は部分木に及ぶので、`Expenses:Trip` の予算枠からは `Expenses:Trip:Food`
 * の実績も差し引く。ただし `Expenses:Trip:Transport` にも予算枠が書いてあれば、
 * その実績は `Expenses:Trip:Transport` の予算枠から差し引き、親の予算枠からは
 * 残りの実績だけを差し引く。予算枠を 50,000 と 20,000 に分けて書いたのに、
 * 交通費の実績が両方から差し引かれないようにするため。
 *
 * 分け合うのは期間が同じ予算枠どうしだけ。期間の違う予算枠は別の計画なので、
 * 勘定科目が重なっていても互いの実績を取らない。
 */
export function shareActuals(
  expectations: readonly Expectation[],
  subtreeOf: (account: string) => readonly AmountValue[],
): Map<Expectation, AmountValue[]> {
  const shared = new Map<Expectation, AmountValue[]>();

  for (const expectation of expectations) {
    // 自分の下にある予算枠のうち、あいだに別の予算枠が挟まっていないものだけを引く。
    // 孫まで引くと、子が引いた分をもう一度引くことになる
    const inner = expectations.filter(
      (other) =>
        isInside(other, expectation) &&
        !expectations.some(
          (middle) =>
            isInside(middle, expectation) && isInside(other, middle),
        ),
    );

    shared.set(
      expectation,
      sumByCurrency([
        ...subtreeOf(expectation.account),
        ...inner
          .flatMap((each) => subtreeOf(each.account))
          .map(({ number, currency }) => ({
            number: negate(number),
            currency,
          })),
      ]),
    );
  }

  return shared;
}

/** 同じ期間で、より深いところに書かれた予算枠か。 */
function isInside(inner: Expectation, outer: Expectation): boolean {
  return (
    inner.from === outer.from &&
    inner.to === outer.to &&
    inner.account !== outer.account &&
    isUnder(inner.account, outer.account)
  );
}
