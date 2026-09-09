import { isUnder, rootNames, type AccountRoots } from "../ledger/accountRoots";

/**
 * 勘定科目を選ぶときの、絞り込みと分類。
 *
 * 名前はどれも台帳が決める (`option "name_assets" "資産"`)。五つの根を決め打ち
 * にせず、`snapshot.accountRoots` から採ったものだけを使う。
 */

/** その根の下にある勘定科目だけ。選べるものを、いま要る側に絞るため。 */
export function under(
  accounts: readonly string[],
  roots: readonly string[],
): string[] {
  return accounts.filter((account) =>
    roots.some((root) => isUnder(account, root)),
  );
}

export type AccountGroup = {
  /** 根の名前。台帳に書いてあるとおり。 */
  root: string;
  accounts: string[];
};

/**
 * 根ごとに分ける。並びは台帳の根の順 (資産・負債・純資産・収入・費用)。
 *
 * 一覧が長くなると、どこを見ているのか分からなくなる。まず大きく分けてから
 * 選べるようにする。一つも無い根は出さない。
 */
export function groupByRoot(
  accounts: readonly string[],
  roots: AccountRoots,
): AccountGroup[] {
  return rootNames(roots)
    .map((root) => ({ root, accounts: under(accounts, [root]) }))
    .filter((group) => group.accounts.length > 0);
}

/**
 * 根を落とした名前。`資産:銀行:ゆうちょ` なら `銀行:ゆうちょ`。
 *
 * 根が見出しになっているところで使う。どの分類かは見出しが言っているので、
 * 一件ずつ繰り返さない。
 */
export function withoutRoot(account: string, root: string): string {
  return isUnder(account, root) && account !== root
    ? account.slice(root.length + 1)
    : account;
}
