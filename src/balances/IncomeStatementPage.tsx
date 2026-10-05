import { useMemo } from "react";

import { useLedger, type LedgerState } from "../ledger/ledgerContext";
import { readExpectations } from "../plan/expectations";
import {
  actualPeriods,
  projectedRows,
  remainingRows,
} from "../plan/projection";
import { useBokiOptions } from "../ledger/useBokiOptions";
import { useMessages } from "../ui/useMessages";
import { useRememberedParams } from "../ui/useRememberedParams";
import { NetRow, StatementTable } from "./StatementTable";
import { ForecastToggle, StatementNotices } from "./statementView";
import { isoDate, monthRange } from "./monthRange";
import { amountsOf, incomeStatement } from "./statement";
import { usePeriodRows } from "./usePeriodRows";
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
 * 予測を含めるときは、見込みをただ足すのではなく、実績に使い残しを足す
 * (`plans/budget_forecast.md`)。食費の枠 3 万を書いて 1 万使っていれば、これから
 * 出ていくのは残りの 2 万で、予測は 4 万ではなく 3 万。
 *
 * 予測を含めたときは、メイン通貨の桁を 実績 と 予測 (実績 + 使い残し) に分けて
 * 並べる。いくら済んでいて、いくら見込んでいるのかを同じ行で読めるようにするため。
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
  // 見込みを数字に入れるか。閲覧者の都合なので台帳には書かず、期間と同じ入れ物に置く
  const includeForecast = params.get("forecast") === "1";
  // 実績はいつも実績だけ。予測はそこに使い残しを足して作る
  const { rows, errors, failure } = useStatementRows(ledger.snapshot, {
    from: from === "" ? undefined : from,
    to: to === "" ? undefined : to,
  });
  // 金額の桁はメイン通貨とその他に分ける。書かれていない台帳では全部がその他に入る
  const mainCurrency = ledger.snapshot.options.operating_currencies[0];

  const expectations = useMemo(
    () => readExpectations(ledger.snapshot.directives).expectations,
    [ledger.snapshot],
  );
  // 期間を空にしたときは台帳の端まで。枠は自分の範囲の外には乗らない
  const shown = useMemo(
    () => ({
      from: from === "" ? "0001-01-01" : from,
      to: to === "" ? "9999-12-31" : to,
    }),
    [from, to],
  );
  // 枠を食うのは、その枠の範囲に入る実績だけ。範囲ごとに実績を問う。
  // 予測を含めていなくても先に問っておき、切り替えたときに表を待たせない
  const periods = useMemo(
    () => actualPeriods(expectations, shown),
    [expectations, shown],
  );
  const { rowsIn, failure: periodFailure } = usePeriodRows(
    ledger.snapshot,
    periods,
  );
  const remaining =
    rows === undefined || rowsIn === undefined || !includeForecast
      ? undefined
      : remainingRows(expectations, rowsIn, shown, isoDate(new Date()));
  const roots = ledger.snapshot.accountRoots;
  const statement =
    rows === undefined
      ? undefined
      : !includeForecast
        ? incomeStatement(rows, roots)
        : remaining === undefined
          ? undefined
          : // 計画だけがある勘定科目にも行が立つ。来月の家賃は実績がまだ無い
            incomeStatement(projectedRows(rows, remaining), roots);
  // 実績も同じ計算書として組む。符号も部分木の合計も、予測と同じ扱いになる
  const actual =
    rows === undefined || !includeForecast
      ? undefined
      : incomeStatement(rows, roots);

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

      <div className="toggles">
        <ForecastToggle
          on={includeForecast}
          label={m.statement.includeForecast}
          onChange={(next) => {
            const params2 = new URLSearchParams(params);
            if (next) params2.set("forecast", "1");
            else params2.delete("forecast");
            setParams(params2);
          }}
        />
      </div>

      <StatementNotices errors={errors} failure={failure ?? periodFailure} />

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
            actual={
              actual === undefined
                ? undefined
                : (account) => amountsOf(actual, account)
            }
          />
          <NetRow
            label={m.statement.net}
            units={statement.net}
            actual={actual?.net}
            mainCurrency={mainCurrency}
            separator={options.thousandsSeparator}
          />
        </>
      )}
    </>
  );
}
