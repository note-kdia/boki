import { useEffect, useState } from "react";

import { useLedger } from "../ledger/ledgerContext";
import type { BeancountError } from "../ledger/rustledger";
import type { LedgerSnapshot } from "../ledger/worker/protocol";
import { balanceQuery, readAccountAmounts, type AccountAmounts } from "./balanceQuery";

/**
 * 期間 (または時点) の集計を BQL から採る。
 *
 * 台帳が組み直されたら問い直し、遅れて届いた応答は捨てる。組み直しの最中に
 * 前の台帳の数字が画面に残らないようにするため。
 *
 * `from` を省くと `to` までの累計 (貸借対照表)、渡すとその期間の増減
 * (損益計算書) になる。どちらを採るかは呼ぶ側が決める。日付そのものも任意で、
 * 省いた側は台帳の端まで採る。
 */

export type StatementRows = {
  /** まだ届いていなければ undefined。 */
  rows?: AccountAmounts[];
  /** 台帳自体の誤り。数字は出したうえで併せて見せる。 */
  errors: BeancountError[];
  /** 問い合わせそのものが通らなかったときだけ。 */
  failure?: string;
};

export function useStatementRows(
  snapshot: LedgerSnapshot,
  range: { from?: string; to?: string; includeForecast?: boolean },
): StatementRows {
  const { query } = useLedger();
  const { from, to, includeForecast } = range;

  const [result, setResult] = useState<
    { rows: AccountAmounts[]; errors: BeancountError[] } | undefined
  >(undefined);
  const [failure, setFailure] = useState<string | undefined>(undefined);

  useEffect(() => {
    let cancelled = false;

    const load = async () => {
      const answer = await query(balanceQuery({ from, to, includeForecast }));
      if (cancelled) return;

      setResult({ rows: readAccountAmounts(answer), errors: answer.errors });
      setFailure(undefined);
    };

    load().catch((error: unknown) => {
      if (!cancelled) setFailure(describe(error));
    });

    return () => {
      cancelled = true;
    };
  }, [query, snapshot, from, to, includeForecast]);

  return { rows: result?.rows, errors: result?.errors ?? [], failure };
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
