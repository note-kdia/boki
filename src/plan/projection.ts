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
 * 予測として、実績に足す分。
 *
 * 見込みをただ足すと、計画と実績が二重に立つ。食費の枠 3 万を書いて 1 万使えば、
 * 足し算では 4 万になるが、出したいのは 3 万。使った 1 万は枠を食っているので、
 * これから出ていくのは残りの 2 万だけ。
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

/**
 * 実績を突き合わせる区間。勘定科目ごとに、枠の範囲を表示期間で切り、重なる
 * ものをつないだもの。
 *
 * 実績が食うのは、自分の範囲に入る枠だけ。10/24 の見込みを、10/03 の実績は
 * 食わない。月の枠とその中の日の見込みのように範囲が重なる枠は、一つの区間に
 * まとめて同じ実績で食わせる。別々に食わせると、一つの実績が二度食うことになる。
 */
type Span = {
  account: string;
  period: DateRange;
  expectations: Expectation[];
};

function spansOf(
  expectations: readonly Expectation[],
  window: DateRange,
): Span[] {
  const clipped = expectations.flatMap((expectation) => {
    const period = overlap(window, rangeOf(expectation));
    return period === undefined ? [] : [{ expectation, period }];
  });
  const accounts = [
    ...new Set(clipped.map(({ expectation }) => expectation.account)),
  ];

  return accounts.flatMap((account) => {
    const sorted = clipped
      .filter(({ expectation }) => expectation.account === account)
      .sort((a, b) => (a.period.from < b.period.from ? -1 : 1));

    const spans: Span[] = [];
    for (const { expectation, period } of sorted) {
      const last = spans.at(-1);
      if (last !== undefined && period.from <= last.period.to) {
        last.period = {
          from: last.period.from,
          to: period.to > last.period.to ? period.to : last.period.to,
        };
        last.expectations.push(expectation);
        continue;
      }
      spans.push({ account, period, expectations: [expectation] });
    }
    return spans;
  });
}

/** 実績を問う期間。`remainingRows` は、この期間ごとの実績を引く。 */
export function actualPeriods(
  expectations: readonly Expectation[],
  window: DateRange,
): DateRange[] {
  const periods = new Map<string, DateRange>();
  for (const { period } of spansOf(expectations, window)) {
    periods.set(periodKey(period), period);
  }
  return [...periods.values()];
}

function periodKey({ from, to }: DateRange): string {
  return `${from}/${to}`;
}

/** 勘定科目ごとの使い残し。何も残っていない勘定科目は返さない。 */
export function remainingRows(
  expectations: readonly Expectation[],
  actualsIn: (period: DateRange) => readonly AccountAmounts[],
  window: DateRange,
  today: string,
): AccountAmounts[] {
  const spans = spansOf(expectations, window);
  const accounts = [...new Set(spans.map((span) => span.account))];

  const rows: AccountAmounts[] = [];
  for (const account of accounts) {
    const amounts = sumByCurrency(
      spans
        .filter((span) => span.account === account)
        .flatMap((span) =>
          remainingIn(span, accounts, actualsIn, window, today),
        ),
    ).filter(({ number }) => !isZero(number));

    if (amounts.length > 0) rows.push({ account, amounts });
  }

  return rows;
}

/** 一つの区間の使い残し。区間に入る実績だけで食う。 */
function remainingIn(
  span: Span,
  accounts: readonly string[],
  actualsIn: (period: DateRange) => readonly AccountAmounts[],
  window: DateRange,
  today: string,
): AmountValue[] {
  const expected = massOf(span.expectations, window);
  // まだ生きている枠。今日以降が残っていて、表示期間がそこに重なるもの
  const alive = massOf(
    span.expectations.filter(
      (each) =>
        overlap(window, {
          from: today > each.from ? today : each.from,
          to: each.to,
        }) !== undefined,
    ),
    window,
  );
  const spent = ownActual(span.account, accounts, actualsIn(span.period));

  return expected.map(({ number, currency }) => ({
    number: clampToward(
      add(number, negate(numberOf(spent, currency, number))),
      numberOf(alive, currency, number),
    ),
    currency,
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
 * (`shareActuals`) を、区間の実績で行う。下の枠は、期間が同じでなくても
 * 表示期間にあれば分け合う。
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

/**
 * 実績に、これから足される分を足した行。
 *
 * 計算書の行は勘定科目ごとに一つなので、ここで合算しておく (勘定科目ツリーは
 * 同じ勘定科目の行を後から上書きするので、並べて渡すと実績が消える)。計画だけ
 * があって実績の無い勘定科目 — 来月の家賃 — も、これで行が立つ。
 */
export function projectedRows(
  actuals: readonly AccountAmounts[],
  remaining: readonly AccountAmounts[],
): AccountAmounts[] {
  const rows = new Map<string, AmountValue[]>();
  for (const row of [...actuals, ...remaining]) {
    rows.set(row.account, [...(rows.get(row.account) ?? []), ...row.amounts]);
  }

  return [...rows].map(([account, amounts]) => ({
    account,
    amounts: sumByCurrency(amounts),
  }));
}

/**
 * 二つの行の差 (左 − 右)。
 *
 * 貸借対照表の見込み分は、見込みを含めた残高と実績の残高の差で出す。あちらが
 * 出すのは将来の残高なので、枠を食う話ではなく、見込みの取引をそのまま足した
 * ものになる。
 */
export function differenceRows(
  left: readonly AccountAmounts[],
  right: readonly AccountAmounts[],
): AccountAmounts[] {
  const rows = new Map<string, AmountValue[]>();
  for (const row of left) rows.set(row.account, [...row.amounts]);
  for (const row of right) {
    rows.set(row.account, [
      ...(rows.get(row.account) ?? []),
      ...row.amounts.map(({ number, currency }) => ({
        number: negate(number),
        currency,
      })),
    ]);
  }

  return [...rows]
    .map(([account, amounts]) => ({
      account,
      amounts: sumByCurrency(amounts).filter((each) => !isZero(each.number)),
    }))
    .filter((row) => row.amounts.length > 0);
}
