import {
  compareSiblings,
  EMPTY_ACCOUNT_ORDER,
  type AccountOrder,
} from "../accounts/accountOrder";
import { rootNames, type AccountRoots } from "../ledger/accountRoots";
import { sumByCurrency } from "../journal/amounts";
import type { AmountValue } from "../ledger/rustledger";
import type { AccountAmounts } from "./balanceQuery";

/**
 * 口座ごとの金額を、勘定科目のツリーに集計するモジュール。
 *
 * beancount の親口座が子の合計を持たないので、子の金額を親へ足し上げる。
 * 「今月の食費」は `Expenses:Food` と `Expenses:Food:Groceries` を足したもの。
 */

export type AccountNode = {
  /** 完全な口座名。仕訳帳への絞り込みに使う。 */
  account: string;
  /** 末尾の区分だけ。表示に使う。 */
  name: string;
  /** 根を 0 とした深さ。 */
  depth: number;
  /** 自分と子孫を合わせた金額。通貨ごとに一つ。 */
  amounts: AmountValue[];
  children: AccountNode[];
};

/**
 * 口座ごとの金額をツリーにする。根は台帳が使っている五つの名前の順に並び、
 * その下は口座名の順。金額の無い根は出さない。
 */
export function toAccountTree(
  rows: readonly AccountAmounts[],
  roots: AccountRoots,
  order: AccountOrder = EMPTY_ACCOUNT_ORDER,
): AccountNode[] {
  const nodes = new Map<string, AccountNode>();

  /** その口座のノードを、親をたどって作りながら取り出す。 */
  const nodeAt = (account: string): AccountNode => {
    const known = nodes.get(account);
    if (known !== undefined) return known;

    const segments = account.split(":");
    const node: AccountNode = {
      account,
      name: segments[segments.length - 1],
      depth: segments.length - 1,
      amounts: [],
      children: [],
    };
    nodes.set(account, node);

    if (segments.length > 1) {
      nodeAt(segments.slice(0, -1).join(":")).children.push(node);
    }
    return node;
  };

  for (const row of rows) nodeAt(row.account).amounts = row.amounts;

  const rootOrder = rootNames(roots);
  return [...nodes.values()]
    .filter((node) => node.depth === 0)
    .sort(
      (left, right) =>
        rootOrder.indexOf(left.account) - rootOrder.indexOf(right.account),
    )
    .map((node) => rollUp(node, order));
}

/** 子を並び順に従って並べ、子の合計を親に積み上げる。 */
function rollUp(node: AccountNode, order: AccountOrder): AccountNode {
  const children = [...node.children]
    .sort((left, right) =>
      compareSiblings(node.account, left.account, right.account, order),
    )
    .map((child) => rollUp(child, order));

  return {
    ...node,
    children,
    amounts: sumByCurrency([
      ...node.amounts,
      ...children.flatMap((child) => child.amounts),
    ]),
  };
}

/** ツリーを、描く順 (親のすぐ下に子) の一列に均す。 */
export function flatten(nodes: readonly AccountNode[]): AccountNode[] {
  return nodes.flatMap((node) => [node, ...flatten(node.children)]);
}
