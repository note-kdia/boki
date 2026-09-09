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
 * 見込みを含めて見るときは、実績の数字はそのままに、これから足される分を
 * 括弧書きで下に添える (`(+ 20,000)`)。実績と入れ替えてしまうと、いくら使って
 * いくら残っているのかが読めなくなる。
 */

export function StatementTable({
  sections,
  mainCurrency,
  separator,
  journalLink,
  forecast,
}: {
  sections: readonly StatementSection[];
  /** `operating_currency` の一つめ。書かれていない台帳では全部が「その他」に入る。 */
  mainCurrency?: string;
  /** 桁区切り。台帳の `commodity_format` から決まる。 */
  separator: string;
  journalLink(account: string): string;
  /** その勘定科目に、これから足される分。無ければ空。 */
  forecast?: (account: string) => readonly AmountValue[];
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
                  forecast={forecast?.(node.account)}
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
  forecast,
  mainCurrency,
  separator,
}: {
  label: string;
  units: readonly AmountValue[];
  /** 締めの一行に、これから足される分。 */
  forecast?: readonly AmountValue[];
  mainCurrency?: string;
  separator: string;
}) {
  return (
    <div className="row statement-net">
      <span className="cell-main">{label}</span>
      <Units
        units={units}
        forecast={forecast}
        mainCurrency={mainCurrency}
        separator={separator}
      />
    </div>
  );
}

/**
 * 金額の二つの桁。メイン通貨は数字だけ (通貨は列の見出しにある)、それ以外は
 * 通貨単位を添えて右端に積む。多通貨の口座は行の中で縦に並ぶ。
 */
export function Units({
  units,
  forecast = [],
  mainCurrency,
  separator,
}: {
  units: readonly AmountValue[];
  /** 実績の下に括弧書きで添える、これから足される分。 */
  forecast?: readonly AmountValue[];
  mainCurrency?: string;
  separator: string;
}) {
  const isMain = (amount: AmountValue) => amount.currency === mainCurrency;

  return (
    <>
      <span className="cell-number">
        {units.filter(isMain).map((amount) => (
          <span key={amount.currency} className="line">
            {groupDigits(amount.number, separator)}
          </span>
        ))}
        {forecast.filter(isMain).map((amount) => (
          <span key={amount.currency} className="line forecast">
            {signed(amount.number, separator)}
          </span>
        ))}
      </span>
      <span className="cell-other">
        {units.filter((amount) => !isMain(amount)).map((amount) => (
          <span key={amount.currency} className="line">
            {groupDigits(amount.number, separator)} {amount.currency}
          </span>
        ))}
        {forecast.filter((amount) => !isMain(amount)).map((amount) => (
          <span key={amount.currency} className="line forecast">
            {signed(amount.number, separator)} {amount.currency}
          </span>
        ))}
      </span>
    </>
  );
}

/** これから足される分。符号を明に出し、実績と見分けられるよう括弧に入れる。 */
function signed(number: string, separator: string): string {
  const negative = number.startsWith("-");
  const size = groupDigits(negative ? number.slice(1) : number, separator);
  return `(${negative ? "-" : "+"} ${size})`;
}
