import {
  EMPTY_ACCOUNT_ORDER,
  type AccountOrder,
} from "../accounts/accountOrder";
import {
  accountTypeOf,
  type AccountRoots,
  type AccountType,
} from "../ledger/accountRoots";
import { negate, sumByCurrency } from "../journal/amounts";
import type { AmountValue } from "../ledger/rustledger";
import { flatten, toAccountTree, type AccountNode } from "./accountTree";
import type { AccountAmounts } from "./balanceQuery";

/**
 * 集計を、計算書として読める形に組み直す。
 *
 * 台帳では収入・負債・純資産が負の額で記録される (貸方)。この二つの計算書では
 * 符号を反転して正で出す。台帳の符号のまま出すのは仕訳帳。
 *
 * 締めの一行は、貸借対照表が 資産 − 負債 (Net)、損益計算書が 収入 − 費用
 * (当期純利益)。計算書には台帳にある数字だけを出す。beancount が損益を Equity に
 * 振り替えないので、貸借対照表の 資産 = 負債 + 純資産 は当期損益の分だけ
 * 合わないままにする。
 *
 * 合計も締めの一行も通貨ごとに持つ。
 */

export type StatementSection = {
  type: AccountType;
  /** その根のツリー。根そのものが先頭で、金額は子を足し上げたもの。 */
  nodes: AccountNode[];
};

export type Statement = {
  sections: StatementSection[];
  /** 締めの一行。通貨ごとに一つ。 */
  net: AmountValue[];
};

/** 台帳の符号を、計算書の符号に直すための向き。 */
const SIGN: Record<AccountType, 1 | -1> = {
  assets: 1,
  liabilities: -1,
  equity: -1,
  income: -1,
  expenses: 1,
};

/** 貸借対照表。その日時点の残高を、資産・負債・純資産の順に。 */
export function balanceSheet(
  rows: readonly AccountAmounts[],
  roots: AccountRoots,
  order: AccountOrder = EMPTY_ACCOUNT_ORDER,
): Statement {
  const sections = build(rows, roots, ["assets", "liabilities", "equity"], order);
  return {
    sections,
    // 手元にいくら残っているか。純資産は差額合わせに使わず、並べるだけ
    net: difference(totalOf(sections, "assets"), totalOf(sections, "liabilities")),
  };
}

/** 損益計算書。その期間の増減を、収入・費用の順に。 */
export function incomeStatement(
  rows: readonly AccountAmounts[],
  roots: AccountRoots,
  order: AccountOrder = EMPTY_ACCOUNT_ORDER,
): Statement {
  const sections = build(rows, roots, ["income", "expenses"], order);
  return {
    sections,
    net: difference(totalOf(sections, "income"), totalOf(sections, "expenses")),
  };
}

/** その根の合計。根のノードは子を足し上げたものを持っている。 */
export function totalOf(
  sections: readonly StatementSection[],
  type: AccountType,
): AmountValue[] {
  const section = sections.find((each) => each.type === type);
  return section === undefined
    ? []
    : sumByCurrency(section.nodes.flatMap((node) => node.amounts));
}

/**
 * 根ごとに切り出してツリーにする。
 *
 * 符号は葉の段階で直す。足し上げてから直しても同じだが、ツリーに載る数字が
 * どこでも計算書の符号になっているほうが、読む側も描く側も迷わない。
 */
function build(
  rows: readonly AccountAmounts[],
  roots: AccountRoots,
  types: readonly AccountType[],
  order: AccountOrder,
): StatementSection[] {
  return types.flatMap((type) => {
    const under = rows
      .filter((row) => accountTypeOf(row.account, roots) === type)
      .map((row) => ({ ...row, amounts: signed(row.amounts, SIGN[type]) }));

    // 期間に動きのない根は出さない (一枚だった頃と同じ決め)
    if (under.length === 0) return [];
    return [{ type, nodes: toAccountTree(under, roots, order) }];
  });
}

function signed(amounts: readonly AmountValue[], sign: 1 | -1): AmountValue[] {
  if (sign === 1) return [...amounts];
  return amounts.map((amount) => ({
    ...amount,
    number: negate(amount.number),
  }));
}

function difference(
  left: readonly AmountValue[],
  right: readonly AmountValue[],
): AmountValue[] {
  return sumByCurrency([...left, ...signed(right, -1)]);
}

/**
 * 計算書の中から、その勘定科目の金額を引く関数。
 *
 * 予測を出すときに、予測の行を描きながら、同じ勘定科目の実績を実績の計算書から
 * 引き当てるのに使う。実績も予測と同じ形の計算書として組んであり、部分木の
 * 合計も符号も済んでいることを前提にする。
 */
export function amountsOf(
  statement: Statement | undefined,
  account: string,
): readonly AmountValue[] {
  if (statement === undefined) return [];
  const node = statement.sections
    .flatMap((section) => flatten(section.nodes))
    .find((each) => each.account === account);
  return node?.amounts ?? [];
}
