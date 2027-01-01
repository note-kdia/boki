import { rootNames, type AccountRoots } from "../ledger/accountRoots";
import type { DirectiveJson } from "../ledger/rustledger";
import {
  compareSiblings,
  EMPTY_ACCOUNT_ORDER,
  type AccountOrder,
} from "./accountOrder";

/**
 * 台帳に現れるすべての勘定科目を集め、五科目ごとのツリーへ組む。
 *
 * 貸借対照表や損益計算書は残高・発生がある科目だけを出すが、ここでは残高 0 の科目、
 * 未利用の科目、`close` 済みの過去科目、さらに `open` 漏れで使われている科目まで
 * すべて並べて棚卸しできるようにする。
 */

export type AccountStatus = "open" | "closed" | "unopened" | "group";

export type AccountStatusFilter = "all" | "open" | "closed" | "unused";

export type AccountCatalogNode = {
  /** 完全な勘定科目名。 */
  account: string;
  /** 末尾の区分。ツリー内の表示名。 */
  name: string;
  /** 親のパス。根では空文字。 */
  parent: string;
  /** 根を 0 とした深さ。 */
  depth: number;
  status: AccountStatus;
  openDate?: string;
  openDirective?: DirectiveJson;
  closeDate?: string;
  closeDirective?: DirectiveJson;
  /** `open` で指定された通貨制約。空なら通貨の制限なし。 */
  currencies: string[];
  /** この科目自身が直接登場した取引の件数。 */
  txCount: number;
  /** この科目自身が最後に登場した取引の日付。 */
  lastUsed?: string;
  /** 子孫を含めた取引件数の合計。 */
  totalTxCount: number;
  children: AccountCatalogNode[];
};

export type AccountSection = {
  root: string;
  /** 根自身が開かれていたり取引を持つ場合のノード情報。 */
  node: AccountCatalogNode;
};

type AccountMeta = {
  openDate?: string;
  openDirective?: DirectiveJson;
  closeDate?: string;
  closeDirective?: DirectiveJson;
  currencies: string[];
  txCount: number;
  lastUsed?: string;
  referenced: boolean;
};

function emptyMeta(): AccountMeta {
  return {
    currencies: [],
    txCount: 0,
    referenced: false,
  };
}

/**
 * directives から勘定科目の一覧ツリーを組み立てる。
 *
 * 5つの根（資産・負債・純資産・収入・費用）は台帳の `accountRoots` 順に常に返し、
 * まだ1件も科目がない根でも新規追加の起点としてセクションを保つ。
 */
export function buildAccountCatalog(
  directives: readonly DirectiveJson[],
  roots: AccountRoots,
  order: AccountOrder = EMPTY_ACCOUNT_ORDER,
): AccountSection[] {
  const metas = new Map<string, AccountMeta>();
  const ensure = (account: string): AccountMeta => {
    let meta = metas.get(account);
    if (meta === undefined) {
      meta = emptyMeta();
      metas.set(account, meta);
    }
    return meta;
  };

  for (const directive of directives) {
    switch (directive.type) {
      case "open": {
        const meta = ensure(directive.account);
        meta.openDate = directive.date;
        meta.openDirective = directive;
        meta.currencies = [...directive.currencies];
        meta.referenced = true;
        break;
      }
      case "close": {
        const meta = ensure(directive.account);
        meta.closeDate = directive.date;
        meta.closeDirective = directive;
        meta.referenced = true;
        break;
      }
      case "transaction": {
        // 同じ取引で同じ口座が複数行に出ても 1 件として数える
        const seen = new Set<string>();
        for (const posting of directive.postings) {
          if (seen.has(posting.account)) continue;
          seen.add(posting.account);
          const meta = ensure(posting.account);
          meta.referenced = true;
          meta.txCount += 1;
          if (meta.lastUsed === undefined || directive.date > meta.lastUsed) {
            meta.lastUsed = directive.date;
          }
        }
        break;
      }
      case "balance":
      case "note":
      case "document": {
        ensure(directive.account).referenced = true;
        break;
      }
      case "pad": {
        ensure(directive.account).referenced = true;
        ensure(directive.source_account).referenced = true;
        break;
      }
      default:
        break;
    }
  }

  const nodes = new Map<string, AccountCatalogNode>();
  const nodeAt = (account: string): AccountCatalogNode => {
    const existing = nodes.get(account);
    if (existing !== undefined) return existing;

    const segments = account.split(":");
    const parent = segments.slice(0, -1).join(":");
    const meta = metas.get(account);
    const status = statusOf(meta);

    const node: AccountCatalogNode = {
      account,
      name: segments[segments.length - 1],
      parent,
      depth: segments.length - 1,
      status,
      openDate: meta?.openDate,
      openDirective: meta?.openDirective,
      closeDate: meta?.closeDate,
      closeDirective: meta?.closeDirective,
      currencies: meta?.currencies ?? [],
      txCount: meta?.txCount ?? 0,
      lastUsed: meta?.lastUsed,
      totalTxCount: meta?.txCount ?? 0,
      children: [],
    };
    nodes.set(account, node);

    if (parent !== "") {
      nodeAt(parent).children.push(node);
    }
    return node;
  };

  for (const root of rootNames(roots)) {
    nodeAt(root);
  }
  for (const account of metas.keys()) {
    nodeAt(account);
  }

  const finalize = (node: AccountCatalogNode): AccountCatalogNode => {
    const children = [...node.children]
      .sort((left, right) =>
        compareSiblings(node.account, left.account, right.account, order),
      )
      .map(finalize);
    const totalTxCount =
      node.txCount + children.reduce((sum, child) => sum + child.totalTxCount, 0);
    return { ...node, children, totalTxCount };
  };

  const knownRoots = rootNames(roots);
  const extraRoots = [...nodes.values()]
    .filter((node) => node.depth === 0 && !knownRoots.includes(node.account))
    .map((node) => node.account)
    .sort((a, b) => a.localeCompare(b));

  return [...knownRoots, ...extraRoots].map((root) => ({
    root,
    node: finalize(nodes.get(root)!),
  }));
}

function statusOf(meta: AccountMeta | undefined): AccountStatus {
  if (meta === undefined || !meta.referenced) return "group";
  if (meta.closeDate !== undefined) {
    if (meta.openDate === undefined || meta.closeDate >= meta.openDate) {
      return "closed";
    }
  }
  if (meta.openDate !== undefined) return "open";
  return "unopened";
}

/**
 * 状態と検索語でツリーを絞り込む。
 *
 * 子孫が一致した親は文脈を保つために残す。検索語も状態フィルタも無いときは
 * そのまま返す。
 */
export function filterAccountCatalog(
  sections: readonly AccountSection[],
  {
    status = "all",
    query = "",
  }: {
    status?: AccountStatusFilter;
    query?: string;
  },
): AccountSection[] {
  const needle = query.trim().toLowerCase();
  if (status === "all" && needle === "") return [...sections];

  const matchesNode = (node: AccountCatalogNode): boolean => {
    if (status === "open" && node.status !== "open") return false;
    if (status === "closed" && node.status !== "closed") return false;
    if (status === "unused" && !(node.status === "open" && node.txCount === 0)) {
      return false;
    }
    if (needle !== "") {
      const hay = `${node.account} ${node.currencies.join(" ")}`.toLowerCase();
      if (!hay.includes(needle)) return false;
    }
    return true;
  };

  const prune = (node: AccountCatalogNode): AccountCatalogNode | undefined => {
    const children = node.children
      .map(prune)
      .filter((child): child is AccountCatalogNode => child !== undefined);

    if (node.depth === 0) {
      // 根自身は、配下に一致があるか根自身が直接一致する場合に残す
      const selfMatches = node.status !== "group" && matchesNode(node);
      if (!selfMatches && children.length === 0) return undefined;
      return { ...node, children };
    }

    if (matchesNode(node) || children.length > 0) {
      return { ...node, children };
    }
    return undefined;
  };

  return sections
    .map((section) => {
      const pruned = prune(section.node);
      return pruned === undefined ? undefined : { ...section, node: pruned };
    })
    .filter((section): section is AccountSection => section !== undefined);
}

/**
 * 新規 `open` や `close` を書き込む既定のファイルを選ぶ。
 *
 * 既存の `open` が集まっているファイル（例: `accounts.beancount`）があればそれを
 * 優先し、無ければ通常の書き込み先（`fallback`）を使う。
 */
export function defaultAccountsFile(
  directives: readonly DirectiveJson[],
  candidates: readonly string[],
  fallback: string,
): string {
  const counts = new Map<string, number>();
  for (const directive of directives) {
    if (directive.type !== "open") continue;
    const file = directive.location?.file;
    if (file === undefined || !candidates.includes(file)) continue;
    counts.set(file, (counts.get(file) ?? 0) + 1);
  }

  let best: string | undefined;
  let bestCount = 0;
  for (const [file, count] of counts) {
    if (count > bestCount) {
      best = file;
      bestCount = count;
    }
  }
  return best ?? fallback;
}
