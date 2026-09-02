import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";

import { useLedger, type LedgerState } from "../ledger/ledgerContext";
import { useRayOptions } from "../ledger/useRayOptions";
import type { AmountValue, BeancountError } from "../ledger/rustledger";
import { groupDigits } from "../journal/amounts";
import { useMessages } from "../ui/useMessages";
import {
  combineByType,
  flatten,
  toAccountTree,
  type AccountNode,
} from "./accountTree";
import { balanceQuery, readAccountAmounts } from "./balanceQuery";

/**
 * 勘定科目ツリーと残高。貸借対照表と損益計算書にあたる画面。
 *
 * 根で数字の意味が変わる。資産・負債・純資産はその日までの残高、収入・費用は
 * その期間の増減。beancount 上でも両者はこの違いしかないので、一つのツリーに
 * 並べても読み違えない。
 *
 * 折り畳みは持たない。家計簿の勘定科目は数十で、開閉の状態を持つ意味がまだない。
 */

/** 台帳が読めているときの状態。 */
type ReadyLedger = Extract<LedgerState, { status: "ready" }>;

type Period = { from: string; to: string };

type Result = { tree: AccountNode[]; errors: BeancountError[] };

export function BalancesPage() {
  const { state } = useLedger();
  const m = useMessages();

  if (state.status === "loading") {
    return <p className="notice">{m.status.loading}</p>;
  }
  if (state.status === "failed") {
    return <p className="notice error">{state.message}</p>;
  }

  return <Balances ledger={state} />;
}

function Balances({ ledger }: { ledger: ReadyLedger }) {
  const { query } = useLedger();
  const { options } = useRayOptions();
  const m = useMessages();
  const [params, setParams] = useSearchParams();

  const { snapshot } = ledger;
  const period = readPeriod(params);
  const { from, to } = period;

  const [result, setResult] = useState<Result | undefined>(undefined);
  const [failure, setFailure] = useState<string | undefined>(undefined);

  useEffect(() => {
    let cancelled = false;

    const load = async () => {
      // 資産は to までの累計、収入と費用はその期間の増減
      const [cumulative, flow] = await Promise.all([
        query(balanceQuery({ to })),
        query(balanceQuery({ from, to })),
      ]);
      // 組み直しの最中に古い数字が残らないよう、遅れて届いた結果は捨てる
      if (cancelled) return;

      const roots = snapshot.accountRoots;
      setResult({
        tree: toAccountTree(
          combineByType(
            readAccountAmounts(cumulative),
            readAccountAmounts(flow),
            roots,
          ),
          roots,
        ),
        errors: [...cumulative.errors, ...flow.errors],
      });
      setFailure(undefined);
    };

    load().catch((error: unknown) => {
      if (!cancelled) setFailure(describe(error));
    });

    return () => {
      cancelled = true;
    };
  }, [query, snapshot, from, to]);

  const update = (key: "from" | "to", value: string) => {
    const next = new URLSearchParams(params);
    if (value === "") next.delete(key);
    else next.set(key, value);
    setParams(next, { replace: true });
  };

  const rows = result === undefined ? [] : flatten(result.tree);

  return (
    <>
      <form className="filters" onSubmit={(event) => event.preventDefault()}>
        <label>
          {m.balances.from}
          <input
            type="date"
            value={from}
            onChange={(event) => update("from", event.target.value)}
          />
        </label>
        <label>
          {m.balances.to}
          <input
            type="date"
            value={to}
            onChange={(event) => update("to", event.target.value)}
          />
        </label>
      </form>

      {failure !== undefined && (
        <p className="notice error" role="alert">
          {failure}
        </p>
      )}
      {result !== undefined && result.errors.length > 0 && (
        <ul className="notice error">
          {result.errors.map((error, index) => (
            <li key={index}>{error.message}</li>
          ))}
        </ul>
      )}

      {result === undefined ? (
        <p className="notice">{m.status.loading}</p>
      ) : rows.length === 0 ? (
        <p className="notice">{m.balances.empty}</p>
      ) : (
        <ol className="tree">
          {rows.map((node) => (
            <li key={node.account} className={`row tree-row depth-${node.depth}`}>
              <span
                className="cell-main"
                style={{ paddingLeft: `${node.depth * 1.2}rem` }}
              >
                {/* 集計から明細へ降りる。仕訳帳の絞り込みをそのまま使う */}
                <Link
                  to={`/journal?account=${encodeURIComponent(node.account)}&from=${from}&to=${to}`}
                >
                  {node.name}
                </Link>
              </span>
              <Units
                units={node.amounts}
                separator={options.thousandsSeparator}
              />
            </li>
          ))}
        </ol>
      )}
    </>
  );
}

function Units({
  units,
  separator,
}: {
  units: readonly AmountValue[];
  separator: string;
}) {
  return (
    <>
      <span className="cell-number">
        {units.map((amount) => (
          <span key={amount.currency} className="line">
            {groupDigits(amount.number, separator)}
          </span>
        ))}
      </span>
      <span className="cell-currency">
        {units.map((amount) => (
          <span key={amount.currency} className="line">
            {amount.currency}
          </span>
        ))}
      </span>
    </>
  );
}

/** 期間。書いていなければ今月。 */
function readPeriod(params: URLSearchParams): Period {
  const today = new Date();
  const year = today.getFullYear();
  const month = today.getMonth();

  return {
    from: params.get("from") ?? date(new Date(year, month, 1)),
    to: params.get("to") ?? date(new Date(year, month + 1, 0)),
  };
}

/** その土地の暦での `YYYY-MM-DD`。 */
function date(value: Date): string {
  return value.toLocaleDateString("sv-SE");
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
