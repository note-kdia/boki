import { includedFiles } from "./includedFiles";
import type { FileMap } from "./rustledger";

/**
 * 勘定科目の根の名前。
 *
 * beancount は `option "name_assets" "資産"` で根の名前を変えられる。名前を
 * 変えると、変えた側の英語名は使えなくなる (E1005)。
 *
 * rustledger の `getOptions()` が `operating_currencies` と `title` しか返さない
 * ことを前提に、名前は台帳のテキストから読む。書く位置は問われない (include 先
 * でも、使ったあとの行でも効くことを確かめた) ので、こちらも順を気にせず拾う。
 */

export type AccountType =
  | "assets"
  | "liabilities"
  | "equity"
  | "income"
  | "expenses";

export type AccountRoots = Record<AccountType, string>;

/** beancount の既定。`name_*` を書いていない台帳はこのまま。 */
export const DEFAULT_ACCOUNT_ROOTS: AccountRoots = {
  assets: "Assets",
  liabilities: "Liabilities",
  equity: "Equity",
  income: "Income",
  expenses: "Expenses",
};

/** 貸借対照表に載る側 (残高)。残りは損益計算書に載る側 (増減)。 */
export const BALANCE_SHEET_TYPES: AccountType[] = [
  "assets",
  "liabilities",
  "equity",
];

const TYPES = Object.keys(DEFAULT_ACCOUNT_ROOTS) as AccountType[];

/** `option "name_assets" "資産"`。行頭から始まるものだけを見る (コメントは `;`)。 */
const NAME_OPTION = /^option\s+"name_([a-z]+)"\s+"([^"\n]+)"/gm;

/** 台帳のテキストから根の名前を読む。書いていないものは既定のまま。 */
export function readAccountRoots(
  files: FileMap,
  entryPoint: string,
): AccountRoots {
  const roots = { ...DEFAULT_ACCOUNT_ROOTS };

  for (const path of includedFiles(files, entryPoint)) {
    for (const [, key, name] of (files[path] ?? "").matchAll(NAME_OPTION)) {
      // 同じキーを二度書いたら、後に書いたほうが効く
      if (isAccountType(key)) roots[key] = name;
    }
  }

  return roots;
}

/** その勘定科目がどの種別か。根が台帳の名前と合わなければ undefined。 */
export function accountTypeOf(
  account: string,
  roots: AccountRoots,
): AccountType | undefined {
  return TYPES.find((type) => isUnder(account, roots[type]));
}

/** 台帳で使える五つの名前。beancount の並び順。 */
export function rootNames(roots: AccountRoots): string[] {
  return TYPES.map((type) => roots[type]);
}

/** その根の下にあるか。`Expenses` は `Expenses:Food` に一致し、`Expensesfoo` には一致しない。 */
export function isUnder(account: string, root: string): boolean {
  return account === root || account.startsWith(`${root}:`);
}

function isAccountType(key: string): key is AccountType {
  return (TYPES as string[]).includes(key);
}
