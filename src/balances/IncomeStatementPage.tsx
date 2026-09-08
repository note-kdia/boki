import { useMemo } from "react";

import { sumByCurrency, groupDigits, negate } from "../journal/amounts";
import type { AccountType } from "../ledger/accountRoots";
import type { AmountValue } from "../ledger/rustledger";
import { useLedger, type LedgerState } from "../ledger/ledgerContext";
import { readExpectations } from "../plan/expectations";
import { planCells, plannedRows, planTotals } from "../plan/statementPlan";
import { useBokiOptions } from "../ledger/useBokiOptions";
import { useMessages } from "../ui/useMessages";
import { useRememberedParams } from "../ui/useRememberedParams";
import { NetRow, StatementTable } from "./StatementTable";
import { StatementNotices } from "./statementView";
import { isoDate, monthRange } from "./monthRange";
import { incomeStatement } from "./statement";
import { useStatementRows } from "./useStatementRows";

/**
 * 損益計算書。その期間にいくら入って、いくら出ていったか。
 *
 * 時点ではなく期間なので、欄は `from` と `to`。どちらも既定では空にして、
 * 台帳の全部を見せる。こちらが今月などを決め打ちにすると、それ以外の期間を
 * 見にきた人が、まず条件を消すところから始めることになる。
 *
 * 期間は URL に置き、前回のものを覚えておく (`useRememberedParams`)。他の画面へ
 * 行って戻っても、見ていた期間のままになる。
 *
 * 符号は計算書の作法に合わせ、収入も正で出す。締めの一行は 収入 − 費用。
 *
 * 実績の隣に計画を置く (`plans/budget_forecast.md`)。計画は 実績 + 使い残しで、
 * 見込みの取引と `until:` を書いた枠の両方から出る。実績に見込みを混ぜた一つの
 * 数字にはしない。混ざったことが読めなくなるため。
 */

/** 前回の期間。URL のクエリ文字列をそのまま覚える。 */
const PERIOD_KEY = "boki.incomeStatement.period";

type ReadyLedger = Extract<LedgerState, { status: "ready" }>;

export function IncomeStatementPage() {
  const { state } = useLedger();
  const m = useMessages();

  if (state.status === "loading") {
    return <p className="notice">{m.status.loading}</p>;
  }
  if (state.status === "failed") {
    return <p className="notice error">{state.message}</p>;
  }

  return <IncomeStatement ledger={state} />;
}

function IncomeStatement({ ledger }: { ledger: ReadyLedger }) {
  const { options } = useBokiOptions();
  const m = useMessages();
  const [params, setParams] = useRememberedParams(PERIOD_KEY);

  const from = params.get("from") ?? "";
  const to = params.get("to") ?? "";
  const { rows, errors, failure } = useStatementRows(ledger.snapshot, {
    from: from === "" ? undefined : from,
    to: to === "" ? undefined : to,
  });
  // 金額の桁はメイン通貨とその他に分ける。書かれていない台帳では全部がその他に入る
  const mainCurrency = ledger.snapshot.options.operating_currencies[0];
  const roots = ledger.snapshot.accountRoots;

  const expectations = useMemo(
    () => readExpectations(ledger.snapshot.directives).expectations,
    [ledger.snapshot],
  );
  // 期間を空にしたときは台帳の端まで。枠は自分の範囲の外には乗らないので、
  // 端を広く取っておけば全部が入る
  const today = isoDate(new Date());
  const totals =
    rows === undefined
      ? undefined
      : planTotals(
          expectations,
          rows,
          {
            from: from === "" ? "0001-01-01" : from,
            to: to === "" ? "9999-12-31" : to,
          },
          today,
          roots,
        );
  // 計画だけがある勘定科目も行として立てる。来月の家賃は実績がまだ無い
  const statement =
    rows === undefined || totals === undefined
      ? undefined
      : incomeStatement([...rows, ...plannedRows(totals, rows)], roots);
  const cells =
    statement === undefined || totals === undefined
      ? undefined
      : planCells(statement, totals, roots);

  /** メイン通貨の数字だけを出す。計画の桁は一つなので、その他の通貨は入れない。 */
  const mainNumber = (amounts: readonly AmountValue[]) => {
    const found = amounts.find((amount) => amount.currency === mainCurrency);
    return found === undefined
      ? ""
      : groupDigits(found.number, options.thousandsSeparator);
  };

  /** その科目の計画。書かれていなければ実績がそのまま計画になる。 */
  const projectedOf = (type: AccountType) => {
    const root = statement?.sections.find((each) => each.type === type)
      ?.nodes[0];
    if (root === undefined) return [];
    return cells?.get(root.account)?.projected ?? root.amounts;
  };

  const update = (key: "from" | "to", value: string) => {
    const next = new URLSearchParams(params);
    if (value === "") next.delete(key);
    else next.set(key, value);
    setParams(next);
  };

  // 期間を空にすると台帳の全部が出る。予測を含めるかどうかは期間の話ではないので残す
  const clearPeriod = () => {
    const next = new URLSearchParams(params);
    next.delete("from");
    next.delete("to");
    setParams(next);
  };

  const setPeriod = (offset: number) => {
    const { from: start, to: end } = monthRange(new Date(), offset);
    const next = new URLSearchParams(params);
    next.set("from", start);
    next.set("to", end);
    setParams(next);
  };

  return (
    <>
      <form className="filters" onSubmit={(event) => event.preventDefault()}>
        <label>
          {m.statement.from}
          <input
            type="date"
            value={from}
            onChange={(event) => update("from", event.target.value)}
          />
        </label>
        <label>
          {m.statement.to}
          <input
            type="date"
            value={to}
            onChange={(event) => update("to", event.target.value)}
          />
        </label>
        <button type="button" onClick={() => setPeriod(1)}>
          {m.statement.lastMonth}
        </button>
        <button type="button" onClick={() => setPeriod(0)}>
          {m.statement.thisMonth}
        </button>
        <button type="button" onClick={clearPeriod}>
          {m.statement.clear}
        </button>
      </form>

      <StatementNotices errors={errors} failure={failure} />

      {statement === undefined ? (
        <p className="notice">{m.status.loading}</p>
      ) : statement.sections.length === 0 ? (
        <p className="notice">{m.statement.empty}</p>
      ) : (
        <>
          <StatementTable
            sections={statement.sections}
            mainCurrency={mainCurrency}
            separator={options.thousandsSeparator}
            journalLink={(account) =>
              `/journal?account=${encodeURIComponent(account)}` +
              (from === "" ? "" : `&from=${from}`) +
              (to === "" ? "" : `&to=${to}`)
            }
            columns={{
              heads: [
                <span className="cell-number">{m.statement.plan}</span>,
                <span className="cell-ratio">{m.statement.used}</span>,
              ],
              cells: (account) => {
                const cell = cells?.get(account);
                return [
                  <span className="cell-number">
                    {cell === undefined ? "" : mainNumber(cell.projected)}
                  </span>,
                  <span className="cell-ratio">
                    {cell?.ratio === undefined
                      ? ""
                      : `${Math.round(cell.ratio * 100)}%`}
                  </span>,
                ];
              },
            }}
          />
          <NetRow
            label={m.statement.net}
            units={statement.net}
            mainCurrency={mainCurrency}
            separator={options.thousandsSeparator}
            extra={[
              <span className="cell-number">
                {mainNumber(
                  sumByCurrency([
                    ...projectedOf("income"),
                    ...projectedOf("expenses").map(({ number, currency }) => ({
                      number: negate(number),
                      currency,
                    })),
                  ]),
                )}
              </span>,
              <span className="cell-ratio" />,
            ]}
          />
        </>
      )}
    </>
  );
}
