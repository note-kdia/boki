import { useLedger, type LedgerState } from "../ledger/ledgerContext";
import { useBokiOptions } from "../ledger/useBokiOptions";
import { useMessages } from "../ui/useMessages";
import { useRememberedParams } from "../ui/useRememberedParams";
import { NetRow, StatementTable } from "./StatementTable";
import { ForecastToggle, StatementNotices } from "./statementView";
import { isoDate } from "./monthRange";
import { balanceSheet } from "./statement";
import { useStatementRows } from "./useStatementRows";

/**
 * 貸借対照表。その日の時点で、何をどれだけ持っていて、どれだけ借りているか。
 *
 * 期間ではなく時点なので、欄は `to` だけ。数字は台帳の最初からその日までの
 * 累計になる。既定では空にして、台帳の全部を見せる。まず見たいのは今の残高で、
 * こちらが月末などを決め打ちにすると、書いたばかりの記録が消えて見える。
 *
 * 時点は URL に置き、前回のものを覚えておく (`useRememberedParams`)。他の画面へ
 * 行って戻っても、見ていた時点のままになる。
 *
 * 符号は計算書の作法に合わせ、負債と純資産も正で出す。
 *
 * 締めの一行は 資産 − 負債 の Net。当期損益の行は作らない (`plans/account_tree.md`
 * の「符号と合計」)。
 */

/** 前回の時点。URL のクエリ文字列をそのまま覚える。 */
const AS_OF_KEY = "boki.balanceSheet.asOf";

type ReadyLedger = Extract<LedgerState, { status: "ready" }>;

export function BalanceSheetPage() {
  const { state } = useLedger();
  const m = useMessages();

  if (state.status === "loading") {
    return <p className="notice">{m.status.loading}</p>;
  }
  if (state.status === "failed") {
    return <p className="notice error">{state.message}</p>;
  }

  return <BalanceSheet ledger={state} />;
}

function BalanceSheet({ ledger }: { ledger: ReadyLedger }) {
  const { options } = useBokiOptions();
  const m = useMessages();
  const [params, setParams] = useRememberedParams(AS_OF_KEY);

  const to = params.get("to") ?? "";
  // 見込みを数字に入れるか。閲覧者の都合なので台帳には書かず、期間と同じ入れ物に置く
  const includeForecast = params.get("forecast") === "1";
  const { rows, errors, failure } = useStatementRows(ledger.snapshot, {
    to: to === "" ? undefined : to,
    includeForecast,
  });
  // 金額の桁はメイン通貨とその他に分ける。書かれていない台帳では全部がその他に入る
  const mainCurrency = ledger.snapshot.options.operating_currencies[0];
  const statement =
    rows === undefined
      ? undefined
      : balanceSheet(rows, ledger.snapshot.accountRoots);

  const update = (value: string) => {
    const next = new URLSearchParams(params);
    if (value === "") next.delete("to");
    else next.set("to", value);
    setParams(next);
  };

  return (
    <>
      <form className="filters" onSubmit={(event) => event.preventDefault()}>
        <label>
          {m.statement.asOf}
          <input
            type="date"
            value={to}
            onChange={(event) => update(event.target.value)}
          />
        </label>
        <button type="button" onClick={() => update(isoDate(new Date()))}>
          {m.statement.today}
        </button>
        <button type="button" onClick={() => update("")}>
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
            // 残高は累計なので、明細も期間で切らずにその日までを見せる
            journalLink={(account) =>
              `/journal?account=${encodeURIComponent(account)}` +
              (to === "" ? "" : `&to=${to}`)
            }
          />
          <NetRow
            label={m.statement.net}
            units={statement.net}
            mainCurrency={mainCurrency}
            separator={options.thousandsSeparator}
          />
        </>
      )}
    </>
  );
}
