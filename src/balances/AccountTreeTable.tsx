import { Link } from "react-router-dom";

import type { AmountValue } from "../ledger/rustledger";
import { groupDigits } from "../journal/amounts";
import { flatten, type AccountNode } from "./accountTree";

/**
 * 勘定科目のツリーを並べる表。
 *
 * 桁組みは仕訳帳と同じ (`.row` と `.cell-*`)。金額の桁が画面をまたいで同じ場所に
 * 来るので、集計と明細を行き来しても読み方が変わらない。
 *
 * 行から明細へ降りる先は画面ごとに違う (期間を持つ画面と、時点だけの画面が
 * ある) ので、リンクの組み立ては呼ぶ側から渡してもらう。
 */

export function AccountTreeTable({
  nodes,
  separator,
  journalLink,
}: {
  nodes: readonly AccountNode[];
  /** 桁区切り。台帳の `commodity_format` から決まる。 */
  separator: string;
  journalLink(account: string): string;
}) {
  return (
    <ol className="tree">
      {flatten(nodes).map((node) => (
        <li key={node.account} className={`row tree-row depth-${node.depth}`}>
          <span
            className="cell-main"
            style={{ paddingLeft: `${node.depth * 1.2}rem` }}
          >
            {/* 集計から明細へ降りる。仕訳帳の絞り込みをそのまま使う */}
            <Link to={journalLink(node.account)}>{node.name}</Link>
          </span>
          <Units units={node.amounts} separator={separator} />
        </li>
      ))}
    </ol>
  );
}

/**
 * 計算書の締めの一行。貸借対照表は Net (資産 − 負債)、損益計算書は当期純利益。
 * ツリーと同じ桁組みに乗せて、上の合計と数字が縦に並ぶようにする。
 */
export function NetRow({
  label,
  units,
  separator,
}: {
  label: string;
  units: readonly AmountValue[];
  separator: string;
}) {
  return (
    <div className="row statement-net">
      <span className="cell-main">{label}</span>
      <Units units={units} separator={separator} />
    </div>
  );
}

/**
 * 金額の桁。数値と通貨は別の桁に置く (仕訳帳と同じ理由で、通貨の綴りの長さで
 * 数字がずれないように)。多通貨の口座は行の中で縦に積む。
 */
export function Units({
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
