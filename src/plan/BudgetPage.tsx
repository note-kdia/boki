import { Link } from "react-router-dom";

import { isoDate } from "../balances/monthRange";
import { showDate } from "../ledger/dateFormat";
import { StatementNotices } from "../balances/statementView";
import { groupDigits } from "../journal/amounts";
import { useLedger, type LedgerState } from "../ledger/ledgerContext";
import { useBokiOptions } from "../ledger/useBokiOptions";
import { useMessages } from "../ui/useMessages";
import type { DateFormats } from "../ledger/dateFormat";
import { useRememberedParams } from "../ui/useRememberedParams";
import { UNIT_NAMES, type UnitMeasure, type UnitName } from "./units";
import { useBudgetRows, type BudgetRow } from "./useBudgetRows";

/**
 * 予算。今日・今週・今月にいくらまで使えて、いくら使ったかを並べる。
 *
 * 並ぶのは `until:` を書いた見込みの取引 (`plans/budget_forecast.md`)。日付の
 * 決まった見込みは配り直す日数がないので、ここには出さない。
 *
 * 予算枠が増えても一覧で読めるよう、一つの予算枠を一行にして、月・週・日の桁を
 * 並べる。
 * 桁の上段が「消化額 / 予算額」、下段がバー。予算額は区間の頭の時点の残額を
 * 配り直したもの (`units.ts`)。週と月のバーには経過割合の縦の線を引き、線より
 * 塗りが手前なら間に合っている。予算枠の範囲に重ならない桁は空ける。
 *
 * 既定では今日を含む予算枠とこれからの予算枠だけを出す。終わった予算枠は数が
 * 増える一方で、いま気にするものではないため。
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
            {UNIT_NAMES.map((name) => (
              <span key={name} className="budget-unit">
                {m.budget.columns[name]}
              </span>
            ))}
          </div>
          <ol>
            {shown.map((row) => (
              <BudgetLine
                key={
                  `${row.expectation.account}/${row.expectation.from}` +
                  `/${row.expectation.to}/${row.currency}`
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
  const { expectation, currency, units } = row;
  // 今年の日付なら年を省く形がある。何年として描くかは仕訳帳と同じ決め方
  const thisYear = new Date().getFullYear();

  const amount = (number: string) =>
    groupDigits(number, separator) +
    (currency === mainCurrency ? "" : ` ${currency}`);

  return (
    <li className="row budget-row">
      <span className="cell-main">
        {/* 予算枠から、その期間のその科目の明細へ降りる */}
        <Link
          to={
            `/journal?account=${encodeURIComponent(expectation.account)}` +
            `&from=${expectation.from}&to=${expectation.to}`
          }
        >
          {expectation.account}
        </Link>
        {/* 期間は専用の桁を設けず、勘定科目の下に添える。桁にすると、予算枠の
            名前と数字の両方が入らなくなる */}
        <span className="budget-period">
          {showDate(expectation.from, dates, thisYear)} –{" "}
          {showDate(expectation.to, dates, thisYear)}
        </span>
      </span>
      {UNIT_NAMES.map((name) => {
        const unit = units[name];
        return unit === undefined ? (
          // 予算枠の範囲に重ならない単位。桁 (縦に積んだときは段) の位置を揃える
          // ため、空けて置く
          <span key={name} className="budget-unit" data-unit={name} />
        ) : (
          <Unit key={name} name={name} unit={unit} amount={amount} />
        );
      })}
    </li>
  );
}

/**
 * 一つの単位の桁。上段が「消化額 / 予算額」、下段がバー。幅が足りないときは
 * 一段にまとめ、月・週・日を行の中で縦に積む。
 *
 * バーの全体が予算額、塗りが消化額。100% を超えた分は色を変えてはみ出させる。
 * 週と月は縦の線で経過割合を示す。
 */
function Unit({
  name,
  unit,
  amount,
}: {
  name: UnitName;
  unit: UnitMeasure;
  amount: (number: string) => string;
}) {
  const m = useMessages();
  // 予算額が 0 なら比が出ない。使った分はすべてはみ出しとして描く
  const spent = unit.ratio ?? (unit.pace === "over" ? 2 : 0);
  const percent = (ratio: number) => `${Math.round(ratio * 100)}%`;

  return (
    <span className="budget-unit" data-unit={name} data-pace={unit.pace}>
      <span className="budget-amounts">
        {amount(unit.spent)} / {amount(unit.budget)}
      </span>
      <span
        className="budget-bar"
        role="img"
        aria-label={
          unit.elapsedRatio === undefined
            ? m.budget.unitPace(amount(unit.spent), amount(unit.budget))
            : m.budget.unitPaceElapsed(
                amount(unit.spent),
                amount(unit.budget),
                percent(unit.elapsedRatio),
              )
        }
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
        {unit.elapsedRatio !== undefined && (
          <span
            className="budget-elapsed"
            style={{ left: `${unit.elapsedRatio * 100}%` }}
          />
        )}
      </span>
    </span>
  );
}
