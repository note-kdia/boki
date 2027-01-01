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
 * ほとんどの行がメイン通貨だけで済むので、金額の桁は二つにする。メイン通貨
 * (`operating_currency`) は列の見出しに通貨を出して数字だけを並べ、それ以外の
 * 通貨は右端の「その他」に通貨単位ごと入れる。
 *
 * 科目の区切りは、桁の名前の行を薄い地で置いて分ける。桁の名前の行には通貨だけを
 * 並べ、勘定科目の桁の名前は空ける。科目の名前と合計は、すぐ下の根の行に出す。
 *
 * リンク先が画面ごとに違う (期間を持つ画面と、時点だけの画面がある) ので、
 * 行から明細へのリンクは、呼ぶ側から関数で受け取る。
 *
 * 見込みを含めて見るときは、メイン通貨の桁を 実績 と 予測 (実績 + 使い残し) の
 * 二つに分ける。その他の通貨は桁を分けず、予測を入れる。
 */

export function StatementTable({
  sections,
  mainCurrency,
  separator,
  journalLink,
  actual,
}: {
  sections: readonly StatementSection[];
  /** `operating_currency` の一つめ。書かれていない台帳では全部が「その他」に入る。 */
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
  const withCurrency = (label: string) =>
    mainCurrency === undefined ? label : `${label} ${mainCurrency}`;

  return (
    <div className="statement">
      {sections.map((section) => (
        <section key={section.type} className="statement-section">
          <div className="row statement-head">
            <span className="cell-main" />
            {actual === undefined ? (
              <span className="cell-number">{mainCurrency}</span>
            ) : (
              <>
                <span className="cell-number cell-actual">
                  {withCurrency(m.statement.actual)}
                </span>
                <span className="cell-number cell-forecast">
                  {withCurrency(m.statement.forecast)}
                </span>
              </>
            )}
            <span className="cell-other">{m.statement.otherCurrencies}</span>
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
    <div className="row statement-net">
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
 * 金額の桁。メイン通貨は数字だけ (通貨は列の見出しにある)、それ以外は通貨単位を
 * 添えて右端に積む。多通貨の口座は行の中で縦に並ぶ。
 *
 * `actual` を渡すと、メイン通貨の桁が 実績 と 予測 (`units`) の二つになる。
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
  const isMain = (amount: AmountValue) => amount.currency === mainCurrency;
  const mainCell = (amounts: readonly AmountValue[], className: string) => (
    <span className={className}>
      {amounts.filter(isMain).map((amount) => (
        <span key={amount.currency} className="line">
          {groupDigits(amount.number, separator)}
        </span>
      ))}
    </span>
  );

  return (
    <>
      {actual === undefined ? (
        mainCell(units, "cell-number")
      ) : (
        <>
          {mainCell(actual, "cell-number cell-actual")}
          {mainCell(units, "cell-number cell-forecast")}
        </>
      )}
      <span className="cell-other">
        {units.filter((amount) => !isMain(amount)).map((amount) => (
          <span key={amount.currency} className="line">
            {groupDigits(amount.number, separator)} {amount.currency}
          </span>
        ))}
      </span>
    </>
  );
}
