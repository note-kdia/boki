import stringWidth from "string-width";

/**
 * 勘定科目のタイルに出す名前。
 *
 * 勘定科目は後ろの区分ほど具体的なので、タイルに入りきらない名前は先頭側を
 * 省略し、末尾を必ず残す。CSS の `direction: rtl` による先頭省略は、日本語と `:`
 * の並び順を崩すので使わない。
 */

/**
 * タイルの二行に収まる桁数 (全角を 2 桁と数える)。
 *
 * 幅 360px の画面でタイルの一行に入るのは、1rem の全角 6 文字 (12 桁)。二行で
 * 24 桁だが、句読点や小書き文字の禁則で行末が空くことがあるので、1 文字分の
 * 余裕を引く。
 */
export const MAX_TILE_COLUMNS = 22;

const ELLIPSIS = "…";
/** 和文フォントでは `…` が全角の幅で描かれる。 */
const ELLIPSIS_COLUMNS = 2;

const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });

/** `maxColumns` 桁に収まらない名前の先頭側を削り、`…` を付けて返す関数。 */
export function trimStartToWidth(label: string, maxColumns: number): string {
  if (stringWidth(label) <= maxColumns) return label;

  const characters = [...graphemes.segment(label)].map(
    ({ segment }) => segment,
  );
  const start = characters.findIndex(
    (_, index) =>
      stringWidth(characters.slice(index).join("")) + ELLIPSIS_COLUMNS <=
      maxColumns,
  );
  return ELLIPSIS + (start < 0 ? "" : characters.slice(start).join(""));
}

/** 根の区分を除いた名前 (`費用:食費:食品` なら `食費:食品`)。根そのものは変えない。 */
export function withoutRoot(account: string): string {
  return account.slice(account.indexOf(":") + 1);
}

/**
 * 並べて表示する勘定科目の、根を除いた名前。
 *
 * 根を除くと同じ名前になる科目 (`Assets:Card` と `Liabilities:Card`) は、
 * 見分けられるよう根を付けたままにする。
 */
export function rootlessNames(
  accounts: readonly string[],
): ReadonlyMap<string, string> {
  const names = accounts.map(withoutRoot);
  return new Map(
    accounts.map((account, index) => {
      const name = names[index];
      const unique = names.indexOf(name) === names.lastIndexOf(name);
      return [account, unique ? name : account];
    }),
  );
}
