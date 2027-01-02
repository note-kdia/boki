import { readLocal, writeLocal } from "../ui/localMemory";

/**
 * 最近使った勘定科目。選択一覧の頭に出す。
 *
 * 家計簿で使う科目は数が多くても、実際に打つのはいつも同じ数個なので、それを
 * 選択一覧の頭に出す。並びはこの端末で最後に選んだ順で、台帳からは作れないので、
 * 端末に覚える。
 *
 * 覚えるのは保存できたときだけ。
 *
 * 台帳をまたいで一つの記録にしてある。別の台帳の科目が混じっても、出すときに
 * 「いま選べるもの」で絞るので出てこない (`recentIn`)。
 */

/** 勘定科目の役。出金元 (入金先) は勘定科目とは別に覚える。 */
export type RecentRole = "account" | "funding";

/** 端末に覚えておく数。出すのはこのうち先頭のいくつか。 */
const KEEP = 16;

function keyOf(role: RecentRole): string {
  return `boki.entry.recent.${role}`;
}

export function readRecent(role: RecentRole): string[] {
  const written = readLocal(keyOf(role)) ?? "";
  return written.split("\n").filter((account) => account !== "");
}

/** 使った科目を先頭に置いて覚え直す。 */
export function rememberAccount(role: RecentRole, account: string): void {
  if (account === "") return;
  writeLocal(keyOf(role), withRecent(readRecent(role), account).join("\n"));
}

/** 使ったものを先頭に。同じものが前にあれば、そこから抜いて先頭へ移す。 */
export function withRecent(
  recent: readonly string[],
  account: string,
  keep = KEEP,
): string[] {
  return [account, ...recent.filter((each) => each !== account)].slice(0, keep);
}

/**
 * 「最近使用」に出す勘定科目。いま選べるものだけを、覚えた順に並べる。
 *
 * 端末に覚えたものを先に置き、足りない分を台帳の取引で使われている科目
 * (`ledger`、新しい順) で補う。まだ何も記入していない端末でも、いつもの科目が
 * 出る。
 */
export function recentIn(
  recent: readonly string[],
  ledger: readonly string[],
  options: readonly string[],
  limit: number,
): string[] {
  return [...new Set([...recent, ...ledger])]
    .filter((account) => options.includes(account))
    .slice(0, limit);
}
