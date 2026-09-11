import { useEffect, useMemo, useState } from "react";

import {
  balanceQuery,
  readAccountAmounts,
  type AccountAmounts,
} from "../balances/balanceQuery";
import { isPositive, sumByCurrency } from "../journal/amounts";
import { isUnder } from "../ledger/accountRoots";
import { useLedger } from "../ledger/ledgerContext";
import type { AmountValue, BeancountError } from "../ledger/rustledger";
import type { LedgerSnapshot } from "../ledger/worker/protocol";
import { measure, shareActuals, type Measured } from "./consume";
import { dailyOf, type Daily } from "./daily";
import {
  readExpectations,
  type Expectation,
  type IgnoredUntil,
} from "./expectations";
import { progressOf, type Progress } from "./progress";

/**
 * 予算の画面に並べる行。
 *
 * 枠は勘定科目ごとに期間を持つので、実績は期間ごとに問い直す。旅行の 3 日と
 * 今月の食費では見る範囲が違い、一つの問い合わせでは足りない。同じ期間の枠は
 * まとめて一度で採る。
 *
 * 測るのは枠自身の期間。損益計算書のように表示期間で切ることはしない
 * (`plans/budget_forecast.md`)。
 */

export type BudgetRow = {
  expectation: Expectation;
  /** 一つの通貨についての、枠と実績。 */
  measured: Measured;
  progress: Progress;
  /** 今日の一日分。今日が期間の外にある枠では undefined。 */
  daily?: Daily;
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
): BudgetRows {
  const { query } = useLedger();

  // 並べるのは期間のある費用の枠だけ。日付の決まった見込みは仕訳帳で見る。
  // 負で立つもの (収入の見込み、親を書き忘れた付け替え) は枠にしない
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
  // 今日の実績も一度だけ問う。今日を含む枠があるときだけ要る
  const needsToday = useMemo(
    () => frames.some((frame) => frame.from <= today && today <= frame.to),
    [frames, today],
  );
  const asked = useMemo(
    () => (needsToday ? [...periods, { from: today, to: today }] : periods),
    [periods, needsToday, today],
  );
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

    const todayRows = actuals.rows.get(periodKey({ from: today, to: today }));

    return periods.flatMap((period) => {
      const inPeriod = frames.filter(
        (frame) => periodKey(frame) === periodKey(period),
      );
      const spent = actuals.rows.get(periodKey(period)) ?? [];
      const shared = shareActuals(inPeriod, (account) =>
        subtreeTotal(spent, account),
      );
      // 今日の実績も、同じ期間の枠どうしで同じように分け合う
      const sharedToday = shareActuals(inPeriod, (account) =>
        subtreeTotal(todayRows ?? [], account),
      );

      return inPeriod.flatMap((expectation) =>
        measure(
          expectation,
          period,
          shared.get(expectation) ?? [],
          today,
        ).amounts.map((measured) => ({
          expectation,
          measured,
          progress: progressOf(measured, period, today),
          daily: dailyOf(
            measured,
            period,
            sharedToday.get(expectation) ?? [],
            today,
          ),
        })),
      );
    });
  }, [actuals, periods, frames, today]);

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

/** 枠の期間。同じ期間のものは一度の問い合わせで足りる。 */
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
