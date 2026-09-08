import { Fragment, type ReactNode } from "react";
import { Link } from "react-router-dom";

import type { AmountValue } from "../ledger/rustledger";
import { groupDigits } from "../journal/amounts";
import { useMessages } from "../ui/useMessages";
import { flatten } from "./accountTree";
import type { StatementSection } from "./statement";

/**
 * 計算書の表。五科目をそれぞれの区切りに分けて、勘定科目のツリーを並べる。
 *
 * 金額の桁は二つ。メイン通貨 (`operating_currency`) は列の見出しに通貨を出して
 * 数字だけを並べ、それ以外の通貨は右端の「その他」に通貨単位ごと入れる。ほとんどの
 * 行が一つの通貨で済むので、通貨の綴りを毎行くり返さずに縦へそろう。
 *
 * 科目の区切りは、桁の名前の行を薄い地で置いて分ける。勘定科目の桁に名前は要らない
 * (何が並んでいるかは行を見れば分かる) ので、通貨だけが並ぶ。科目の名前と合計は
 * すぐ下の根の行が持つ。
 *
 * 行から明細へ降りる先は画面ごとに違う (期間を持つ画面と、時点だけの画面が
 * ある) ので、リンクの組み立ては呼ぶ側から渡してもらう。
 *
 * 桁を足したい画面 (損益計算書の計画と消費率) は `columns` で渡す。表の組みは
 * ここが持ったまま、中身だけを外から差し込めるようにする。
 */

export type StatementColumns = {
  /** 足す桁の見出し。 */
  heads: ReactNode[];
  /** その勘定科目の行に足す桁。`heads` と同じ数だけ返す。 */
  cells(account: string): ReactNode[];
};

export function StatementTable({
  sections,
  mainCurrency,
  separator,
  journalLink,
  columns,
}: {
  sections: readonly StatementSection[];
  /** `operating_currency` の一つめ。書かれていない台帳では全部が「その他」に入る。 */
  mainCurrency?: string;
  /** 桁区切り。台帳の `commodity_format` から決まる。 */
  separator: string;
  journalLink(account: string): string;
  columns?: StatementColumns;
}) {
  const m = useMessages();

  return (
    <div className="statement">
      {sections.map((section) => (
        <section key={section.type} className="statement-section">
          <div className="row statement-head">
            <span className="cell-main" />
            <span className="cell-number">{mainCurrency}</span>
            <span className="cell-other">{m.statement.otherCurrencies}</span>
            {columns?.heads.map((head, index) => (
              <Fragment key={index}>{head}</Fragment>
            ))}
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
                  <Link to={journalLink(node.account)}>{node.name}</Link>
                </span>
                <Units
                  units={node.amounts}
                  mainCurrency={mainCurrency}
                  separator={separator}
                />
                {columns?.cells(node.account).map((cell, index) => (
                  <Fragment key={index}>{cell}</Fragment>
                ))}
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
  mainCurrency,
  separator,
  extra,
}: {
  label: string;
  units: readonly AmountValue[];
  mainCurrency?: string;
  separator: string;
  /** ツリーに足した桁と同じ数だけ、締めの行にも置く。 */
  extra?: ReactNode[];
}) {
  return (
    <div className="row statement-net">
      <span className="cell-main">{label}</span>
      <Units
        units={units}
        mainCurrency={mainCurrency}
        separator={separator}
      />
      {extra?.map((cell, index) => (
        <Fragment key={index}>{cell}</Fragment>
      ))}
    </div>
  );
}

/**
 * 金額の二つの桁。メイン通貨は数字だけ (通貨は列の見出しにある)、それ以外は
 * 通貨単位を添えて右端に積む。多通貨の口座は行の中で縦に並ぶ。
 */
export function Units({
  units,
  mainCurrency,
  separator,
}: {
  units: readonly AmountValue[];
  mainCurrency?: string;
  separator: string;
}) {
  const main = units.filter((amount) => amount.currency === mainCurrency);
  const others = units.filter((amount) => amount.currency !== mainCurrency);

  return (
    <>
      <span className="cell-number">
        {main.map((amount) => (
          <span key={amount.currency} className="line">
            {groupDigits(amount.number, separator)}
          </span>
        ))}
      </span>
      <span className="cell-other">
        {others.map((amount) => (
          <span key={amount.currency} className="line">
            {groupDigits(amount.number, separator)} {amount.currency}
          </span>
        ))}
      </span>
    </>
  );
}
