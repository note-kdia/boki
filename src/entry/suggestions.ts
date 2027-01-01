import {
  EMPTY_ACCOUNT_ORDER,
  hasCustomOrder,
  sortAccounts,
  type AccountOrder,
} from "../accounts/accountOrder";
import type { AccountRoots } from "../ledger/accountRoots";
import type { DirectiveJson, LedgerOptions } from "../ledger/rustledger";

/**
 * 記入のときに挙げる候補。
 *
 * 何を挙げるかは台帳が決める。open した勘定科目、これまでに書いた支払先や
 * タグ、使っている通貨。手で打たずに済むだけでなく、綴りの揺れ (`Expenses:Food`
 * と `Expenses:食費` が混ざる) を防ぐ意味がある。
 *
 * 補完 (`ledgerClient.complete`) はエディタ向けで、テキストのカーソル位置から
 * 文脈を判断する。欄の分かれたフォームでは、欄そのものが文脈になる。
 */

export type EntrySuggestions = {
  /** open している勘定科目と、実際に使われている勘定科目。 */
  accounts: string[];
  /** 台帳で使われている通貨。運用通貨を先頭に置く。 */
  currencies: string[];
  payees: string[];
  tags: string[];
  links: string[];
};

export function collectSuggestions(
  directives: readonly DirectiveJson[],
  options?: LedgerOptions,
  accountOrder: AccountOrder = EMPTY_ACCOUNT_ORDER,
  roots?: AccountRoots,
): EntrySuggestions {
  const accounts = new Set<string>();
  const currencies = new Set<string>();
  const payees = new Set<string>();
  const tags = new Set<string>();
  const links = new Set<string>();

  for (const directive of directives) {
    if ("account" in directive) accounts.add(directive.account);
    if (directive.type === "open") {
      for (const currency of directive.currencies) currencies.add(currency);
    }
    if (directive.type === "transaction") {
      if (directive.payee !== undefined) payees.add(directive.payee);
      for (const tag of directive.tags) tags.add(tag);
      for (const link of directive.links) links.add(link);
      for (const posting of directive.postings) {
        accounts.add(posting.account);
        if (posting.units !== undefined) currencies.add(posting.units.currency);
      }
    }
  }

  return {
    accounts: hasCustomOrder(accountOrder)
      ? sortAccounts([...accounts], accountOrder, roots)
      : sorted(accounts),
    // 運用通貨を先に出す
    currencies: [
      ...(options?.operating_currencies ?? []),
      ...sorted(currencies).filter(
        (currency) => !(options?.operating_currencies ?? []).includes(currency),
      ),
    ],
    payees: sorted(payees),
    tags: sorted(tags),
    links: sorted(links),
  };
}

/**
 * 最近の取引先。新しい取引から順に、重複なく挙げる。
 *
 * 先の日付の取引 (見込み) は、まだ払っていない相手なので数えない。同じ日の取引は、
 * 後に書かれているものを新しいとみなす。
 */
export function recentPayees(
  directives: readonly DirectiveJson[],
  today: string,
  limit: number,
): string[] {
  const payees = directives
    .filter((directive) => directive.type === "transaction")
    .filter((transaction) => transaction.date <= today)
    .reverse()
    .sort((left, right) =>
      left.date === right.date ? 0 : left.date < right.date ? 1 : -1,
    )
    .flatMap(({ payee }) =>
      payee === undefined || payee.trim() === "" ? [] : [payee],
    );
  return [...new Set(payees)].slice(0, limit);
}

function sorted(values: Set<string>): string[] {
  return [...values].sort((left, right) => left.localeCompare(right));
}
