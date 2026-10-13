import { useEffect, useMemo, useState } from "react";

import {
  balanceQuery,
  readAccountAmounts,
  type AccountAmounts,
} from "../balances/balanceQuery";
import { isPositive, scaleOf, sumByCurrency } from "../journal/amounts";
import { isUnder } from "../ledger/accountRoots";
import { useLedger } from "../ledger/ledgerContext";
import type { AmountValue, BeancountError } from "../ledger/rustledger";
import type { LedgerSnapshot } from "../ledger/worker/protocol";
import { measure, shareActuals } from "./consume";
import {
  readExpectations,
  type Expectation,
  type IgnoredUntil,
} from "./expectations";
import {
  measureUnit,
  MONDAY,
  UNIT_NAMES,
  unitQueries,
  type UnitMeasure,
  type UnitName,
  type Weekday,
} from "./units";

/**
 * 予算の画面に並べる行。
 *
 * 予算枠は勘定科目ごとに期間を持つので、実績は期間ごとに問い直す。旅行の 3 日と
 * 今月の食費では見る範囲が違い、一つの問い合わせでは足りない。同じ期間の予算枠は
 * まとめて一度で採る。
 *
 * 測るのは日・週・月の単位 (`units.ts`)。単位ごとに、区間の前までと、区間の
 * 頭から今日までの実績を問う。損益計算書のように表示期間で切ることはしない
 * (`plans/budget_forecast.md`)。
 */

export type BudgetRow = {
  expectation: Expectation;
  /** 行は通貨ごとに一つ。 */
  currency: string;
  /** 今日・今週・今月。予算枠の範囲に重ならない単位は持たない。 */
  units: Partial<Record<UnitName, UnitMeasure>>;
};

export type BudgetRows = {
  /** まだ届いていなければ undefined。 */
  rows?: BudgetRow[];
  /** 効かせられなかった `until:`。 */
  ignored: IgnoredUntil[];
  /** 台帳自体の誤り。数字は出したうえで併せて見せる。 */
  errors: BeancountError[];
  /** 問い合わせそのものが通らなかったときだけ。 */
  failure?: string;
};

export function useBudgetRows(
  snapshot: LedgerSnapshot,
  today: string,
  weekStart: Weekday = MONDAY,
): BudgetRows {
  const { query } = useLedger();

  // 並べるのは期間のある費用の予算枠だけ。日付の決まった見込みは仕訳帳で見る。
  // 負の額のもの (収入の見込み、親を書き忘れた付け替え) は予算枠にしない
  const { frames, ignored } = useMemo(() => {
    const view = readExpectations(snapshot.directives);
    return {
      frames: view.expectations.filter(
        (each) =>
          each.from !== each.to &&
          isUnder(each.account, snapshot.accountRoots.expenses) &&
          each.amounts.some((amount) => isPositive(amount.number)),
      ),
      ignored: view.ignored,
    };
  }, [snapshot]);

  const periods = useMemo(() => distinctPeriods(frames), [frames]);
  // 日・週・月を測るのに要る期間。予算枠の期間ごとに決まる
  const unitPlans = useMemo(
    () =>
      new Map(
        periods.map((period) => [
          periodKey(period),
          unitQueries(period, today, weekStart),
        ]),
      ),
    [periods, today, weekStart],
  );
  const asked = useMemo(() => {
    const all = new Map<string, { from: string; to: string }>();
    const ask = (period: { from: string; to: string } | undefined) => {
      if (period !== undefined) all.set(periodKey(period), period);
    };
    // 予算枠の期間ぜんぶの実績も問う。実績にだけある通貨の行も出すため
    periods.forEach(ask);
    for (const plan of unitPlans.values()) {
      for (const query of Object.values(plan)) {
        ask(query.before);
        ask(query.upToToday);
      }
    }
    return [...all.values()];
  }, [periods, unitPlans]);
  const [actuals, setActuals] = useState<
    | { rows: Map<string, AccountAmounts[]>; errors: BeancountError[] }
    | undefined
  >(undefined);
  const [failure, setFailure] = useState<string | undefined>(undefined);

  // 期間ごとに一度ずつ問う。台帳が組み直されたら問い直し、遅れて届いた応答は捨てる
  const key = asked.map(periodKey).join("|");
  useEffect(() => {
    let cancelled = false;

    const load = async () => {
      const answers = await Promise.all(
        asked.map((period) => query(balanceQuery(period))),
      );
      if (cancelled) return;

      setActuals({
        rows: new Map(
          answers.map((answer, index) => [
            periodKey(asked[index]),
            readAccountAmounts(answer),
          ]),
        ),
        errors: answers.flatMap((answer) => answer.errors),
      });
      setFailure(undefined);
    };

    load().catch((error: unknown) => {
      if (!cancelled) setFailure(describe(error));
    });

    return () => {
      cancelled = true;
    };
    // asked は key と同じものを表す。配列の同一性では毎回問い直してしまう
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, snapshot, key]);

  const rows = useMemo(() => {
    if (actuals === undefined) return undefined;

    return periods.flatMap((period) => {
      const inPeriod = frames.filter(
        (frame) => periodKey(frame) === periodKey(period),
      );
      // 同じ期間の予算枠どうしで実績を分け合う。問うていない期間 (区間が予算枠の
      // 頭から始まる、まだ来ていない) は実績 0
      const sharedIn = (asked: { from: string; to: string } | undefined) => {
        if (asked === undefined) return undefined;
        const found = actuals.rows.get(periodKey(asked)) ?? [];
        return shareActuals(inPeriod, (account) =>
          subtreeTotal(found, account),
        );
      };
      const whole = sharedIn(period);
      const plan = unitPlans.get(periodKey(period)) ?? {};
      const unitActuals = UNIT_NAMES.flatMap((name) => {
        const asked = plan[name];
        if (asked === undefined) return [];
        return [
          {
            name,
            period: asked.period,
            before: sharedIn(asked.before),
            upToToday: sharedIn(asked.upToToday),
          },
        ];
      });

      return inPeriod.flatMap((expectation) =>
        // 通貨は予算枠にあるものと、実績にだけあるものの両方
        measure(expectation, period, whole?.get(expectation) ?? [], today)
          .amounts.map(({ currency, frame }) => {
            const numberIn = (
              shared: Map<Expectation, AmountValue[]> | undefined,
            ) =>
              shared
                ?.get(expectation)
                ?.find((each) => each.currency === currency)?.number ??
              (0).toFixed(scaleOf(frame));

            return {
              expectation,
              currency,
              units: Object.fromEntries(
                unitActuals.map(({ name, period: unit, before, upToToday }) => [
                  name,
                  measureUnit({
                    name,
                    period: unit,
                    range: period,
                    frame,
                    spentBefore: numberIn(before),
                    spent: numberIn(upToToday),
                    today,
                  }),
                ]),
              ),
            };
          }),
      );
    });
  }, [actuals, periods, frames, today, unitPlans]);

  return { rows, ignored, errors: actuals?.errors ?? [], failure };
}

/** その勘定科目と、その下ぜんぶの実績。 */
function subtreeTotal(
  rows: readonly AccountAmounts[],
  account: string,
): AmountValue[] {
  return sumByCurrency(
    rows
      .filter((row) => isUnder(row.account, account))
      .flatMap((row) => row.amounts),
  );
}

/** 予算枠の期間。同じ期間のものは一度の問い合わせで足りる。 */
function distinctPeriods(
  frames: readonly Expectation[],
): { from: string; to: string }[] {
  const periods = new Map<string, { from: string; to: string }>();
  for (const { from, to } of frames) {
    periods.set(periodKey({ from, to }), { from, to });
  }
  return [...periods.values()];
}

function periodKey({ from, to }: { from: string; to: string }): string {
  return `${from}/${to}`;
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
