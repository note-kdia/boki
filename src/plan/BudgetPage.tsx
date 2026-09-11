import { Link } from "react-router-dom";

import { isoDate } from "../balances/monthRange";
import { showDate } from "../ledger/dateFormat";
import { StatementNotices } from "../balances/statementView";
import { groupDigits, isZero } from "../journal/amounts";
import { useLedger, type LedgerState } from "../ledger/ledgerContext";
import { useBokiOptions } from "../ledger/useBokiOptions";
import { useMessages } from "../ui/useMessages";
import type { DateFormats } from "../ledger/dateFormat";
import { useRememberedParams } from "../ui/useRememberedParams";
import { useBudgetRows, type BudgetRow } from "./useBudgetRows";

/**
 * 予算。枠をどれだけ使ったかと、期間がどれだけ経ったかを並べる。
 *
 * 並ぶのは `until:` を書いた見込みの取引 (`plans/budget_forecast.md`)。日付の
 * 決まった見込みは経過割合に意味がないので、ここには出さない。
 *
 * 消費率だけでは、超えそうなのか超えなさそうなのかが分からない。バーの塗りが
 * 消費率、縦の線が経過割合で、線より塗りが手前なら間に合っている。
 *
 * その下に今日の一本を積む。期間ぜんぶの一本では、今日いくらまで使えるのかが
 * 読めない。全体が日割りの額 (残額 / 今日を含む残日数) で、塗りが今日の実績。
 * 今日が期間の外にある枠には出さない。
 *
 * 既定では今日を含む枠とこれからの枠だけを出す。終わった枠は数が増える一方で、
 * いま気にするものではないため。
 */

/** 前回の絞り込み。URL のクエリ文字列をそのまま覚える。 */
const FILTER_KEY = "boki.budget.filter";

type ReadyLedger = Extract<LedgerState, { status: "ready" }>;

export function BudgetPage() {
  const { state } = useLedger();
  const m = useMessages();

  if (state.status === "loading") {
    return <p className="notice">{m.status.loading}</p>;
  }
  if (state.status === "failed") {
    return <p className="notice error">{state.message}</p>;
  }

  return <Budget ledger={state} />;
}

function Budget({ ledger }: { ledger: ReadyLedger }) {
  const { options } = useBokiOptions();
  const m = useMessages();
  const [params, setParams] = useRememberedParams(FILTER_KEY);

  const today = isoDate(new Date());
  const showPast = params.get("past") === "1";
  const { rows, ignored, errors, failure } = useBudgetRows(
    ledger.snapshot,
    today,
  );

  const shown = (rows ?? [])
    .filter((row) => showPast || row.expectation.to >= today)
    // 近い期間から。同じ期間なら勘定科目の順
    .sort(
      (left, right) =>
        left.expectation.from.localeCompare(right.expectation.from) ||
        left.expectation.account.localeCompare(right.expectation.account),
    );

  const toggle = () => {
    const next = new URLSearchParams(params);
    if (showPast) next.delete("past");
    else next.set("past", "1");
    setParams(next);
  };

  return (
    <>
      <div className="toggles">
        <button
          type="button"
          className="toggle"
          aria-pressed={showPast}
          onClick={toggle}
        >
          {m.budget.showPast}
        </button>
      </div>

      <StatementNotices errors={errors} failure={failure} />

      {ignored.length > 0 && (
        <ul className="notice">
          {ignored.map((each, index) => (
            <li key={index}>
              {each.reason === "not_a_date"
                ? m.budget.ignoredUntil(each.value)
                : m.budget.ignoredUntilBefore(each.value)}
            </li>
          ))}
        </ul>
      )}

      {rows === undefined ? (
        <p className="notice">{m.status.loading}</p>
      ) : shown.length === 0 ? (
        <p className="notice">{m.budget.empty}</p>
      ) : (
        <div className="budget">
          <div className="row budget-head">
            <span className="cell-main">{m.budget.columns.account}</span>
            <span className="cell-number">{m.budget.columns.actual}</span>
            <span className="cell-number">{m.budget.columns.budget}</span>
            {/* バーのぶんを空ける。見出しと行で桁の位置がずれないように */}
            <span className="budget-spacer" />
          </div>
          <ol>
            {shown.map((row) => (
              <BudgetLine
                key={
                  `${row.expectation.account}/${row.expectation.from}` +
                  `/${row.expectation.to}/${row.measured.currency}`
                }
                row={row}
                dates={options.dates}
                separator={options.thousandsSeparator}
                mainCurrency={ledger.snapshot.options.operating_currencies[0]}
              />
            ))}
          </ol>
        </div>
      )}
    </>
  );
}

function BudgetLine({
  row,
  dates,
  separator,
  mainCurrency,
}: {
  row: BudgetRow;
  /** 日付の書き方。仕訳帳と同じものを使う。 */
  dates: DateFormats;
  separator: string;
  mainCurrency?: string;
}) {
  const m = useMessages();
  const { expectation, measured, progress, daily } = row;
  // 今年の日付なら年を省く形がある。何年として描くかは仕訳帳と同じ決め方
  const thisYear = new Date().getFullYear();

  const amount = (number: string) =>
    groupDigits(number, separator) +
    (measured.currency === mainCurrency ? "" : ` ${measured.currency}`);

  return (
    <li className="row budget-row" data-pace={progress.pace}>
      <span className="cell-main">
        {/* 枠から、その期間のその科目の明細へ降りる */}
        <Link
          to={
            `/journal?account=${encodeURIComponent(expectation.account)}` +
            `&from=${expectation.from}&to=${expectation.to}`
          }
        >
          {expectation.account}
        </Link>
        {/* 期間は桁を立てず、勘定科目の下に添える。桁にすると、枠の名前と
            数字の両方が入らなくなる */}
        <span className="budget-period">
          {showDate(expectation.from, dates, thisYear)} –{" "}
          {showDate(expectation.to, dates, thisYear)}
        </span>
      </span>
      {/* 今日のぶんは桁を増やさず、同じ桁の下の段に置く。上が期間ぜんぶ、
          下が今日。今日が期間の外にある枠では下の段が無い */}
      <span className="cell-number">
        <span>{amount(measured.actual)}</span>
        {daily !== undefined && (
          <span className="budget-today-number">{amount(daily.spent)}</span>
        )}
      </span>
      <span className="cell-number">
        <span>{amount(measured.projected)}</span>
        {daily !== undefined && (
          <span className="budget-today-number">{amount(daily.allowance)}</span>
        )}
      </span>
      <span className="budget-bars">
        <Bar progress={progress} label={m.budget.pace} />
        {daily !== undefined && <Today daily={daily} amount={amount} />}
      </span>
    </li>
  );
}

/**
 * 今日の一本。全体が日割りの額 (残額 / 今日を含む残日数)、塗りが今日の実績。
 *
 * 期間ぜんぶのバーだけでは、今日いくらまで使えるのかが読めない。額は実績・予算の
 * 桁の下の段に並ぶので、ここはバーだけを描く。
 */
function Today({
  daily,
  amount,
}: {
  daily: NonNullable<BudgetRow["daily"]>;
  amount: (number: string) => string;
}) {
  const m = useMessages();
  // 日割りの額が 0 なら比が出ない。使った分はすべてはみ出しとして描く
  const spent = daily.ratio ?? (isZero(daily.spent) ? 0 : 2);

  return (
    <span
      className="budget-bar budget-bar-today"
      role="img"
      aria-label={m.budget.todayPace(
        amount(daily.spent),
        amount(daily.allowance),
      )}
    >
      <span
        className="budget-fill"
        style={{ width: `${Math.min(spent, 1) * 100}%` }}
      />
      {spent > 1 && (
        <span
          className="budget-over"
          style={{ width: `${Math.min(spent - 1, 1) * 100}%` }}
        />
      )}
    </span>
  );
}

/**
 * 進み具合の一本。塗りが消費率、縦の線が経過割合。
 *
 * 100% を超えた分は色を変えてはみ出させる。数字だけでは、超えたことに気づくのに
 * 二つの桁を見比べる必要がある。
 */
function Bar({
  progress,
  label,
}: {
  progress: BudgetRow["progress"];
  label: (spent: string, elapsed: string) => string;
}) {
  const spent = progress.spentRatio ?? 0;
  const percent = (ratio: number) => `${Math.round(ratio * 100)}%`;

  return (
    <span
      className="budget-bar"
      role="img"
      aria-label={label(
        progress.spentRatio === undefined ? "–" : percent(spent),
        percent(progress.elapsedRatio),
      )}
    >
      <span
        className="budget-fill"
        style={{ width: `${Math.min(spent, 1) * 100}%` }}
      />
      {spent > 1 && (
        <span
          className="budget-over"
          style={{ width: `${Math.min(spent - 1, 1) * 100}%` }}
        />
      )}
      <span
        className="budget-elapsed"
        style={{ left: `${progress.elapsedRatio * 100}%` }}
      />
    </span>
  );
}
