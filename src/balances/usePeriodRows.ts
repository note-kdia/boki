import { useEffect, useState } from "react";

import { useLedger } from "../ledger/ledgerContext";
import type { LedgerSnapshot } from "../ledger/worker/protocol";
import {
  balanceQuery,
  readAccountAmounts,
  type AccountAmounts,
} from "./balanceQuery";
import type { DateRange } from "./monthRange";

/**
 * いくつかの期間の増減を、期間ごとに BQL から採る。
 *
 * 損益計算書の予測で、予算枠ごとの範囲の実績を引くのに使う。表示期間の集計
 * (`useStatementRows`) とは別に問う。
 *
 * 台帳が組み直されたら問い直し、遅れて届いた応答は捨てる。期間が変わってから
 * 新しい答えが届くまでは、前の期間の答えを返さない。
 */

export type PeriodRows = {
  /** まだ届いていなければ undefined。 */
  rowsIn?: (period: DateRange) => AccountAmounts[];
  /** 問い合わせそのものが通らなかったときだけ。 */
  failure?: string;
};

export function usePeriodRows(
  snapshot: LedgerSnapshot,
  periods: readonly DateRange[],
): PeriodRows {
  const { query } = useLedger();

  const [result, setResult] = useState<
    { key: string; rows: Map<string, AccountAmounts[]> } | undefined
  >(undefined);
  const [failure, setFailure] = useState<string | undefined>(undefined);

  const key = periods.map(periodKey).join("|");
  useEffect(() => {
    let cancelled = false;

    const load = async () => {
      const answers = await Promise.all(
        periods.map((period) => query(balanceQuery(period))),
      );
      if (cancelled) return;

      setResult({
        key,
        rows: new Map(
          answers.map((answer, index) => [
            periodKey(periods[index]),
            readAccountAmounts(answer),
          ]),
        ),
      });
      setFailure(undefined);
    };

    load().catch((error: unknown) => {
      if (!cancelled) setFailure(describe(error));
    });

    return () => {
      cancelled = true;
    };
    // periods は key と同じものを表す。配列の同一性では毎回問い直してしまう
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, snapshot, key]);

  if (result === undefined || result.key !== key) return { failure };

  const { rows } = result;
  return {
    rowsIn: (period) => {
      const found = rows.get(periodKey(period));
      // 問うていない期間を引くのは boki の不具合。空の実績で黙って数字を出さない
      if (found === undefined) {
        throw new Error(`Period was not queried: ${periodKey(period)}`);
      }
      return found;
    },
    failure,
  };
}

function periodKey({ from, to }: DateRange): string {
  return `${from}/${to}`;
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
