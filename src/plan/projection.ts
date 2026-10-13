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
 * 見込みと実績を単純に合算すると、同じ支出が計画と実績の両方で計上される。
 * 食費の予算枠 3 万に対して 1 万を支出済みなら、合算は 4 万だが、求めたいのは
 * 3 万。支出済みの 1 万は予算枠 3 万の一部なので、今後の支出は残りの 2 万。
 *
 *     予測 = 実績 + 使い残し
 *
 * 表示期間で測る。期間が予算枠を割れば期待は日割りで切られ、その期間に重なる
 * 予算枠だけが数に入る。3 日で 30,000 の旅行を 2 日目までで見れば 20,000。
 *
 * 使い残し (予算枠の額 − 実績額) は、0 から予算枠の額までの範囲に収める。
 * 実績が予算枠を超えても、負の使い残しは計上しない。
 *
 * 符号は台帳のまま返す。計算書の向きに直すのは読む側 (`incomeStatement`)。
 */

/**
 * 実績を突き合わせる区間。勘定科目ごとに、予算枠の範囲を表示期間で切り、重なる
 * ものをつないだもの。
 *
 * 実績を差し引く対象は、その実績の日付を範囲に含む予算枠だけ。10/03 の実績は
 * 10/24 の見込みから差し引かない。月の予算枠とその中の日の見込みのように範囲が
 * 重なる予算枠は一つの区間にまとめ、区間内の実績の合計を、区間内の予算枠の合計
 * から一度だけ差し引く。予算枠ごとに差し引くと、同じ実績を二度差し引くことになる。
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
): AccountAmounts[] {
  const spans = spansOf(expectations, window);
  const accounts = [...new Set(spans.map((span) => span.account))];

  const rows: AccountAmounts[] = [];
  for (const account of accounts) {
    const amounts = sumByCurrency(
      spans
        .filter((span) => span.account === account)
        .flatMap((span) =>
          remainingIn(span, accounts, actualsIn, window),
        ),
    ).filter(({ number }) => !isZero(number));

    if (amounts.length > 0) rows.push({ account, amounts });
  }

  return rows;
}

/** 一つの区間の使い残し。区間内の予算枠の合計から、区間内の実績の合計を差し引く。 */
function remainingIn(
  span: Span,
  accounts: readonly string[],
  actualsIn: (period: DateRange) => readonly AccountAmounts[],
  window: DateRange,
): AmountValue[] {
  const expected = massOf(span.expectations, window);
  const spent = ownActual(span.account, accounts, actualsIn(span.period));

  return expected.map(({ number, currency }) => ({
    number: clampToward(
      add(number, negate(numberOf(spent, currency, number))),
      number,
    ),
    currency,
  }));
}

/** その勘定科目の予算枠のうち、表示期間に割り当てる額。通貨ごと。 */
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
 * その勘定科目の予算枠から差し引く実績。
 *
 * 予算枠は部分木に及ぶが、下の勘定科目にも予算枠があれば、その実績は下の
 * 予算枠から差し引く。予算の画面と同じ分け方 (`shareActuals`) を、区間の実績で
 * 行う。下の予算枠は、期間が同じでなくても表示期間にあれば分け合う。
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

/** 使い残し。0 と予算枠の額のあいだに収める。 */
function clampToward(unspent: string, expected: string): string {
  const none = (0).toFixed(scaleOf(unspent));
  if (isZero(expected)) return none;

  if (isPositive(expected)) {
    if (!isPositive(unspent)) return none;
    return isPositive(add(unspent, negate(expected))) ? expected : unspent;
  }
  // 収入の見込みは台帳の符号で負の額になる。範囲の向きが逆になるだけで、収め方は同じ
  if (!isPositive(negate(unspent))) return none;
  return isPositive(add(unspent, negate(expected))) ? unspent : expected;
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
 * があって実績の無い勘定科目 — 来月の家賃 — も、これで行として出力される。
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
 * 出すのは将来の残高なので、予算枠から実績を差し引くのではなく、見込みの取引を
 * そのまま足したものになる。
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
