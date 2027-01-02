import {
  compareSiblings,
  EMPTY_ACCOUNT_ORDER,
  type AccountOrder,
} from "../accounts/accountOrder";
import { isUnder, rootNames, type AccountRoots } from "../ledger/accountRoots";

/**
 * 勘定科目を選ぶときの、絞り込みと分類。
 *
 * 名前はどれも台帳が決める (`option "name_assets" "資産"`)。五つの根を決め打ち
 * にせず、`snapshot.accountRoots` から採ったものだけを使う。
 */

/**
 * その根の下にある勘定科目だけを、渡された `roots` の順に並べて返す関数。
 *
 * 支出の勘定科目では `Expenses` を先に、`Assets`・`Liabilities` を後に並べる。
 */
export function under(
  accounts: readonly string[],
  roots: readonly string[],
): string[] {
  return roots.flatMap((root) =>
    accounts.filter((account) => isUnder(account, root)),
  );
}

export type AccountBranch = {
  /** 完全な勘定科目名。選んだときに台帳へ書かれるのはこちら。 */
  account: string;
  /** 末尾の区分だけ。表示に使う。 */
  name: string;
  /** 台帳にある勘定科目か。中継ぎだけの節 (`費用:食費`) は選べない。 */
  selectable: boolean;
  children: AccountBranch[];
};

/**
 * その根の下を、親子のまま並べる。
 *
 *     費用            ← 根 (この関数が返すのはその下から)
 *       食費
 *         コンビニ等
 *         食品
 *       固定費
 *         家賃
 *
 * 台帳に無い節 (`費用:食費` を open していなくても `費用:食費:食品` があれば
 * 通り道として要る) も節としては出す。選べないだけ。並びは同じ深さの中で
 * 名前の順。
 */
export function accountBranches(
  accounts: readonly string[],
  root: string,
  order: AccountOrder = EMPTY_ACCOUNT_ORDER,
): AccountBranch[] {
  const nodes = new Map<string, AccountBranch>();
  const top: AccountBranch[] = [];

  /** その勘定科目の節を、親をたどって作りながら取り出す。 */
  const nodeAt = (account: string): AccountBranch => {
    const known = nodes.get(account);
    if (known !== undefined) return known;

    const segments = account.split(":");
    const node: AccountBranch = {
      account,
      name: segments[segments.length - 1],
      selectable: false,
      children: [],
    };
    nodes.set(account, node);

    const parent = segments.slice(0, -1).join(":");
    if (parent === root || parent === "") top.push(node);
    else nodeAt(parent).children.push(node);

    return node;
  };

  for (const account of under(accounts, [root])) {
    if (account === root) continue;
    nodeAt(account).selectable = true;
  }

  return sortBranches(top, root, order);
}

function sortBranches(
  branches: AccountBranch[],
  parent: string,
  order: AccountOrder,
): AccountBranch[] {
  return [...branches]
    .sort((left, right) =>
      compareSiblings(parent, left.account, right.account, order),
    )
    .map((branch) => ({
      ...branch,
      children: sortBranches(branch.children, branch.account, order),
    }));
}

/**
 * 根そのものを頭に置いた木。選ぶ画面の一覧に使う。
 *
 *     資産            ← 根 (台帳で open していなければ選べない)
 *       銀行
 *         ゆうちょ
 *       現金
 *
 * 根の並びは既定では台帳の順 (資産・負債・純資産・収入・費用)。`rootOrder` を
 * 渡すとその順（例: 支出なら費用→資産→負債）で並べる。一つも無い根は出さない。
 */
export function rootBranches(
  accounts: readonly string[],
  roots: AccountRoots,
  order: AccountOrder = EMPTY_ACCOUNT_ORDER,
  rootOrder: readonly string[] = rootNames(roots),
): AccountBranch[] {
  return rootOrder
    .map((root) => ({
      account: root,
      name: root,
      selectable: accounts.includes(root),
      children: accountBranches(accounts, root, order),
    }))
    .filter((branch) => branch.selectable || branch.children.length > 0);
}

/** 木の中の選べる科目を、並びのまま一列に並べる。 */
export function selectableAccounts(
  branches: readonly AccountBranch[],
): string[] {
  return branches.flatMap((branch) => [
    ...(branch.selectable ? [branch.account] : []),
    ...selectableAccounts(branch.children),
  ]);
}

/**
 * 並べて表示するときの短い名前。
 *
 * ふだんは末尾の区分だけにし、同じ名前になる科目どうしは、見分けがつくところまで
 * 親の区分を付ける (`Bank:Main` と `Broker:Main`)。
 */
export function shortNames(
  accounts: readonly string[],
): ReadonlyMap<string, string> {
  return new Map(
    accounts.map((account) => {
      const segments = account.split(":");
      const suffixes = segments.map((_, index) =>
        segments.slice(segments.length - 1 - index).join(":"),
      );
      const unique = suffixes.find((suffix) =>
        accounts.every(
          (other) =>
            other === account ||
            (other !== suffix && !other.endsWith(`:${suffix}`)),
        ),
      );
      return [account, unique ?? account];
    }),
  );
}
