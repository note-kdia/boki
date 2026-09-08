import type { AccountAmounts } from "../balances/balanceQuery";
import type { DateRange } from "../balances/monthRange";
import {
  add,
  isPositive,
  isZero,
  negate,
  scaleOf,
  sumByCurrency,
} from "../journal/amounts";
import { isUnder } from "../ledger/accountRoots";
import type { AmountValue } from "../ledger/rustledger";
import { overlap } from "./days";
import type { Expectation } from "./expectations";
import { massIn } from "./mass";

/**
 * 実績に使い残しを足した、予測の行。
 *
 * 見込みをただ足すと、計画と実績が二重に立つ。食費の枠 3 万を書いて 1 万使えば、
 * 足し算では 4 万になるが、出したいのは 3 万。使った 1 万は枠を食っているので、
 * 残っているのは 2 万だけ。
 *
 *     予測 = 実績 + 使い残し
 *
 * 表示期間で測る。期間が枠を割れば期待は日割りで切られ、その期間に重なる枠だけが
 * 数に入る。3 日で 30,000 の旅行を 2 日目までで見れば 20,000。
 *
 * 使い残しは、まだ生きている枠の分までしか立たない。終わった枠の食べ残しは、
 * もう出ていかないため。
 *
 * 符号は台帳のまま返す。計算書の向きに直すのは読む側 (`incomeStatement`)。
 */

export function projectedRows(
  expectations: readonly Expectation[],
  actuals: readonly AccountAmounts[],
  window: DateRange,
  today: string,
): AccountAmounts[] {
  const remaining = remainingRows(expectations, actuals, window, today);
  const rows = new Map<string, AmountValue[]>(
    actuals.map((row) => [row.account, [...row.amounts]]),
  );

  for (const row of remaining) {
    rows.set(row.account, [...(rows.get(row.account) ?? []), ...row.amounts]);
  }

  return [...rows].map(([account, amounts]) => ({
    account,
    amounts: sumByCurrency(amounts),
  }));
}

/** 勘定科目ごとの使い残し。何も残っていない勘定科目は返さない。 */
function remainingRows(
  expectations: readonly Expectation[],
  actuals: readonly AccountAmounts[],
  window: DateRange,
  today: string,
): AccountAmounts[] {
  const inWindow = expectations.filter(
    (each) => overlap(window, rangeOf(each)) !== undefined,
  );
  const accounts = [...new Set(inWindow.map((each) => each.account))];

  const rows: AccountAmounts[] = [];
  for (const account of accounts) {
    const mine = inWindow.filter((each) => each.account === account);
    const expected = massOf(mine, window);
    // まだ生きている枠。今日以降が残っていて、表示期間がそこに重なるもの
    const alive = massOf(
      mine.filter(
        (each) =>
          overlap(window, {
            from: today > each.from ? today : each.from,
            to: each.to,
          }) !== undefined,
      ),
      window,
    );
    const spent = ownActual(account, accounts, actuals);

    const amounts = expected
      .map(({ number, currency }) => ({
        number: clampToward(
          add(number, negate(numberOf(spent, currency, number))),
          numberOf(alive, currency, number),
        ),
        currency,
      }))
      .filter(({ number }) => !isZero(number));

    if (amounts.length > 0) rows.push({ account, amounts });
  }

  return rows;
}

/** その勘定科目の枠が、表示期間に乗せる分。通貨ごと。 */
function massOf(
  expectations: readonly Expectation[],
  window: DateRange,
): AmountValue[] {
  return sumByCurrency(
    expectations.flatMap((each) =>
      each.amounts.map(({ number, currency }) => ({
        number: massIn(rangeOf(each), number, window),
        currency,
      })),
    ),
  );
}

/**
 * その勘定科目の枠に当たる実績。
 *
 * 枠は部分木に及ぶが、下にも枠があればそちらのもの。予算の画面と同じ分け方
 * (`shareActuals`) を、期間ではなく表示期間ぜんぶで行う。
 */
function ownActual(
  account: string,
  accounts: readonly string[],
  actuals: readonly AccountAmounts[],
): AmountValue[] {
  const inner = accounts.filter(
    (other) =>
      isInside(other, account) &&
      !accounts.some(
        (middle) => isInside(middle, account) && isInside(other, middle),
      ),
  );

  return sumByCurrency([
    ...subtreeTotal(actuals, account),
    ...inner
      .flatMap((each) => subtreeTotal(actuals, each))
      .map(({ number, currency }) => ({ number: negate(number), currency })),
  ]);
}

function isInside(inner: string, outer: string): boolean {
  return inner !== outer && isUnder(inner, outer);
}

function subtreeTotal(
  actuals: readonly AccountAmounts[],
  account: string,
): AmountValue[] {
  return sumByCurrency(
    actuals
      .filter((row) => isUnder(row.account, account))
      .flatMap((row) => row.amounts),
  );
}

/** 使い残し。0 と、まだ生きている枠のあいだに収める。 */
function clampToward(unspent: string, alive: string): string {
  const none = (0).toFixed(scaleOf(unspent));
  if (isZero(alive)) return none;

  if (isPositive(alive)) {
    if (!isPositive(unspent)) return none;
    return isPositive(add(unspent, negate(alive))) ? alive : unspent;
  }
  // 収入の見込みは負で立つ。向きが逆なだけで、収める先は同じ
  if (!isPositive(negate(unspent))) return none;
  return isPositive(add(unspent, negate(alive))) ? unspent : alive;
}

function numberOf(
  amounts: readonly AmountValue[],
  currency: string,
  like: string,
): string {
  return (
    amounts.find((each) => each.currency === currency)?.number ??
    (0).toFixed(scaleOf(like))
  );
}

function rangeOf(expectation: Expectation): DateRange {
  return { from: expectation.from, to: expectation.to };
}
