import { ChevronRight } from "@carbon/icons-react";
import { Link } from "react-router-dom";

import type { AmountValue } from "../ledger/rustledger";
import { groupDigits } from "../journal/amounts";
import { useMessages } from "../ui/useMessages";
import { flatten } from "./accountTree";
import type { StatementSection } from "./statement";

/**
 * 計算書の表。五科目をそれぞれの区切りに分けて、勘定科目のツリーを並べる。
 *
 * 金額は仕訳帳と同じく常に通貨単位を添え、複数通貨がある口座はメイン通貨
 * (`operating_currency`) を先頭に縦へ並べる。
 *
 * 科目の区切りは、桁の名前の行を薄い地で置いて分ける。勘定科目の桁の名前は空け、
 * 科目の名前と合計はすぐ下の根の行に出す。
 *
 * リンク先が画面ごとに違う (期間を持つ画面と、時点だけの画面がある) ので、
 * 行から明細へのリンクは、呼ぶ側から関数で受け取る。
 *
 * 見込みを含めて見るときは、金額の桁を 実績 と 予測 (実績 + 使い残し) の二つに分ける。
 */

export function StatementTable({
  sections,
  mainCurrency,
  separator,
  journalLink,
  actual,
}: {
  sections: readonly StatementSection[];
  /** `operating_currency` の一つめ。複数通貨が並ぶとき先頭に置く。 */
  mainCurrency?: string;
  /** 桁区切り。台帳の `commodity_format` から決まる。 */
  separator: string;
  journalLink(account: string): string;
  /**
   * 予測を出すときだけ渡す、その勘定科目の実績。このとき `sections` の金額は予測で、
   * 実績の桁を予測の桁の前に並べる。
   */
  actual?: (account: string) => readonly AmountValue[];
}) {
  const m = useMessages();
  const compare = actual !== undefined;

  return (
    <div className="statement" data-compare={compare ? "true" : undefined}>
      {sections.map((section) => (
        <section key={section.type} className="statement-section">
          <div className="row statement-head">
            <span className="cell-main" />
            {!compare ? (
              <>
                <span className="cell-number">{m.statement.amount}</span>
                <span className="cell-currency" />
              </>
            ) : (
              <>
                <span className="cell-number cell-actual">
                  {m.statement.actual}
                </span>
                <span className="cell-currency cell-actual-currency" />
                <span className="cell-number cell-forecast">
                  {m.statement.forecast}
                </span>
                <span className="cell-currency cell-forecast-currency" />
              </>
            )}
          </div>
          <ol className="tree">
            {flatten(section.nodes).map((node) => (
              <li
                key={node.account}
                // 子を持つ行の金額は、そこに記された数字ではなく足し上げた合計
                className={
                  `row tree-row depth-${node.depth}` +
                  (node.children.length > 0 ? " tree-row-total" : "")
                }
              >
                <span
                  className="cell-main"
                  style={{ paddingLeft: `${node.depth * 1.2}rem` }}
                >
                  {/* 集計から明細へ降りる。仕訳帳の絞り込みをそのまま使う */}
                  <Link to={journalLink(node.account)} className="tree-link">
                    <span className="tree-link-name">{node.name}</span>
                    <ChevronRight
                      size={14}
                      aria-hidden="true"
                      className="tree-link-chevron"
                    />
                  </Link>
                </span>
                <Units
                  units={node.amounts}
                  actual={actual?.(node.account)}
                  mainCurrency={mainCurrency}
                  separator={separator}
                />
              </li>
            ))}
          </ol>
        </section>
      ))}
    </div>
  );
}

/**
 * 計算書の締めの一行。貸借対照表は 資産 − 負債、損益計算書は 収入 − 費用。
 * ツリーと同じ桁組みに乗せて、上の合計と数字が縦に並ぶようにする。
 */
export function NetRow({
  label,
  units,
  actual,
  mainCurrency,
  separator,
}: {
  label: string;
  /** 予測を出すときは予測。 */
  units: readonly AmountValue[];
  /** 予測を出すときだけ渡す、締めの一行の実績。 */
  actual?: readonly AmountValue[];
  mainCurrency?: string;
  separator: string;
}) {
  return (
    <div
      className="row statement-net"
      data-compare={actual !== undefined ? "true" : undefined}
    >
      <span className="cell-main">{label}</span>
      <Units
        units={units}
        actual={actual}
        mainCurrency={mainCurrency}
        separator={separator}
      />
    </div>
  );
}

/**
 * 金額の桁。数値と通貨単位を並べて出し、複数通貨はメイン通貨を先頭に縦へ積む。
 *
 * `actual` を渡すと、実績と予測 (`units`) の二列に分けて通貨ごとに行を揃える。
 */
export function Units({
  units,
  actual,
  mainCurrency,
  separator,
}: {
  units: readonly AmountValue[];
  /** 予測を出すときだけ渡す実績。 */
  actual?: readonly AmountValue[];
  mainCurrency?: string;
  separator: string;
}) {
  if (actual === undefined) {
    const ordered = orderAmounts(units, mainCurrency);
    return (
      <>
        <span className="cell-number">
          {ordered.map((amount) => (
            <span key={amount.currency} className="line">
              {groupDigits(amount.number, separator)}
            </span>
          ))}
        </span>
        <span className="cell-currency">
          {ordered.map((amount) => (
            <span
              key={amount.currency}
              className="line"
              title={amount.currency}
            >
              {amount.currency}
            </span>
          ))}
        </span>
      </>
    );
  }

  const currencies = collectCurrencies(units, actual, mainCurrency);
  const actualByCurrency = new Map(actual.map((a) => [a.currency, a]));
  const forecastByCurrency = new Map(units.map((a) => [a.currency, a]));

  const renderColumn = (
    byCurrency: Map<string, AmountValue>,
    numberClass: string,
    currencyClass: string,
  ) => (
    <>
      <span className={numberClass}>
        {currencies.map((currency) => {
          const amount = byCurrency.get(currency);
          return (
            <span key={currency} className="line">
              {amount === undefined
                ? ""
                : groupDigits(amount.number, separator)}
            </span>
          );
        })}
      </span>
      <span className={currencyClass}>
        {currencies.map((currency) => {
          const amount = byCurrency.get(currency);
          return (
            <span
              key={currency}
              className="line"
              title={amount === undefined ? undefined : currency}
            >
              {amount === undefined ? "" : currency}
            </span>
          );
        })}
      </span>
    </>
  );

  return (
    <>
      {renderColumn(
        actualByCurrency,
        "cell-number cell-actual",
        "cell-currency cell-actual-currency",
      )}
      {renderColumn(
        forecastByCurrency,
        "cell-number cell-forecast",
        "cell-currency cell-forecast-currency",
      )}
    </>
  );
}

function orderAmounts(
  units: readonly AmountValue[],
  mainCurrency?: string,
): AmountValue[] {
  if (mainCurrency === undefined) return [...units];
  const main: AmountValue[] = [];
  const rest: AmountValue[] = [];
  for (const amount of units) {
    if (amount.currency === mainCurrency) main.push(amount);
    else rest.push(amount);
  }
  return [...main, ...rest];
}

function collectCurrencies(
  units: readonly AmountValue[],
  actual: readonly AmountValue[],
  mainCurrency?: string,
): string[] {
  const seen = new Set<string>();
  const all: string[] = [];
  for (const list of [actual, units]) {
    for (const amount of list) {
      if (!seen.has(amount.currency)) {
        seen.add(amount.currency);
        all.push(amount.currency);
      }
    }
  }
  if (mainCurrency !== undefined && seen.has(mainCurrency)) {
    return [mainCurrency, ...all.filter((c) => c !== mainCurrency)];
  }
  return all;
}
