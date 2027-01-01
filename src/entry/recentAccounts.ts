import { readLocal, writeLocal } from "../ui/localMemory";

/**
 * 最近使った勘定科目。選択画面の頭に出す。
 *
 * 家計簿で使う科目は数が多くても、実際に打つのはいつも同じ数個なので、それを
 * 選択画面の頭に出す。並びはこの端末で最後に選んだ順で、台帳からは作れないので、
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

/** 覚えているもののうち、いま選べるものだけを、覚えた順に。 */
export function recentIn(
  recent: readonly string[],
  options: readonly string[],
  limit: number,
): string[] {
  return recent.filter((account) => options.includes(account)).slice(0, limit);
}

/**
 * 一覧を開かずに選べるよう、欄の下に最初から出しておく候補。
 *
 * 最近使ったものを先頭に置き、足りない分は選べる科目を並び順の上から補う。
 * まだ何も記入していない端末でも、候補が空にならない。
 */
export function quickAccounts(
  recent: readonly string[],
  options: readonly string[],
  limit: number,
): string[] {
  const lately = recentIn(recent, options, limit);
  return [
    ...lately,
    ...options.filter((account) => !lately.includes(account)),
  ].slice(0, limit);
}

/**
 * 候補に出す短い名前。末尾の区分だけにし、同じ名前になるものがあるときだけ、
 * 区別が付くところまで親を含める。
 */
export function shortName(account: string, among: readonly string[]): string {
  const segments = account.split(":");
  const others = among
    .filter((each) => each !== account)
    .map((each) => each.split(":"));
  const tail = (of: readonly string[], depth: number) =>
    of.slice(-depth).join(":");

  const enough = segments
    .map((_, index) => index + 1)
    .find((depth) =>
      others.every((other) => tail(other, depth) !== tail(segments, depth)),
    );
  return enough === undefined ? account : tail(segments, enough);
}
