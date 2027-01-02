import { rootNames, type AccountRoots } from "../ledger/accountRoots";
import {
  EMPTY_ACCOUNT_APPEARANCE,
  readAppearance,
  type AccountAppearanceMap,
} from "./accountAppearance";

/**
 * 勘定科目の表示順。台帳ディレクトリの `accounts.json` に保存し、git で同期する。
 * 同じファイルにアイコンと色 (`accountAppearance.ts`) も入っている。
 *
 * 親のパス（例: `"Expenses"` や `"Assets:Bank"`）ごとに、その直下の子パスを並べた
 * 配列を持つ。階層ごとに管理することで、親を動かしたときに子孫もまとめて追従し、
 * 新たに追加された科目は既存の並びを壊さず末尾に自然な順で収まる。
 */

export const ACCOUNTS_FILE = "accounts.json";

/** 親パス → その直下にある子パスの並び。 */
export type AccountOrder = Readonly<Record<string, readonly string[]>>;

export const EMPTY_ACCOUNT_ORDER: AccountOrder = {};

/** `accounts.json` の中身。 */
export type AccountSettings = {
  order: AccountOrder;
  appearance: AccountAppearanceMap;
};

export const EMPTY_ACCOUNT_SETTINGS: AccountSettings = {
  order: EMPTY_ACCOUNT_ORDER,
  appearance: EMPTY_ACCOUNT_APPEARANCE,
};

export function hasCustomOrder(order: AccountOrder): boolean {
  return Object.keys(order).length > 0;
}

/**
 * `accounts.json` を読む。無ければ空、壊れていれば読める部分だけを採る。
 */
export function parseAccountSettings(text: string | undefined): AccountSettings {
  if (text === undefined || text.trim() === "") return EMPTY_ACCOUNT_SETTINGS;

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return EMPTY_ACCOUNT_SETTINGS;
  }

  if (typeof parsed !== "object" || parsed === null) return EMPTY_ACCOUNT_SETTINGS;
  const { order, appearance } = parsed as {
    order?: unknown;
    appearance?: unknown;
  };
  return { order: readOrder(order), appearance: readAppearance(appearance) };
}

/** `accounts.json` から並び順だけを読む。 */
export function parseAccountOrder(text: string | undefined): AccountOrder {
  return parseAccountSettings(text).order;
}

function readOrder(raw: unknown): AccountOrder {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return EMPTY_ACCOUNT_ORDER;
  }

  const result: Record<string, string[]> = {};
  for (const [parent, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!Array.isArray(value)) continue;
    const cleaned: string[] = [];
    const seen = new Set<string>();
    for (const item of value) {
      if (typeof item !== "string" || item === "" || seen.has(item)) continue;
      seen.add(item);
      cleaned.push(item);
    }
    if (cleaned.length > 0) result[parent] = cleaned;
  }
  return result;
}

/**
 * `accounts.json` へ書く JSON。git の差分が読みやすいようキーを安定ソートする。
 *
 * ファイル全体を書き直すので、並び順とアイコンの片方だけを変えるときも両方を渡す。
 * アイコンを一つも選んでいなければ `appearance` は書かない。
 */
export function formatAccountSettings({
  order,
  appearance,
}: AccountSettings): string {
  const sortedOrder = sortedByKey(order).filter(([, list]) => list.length > 0);
  const sortedAppearance = sortedByKey(appearance).map(
    ([account, { icon, color }]) => [account, { icon, color }] as const,
  );
  const content = {
    version: 1,
    order: Object.fromEntries(sortedOrder),
    ...(sortedAppearance.length > 0 && {
      appearance: Object.fromEntries(sortedAppearance),
    }),
  };
  return `${JSON.stringify(content, null, 2)}\n`;
}

/** 並び順だけの `accounts.json`。 */
export function formatAccountOrder(order: AccountOrder): string {
  return formatAccountSettings({ order, appearance: EMPTY_ACCOUNT_APPEARANCE });
}

function sortedByKey<T>(record: Readonly<Record<string, T>>): [string, T][] {
  return Object.entries(record).sort(([a], [b]) => a.localeCompare(b));
}

/**
 * 同じ親を持つ二つの子パスを比べる。
 *
 * `order[parent]` に載っているものをその順で先に出し、まだ載っていないものは
 * 名前の順に続ける。
 */
export function compareSiblings(
  parent: string,
  left: string,
  right: string,
  order: AccountOrder,
): number {
  const list = order[parent];
  if (list !== undefined && list.length > 0) {
    const leftIndex = list.indexOf(left);
    const rightIndex = list.indexOf(right);
    if (leftIndex !== -1 && rightIndex !== -1) {
      return leftIndex - rightIndex;
    }
    if (leftIndex !== -1) return -1;
    if (rightIndex !== -1) return 1;
  }
  const leftName = lastSegment(left);
  const rightName = lastSegment(right);
  return leftName.localeCompare(rightName);
}

/**
 * 二つの勘定科目パスを、根から階層ごとに比べる。
 *
 * 最初に分岐する深さで `compareSiblings` を使うため、ツリー表示（簡易入力・
 * 勘定科目一覧・貸借対照表・損益計算書）とフラット一覧（サジェスト候補）で
 * 並びが完全に一致する。
 */
export function compareAccounts(
  left: string,
  right: string,
  order: AccountOrder,
  roots?: AccountRoots,
): number {
  if (left === right) return 0;

  const leftParts = left.split(":");
  const rightParts = right.split(":");
  const limit = Math.min(leftParts.length, rightParts.length);

  for (let depth = 0; depth < limit; depth++) {
    if (leftParts[depth] === rightParts[depth]) continue;

    if (depth === 0) {
      if (roots !== undefined) {
        const names = rootNames(roots);
        const li = names.indexOf(leftParts[0]);
        const ri = names.indexOf(rightParts[0]);
        if (li !== -1 && ri !== -1) return li - ri;
        if (li !== -1) return -1;
        if (ri !== -1) return 1;
      }
      return leftParts[0].localeCompare(rightParts[0]);
    }

    const parent = leftParts.slice(0, depth).join(":");
    const leftPrefix = leftParts.slice(0, depth + 1).join(":");
    const rightPrefix = rightParts.slice(0, depth + 1).join(":");
    return compareSiblings(parent, leftPrefix, rightPrefix, order);
  }

  return leftParts.length - rightParts.length;
}

/** 勘定科目の配列を並び替えた新しい配列を返す。 */
export function sortAccounts(
  accounts: readonly string[],
  order: AccountOrder,
  roots?: AccountRoots,
): string[] {
  return [...accounts].sort((left, right) =>
    compareAccounts(left, right, order, roots),
  );
}

/**
 * ある親の下で並んでいる兄弟 `siblings` のうち `fromIndex` を `toIndex` へ移した
 * 新しい `AccountOrder` を返す。範囲外・同じ位置ならそのまま返す。
 */
export function moveSibling(
  order: AccountOrder,
  parent: string,
  siblings: readonly string[],
  fromIndex: number,
  toIndex: number,
): AccountOrder {
  if (
    fromIndex === toIndex ||
    fromIndex < 0 ||
    toIndex < 0 ||
    fromIndex >= siblings.length ||
    toIndex >= siblings.length
  ) {
    return order;
  }

  const next = [...siblings];
  const [moved] = next.splice(fromIndex, 1);
  next.splice(toIndex, 0, moved);

  return {
    ...order,
    [parent]: next,
  };
}

function lastSegment(account: string): string {
  const index = account.lastIndexOf(":");
  return index === -1 ? account : account.slice(index + 1);
}
