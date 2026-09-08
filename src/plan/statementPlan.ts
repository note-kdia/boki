import type { AccountAmounts } from "../balances/balanceQuery";
import { flatten, toAccountTree } from "../balances/accountTree";
import type { DateRange } from "../balances/monthRange";
import { signOf, type Statement } from "../balances/statement";
import {
  add,
  isPositive,
  isZero,
  negate,
  plainNumber,
  scaleOf,
  sumByCurrency,
} from "../journal/amounts";
import {
  accountTypeOf,
  isUnder,
  type AccountRoots,
} from "../ledger/accountRoots";
import type { AmountValue } from "../ledger/rustledger";
import { overlap } from "./days";
import type { Expectation } from "./expectations";
import { massIn } from "./mass";

/**
 * 損益計算書に並べる計画。
 *
 * 予算の画面が枠ごとに見るのに対し、こちらは勘定科目ごとに、表示している期間で
 * 見る。期間が枠を割れば期待は日割りで切られ、その期間に重なる枠だけが数に入る。
 *
 * 計画 = 実績 + 使い残し。使い残しは、まだ生きている枠の分までしか立たない。
 * 終わった枠の食べ残しは、もう出ていかないため。
 *
 * 符号は計算書に合わせて返す。費用も収入も正で並ぶ。
 */

export type PlanTotals = {
  /** 勘定科目ごとの、表示期間に乗る期待。 */
  expected: AccountAmounts[];
  /** 勘定科目ごとの使い残し。 */
  remaining: AccountAmounts[];
};

/** 一行に足す計画の桁。 */
export type PlanCell = {
  /** 実績 + 使い残し。部分木の合計。 */
  projected: AmountValue[];
  /** 実績 / 期待。期待が無ければ undefined。 */
  ratio?: number;
};

export function planTotals(
  expectations: readonly Expectation[],
  actuals: readonly AccountAmounts[],
  window: DateRange,
  today: string,
  roots: AccountRoots,
): PlanTotals {
  const inWindow = expectations.filter(
    (each) => overlap(window, rangeOf(each)) !== undefined,
  );
  const accounts = [...new Set(inWindow.map((each) => each.account))];

  const expected: AccountAmounts[] = [];
  const remaining: AccountAmounts[] = [];

  for (const account of accounts) {
    const sign = signOf(accountTypeOf(account, roots) ?? "expenses");
    const mine = inWindow.filter((each) => each.account === account);
    const total = massOf(mine, window);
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

    expected.push({ account, amounts: signed(total, sign) });
    remaining.push({
      account,
      amounts: signed(
        total.map(({ number, currency }) => ({
          number: clampToward(
            add(number, negate(numberOf(spent, currency, number))),
            numberOf(alive, currency, number),
          ),
          currency,
        })),
        sign,
      ),
    });
  }

  return { expected, remaining };
}

/**
 * 計算書の行ごとの計画。勘定科目ツリーに畳んでから、部分木の合計で出す。
 *
 * 実績は計算書の行がすでに持っているので、そこに使い残しを足すだけでよい。
 */
export function planCells(
  statement: Statement,
  totals: PlanTotals,
  roots: AccountRoots,
): Map<string, PlanCell> {
  const expected = totalsByAccount(totals.expected, roots);
  const remaining = totalsByAccount(totals.remaining, roots);
  const cells = new Map<string, PlanCell>();

  for (const node of statement.sections.flatMap((section) =>
    flatten(section.nodes),
  )) {
    const left = remaining.get(node.account) ?? [];
    const frame = expected.get(node.account);
    if (left.length === 0 && frame === undefined) continue;

    cells.set(node.account, {
      projected: sumByCurrency([...node.amounts, ...left]),
      ratio: ratioOf(node.amounts, frame),
    });
  }

  return cells;
}

/**
 * まだ来ていない計画を持つ勘定科目を、金額 0 の行として足す。
 *
 * 計算書の行は実績から作るので、これが無いと来月の家賃を書いてあっても行が
 * 立たず、計画の桁ごと出てこない。
 *
 * 立てるのは使い残しのあるものだけ。過ぎた期間では計画も実績と同じになるので、
 * 数字の入らない行が並ぶだけになる。実績のある勘定科目にも足さない。ツリーは
 * 同じ勘定科目の行を後から上書きするので、足すと実績が消える。
 */
export function plannedRows(
  totals: PlanTotals,
  actuals: readonly AccountAmounts[],
): AccountAmounts[] {
  return totals.remaining
    .filter(
      ({ account, amounts }) =>
        amounts.some((each) => !isZero(each.number)) &&
        !actuals.some((row) => row.account === account),
    )
    .map(({ account, amounts }) => ({
      account,
      amounts: amounts.map(({ number, currency }) => ({
        number: (0).toFixed(scaleOf(number)),
        currency,
      })),
    }));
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

/** 勘定科目ツリーに畳んで、部分木の合計を勘定科目から引けるようにする。 */
function totalsByAccount(
  rows: readonly AccountAmounts[],
  roots: AccountRoots,
): Map<string, AmountValue[]> {
  return new Map(
    flatten(toAccountTree(rows, roots)).map((node) => [
      node.account,
      node.amounts,
    ]),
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

function ratioOf(
  actual: readonly AmountValue[],
  expected: readonly AmountValue[] | undefined,
): number | undefined {
  const frame = expected?.[0];
  if (frame === undefined || isZero(frame.number)) return undefined;

  const spent = actual.find((each) => each.currency === frame.currency);
  const used = Number(plainNumber(spent?.number ?? "0"));
  return used / Number(plainNumber(frame.number));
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

function signed(amounts: AmountValue[], sign: 1 | -1): AmountValue[] {
  if (sign === 1) return amounts;
  return amounts.map(({ number, currency }) => ({
    number: negate(number),
    currency,
  }));
}

function rangeOf(expectation: Expectation): DateRange {
  return { from: expectation.from, to: expectation.to };
}
