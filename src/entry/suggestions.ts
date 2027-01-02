import {
  EMPTY_ACCOUNT_ORDER,
  hasCustomOrder,
  sortAccounts,
  type AccountOrder,
} from "../accounts/accountOrder";
import type { AccountRoots } from "../ledger/accountRoots";
import type {
  DirectiveJson,
  LedgerOptions,
  PostingJson,
} from "../ledger/rustledger";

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
 * 台帳の取引を新しい順に並べて返す関数。
 *
 * 先の日付の取引 (見込み) は、まだ起きていないので含めない。同じ日の取引は、
 * 後に書かれているものを新しいとみなす。
 */
function latestTransactions(
  directives: readonly DirectiveJson[],
  today: string,
): Extract<DirectiveJson, { type: "transaction" }>[] {
  return directives
    .filter((directive) => directive.type === "transaction")
    .filter((transaction) => transaction.date <= today)
    .reverse()
    .sort((left, right) =>
      left.date === right.date ? 0 : left.date < right.date ? 1 : -1,
    );
}

/**
 * 最近の取引先。新しい取引から順に、重複なく挙げる。
 *
 * `account` を渡すと、その勘定科目を使った取引の取引先を先に挙げ、足りない分を
 * 台帳全体の最近の取引先で補う。
 */
export function recentPayees(
  directives: readonly DirectiveJson[],
  today: string,
  limit: number,
  account = "",
): string[] {
  const transactions = latestTransactions(directives, today);
  const related = transactions.filter(({ postings }) =>
    postings.some((posting) => posting.account === account),
  );
  const payees = [...related, ...transactions].flatMap(({ payee }) =>
    payee === undefined || payee.trim() === "" ? [] : [payee],
  );
  return [...new Set(payees)].slice(0, limit);
}

/** 簡易入力で「最近使用」を集める対象。 */
export type RecentAccountRole =
  | "expense-account"
  | "expense-funding"
  | "income-account"
  | "income-funding"
  | "balance-account";

function underRoot(account: string, root: string): boolean {
  return account === root || account.startsWith(`${root}:`);
}

function isAccountHolder(account: string, roots: AccountRoots): boolean {
  return underRoot(account, roots.assets) || underRoot(account, roots.liabilities);
}

/**
 * 仕訳の一行が増える側 (+1) か減る側 (-1) か。
 *
 * 金額が省略された行は、同じ取引の残りの行の合計を打ち消す側になる。
 */
function postingSign(
  posting: PostingJson,
  postings: readonly PostingJson[],
): 1 | -1 | 0 {
  if (posting.units !== undefined) {
    const value = Number(posting.units.number);
    return value > 0 ? 1 : value < 0 ? -1 : 0;
  }
  let sum = 0;
  for (const other of postings) {
    if (other.units !== undefined) {
      const value = Number(other.units.number);
      if (!Number.isNaN(value)) sum += value;
    }
  }
  return sum > 0 ? -1 : sum < 0 ? 1 : 0;
}

/**
 * 台帳の直近の取引で使われている勘定科目を、役割ごとに新しい順・重複なく挙げる。
 *
 * 支出の勘定科目に資産・負債を含めて選べるようになったため、支払元としてマイナス側で
 * 使われただけの口座 (財布・銀行) が支出の勘定科目の「最近使用」に混ざらないよう、
 * 仕訳の増減の向きで見分ける。
 */
export function recentLedgerAccounts(
  directives: readonly DirectiveJson[],
  today: string,
  role: RecentAccountRole,
  roots: AccountRoots,
): string[] {
  if (role === "balance-account") {
    const recent = directives
      .filter(
        (directive) =>
          (directive.type === "balance" || directive.type === "transaction") &&
          directive.date <= today,
      )
      .reverse()
      .sort((left, right) =>
        left.date === right.date ? 0 : left.date < right.date ? 1 : -1,
      );
    const accounts = recent.flatMap((directive) => {
      if (directive.type === "balance") return [directive.account];
      if (directive.type === "transaction") {
        return directive.postings
          .map((posting) => posting.account)
          .filter((account) => isAccountHolder(account, roots));
      }
      return [];
    });
    return [...new Set(accounts)];
  }

  const accounts: string[] = [];
  for (const { postings } of latestTransactions(directives, today)) {
    const signed = postings.map((posting) => ({
      account: posting.account,
      sign: postingSign(posting, postings),
    }));
    // 支出・振替の資金元があるか (給与の入金や開始残高と区別する)
    const hasAccountOutflow = signed.some(
      ({ account, sign }) => sign < 0 && isAccountHolder(account, roots),
    );

    for (const { account, sign } of signed) {
      switch (role) {
        case "expense-account":
          if (
            sign > 0 &&
            (underRoot(account, roots.expenses) ||
              (hasAccountOutflow && isAccountHolder(account, roots)))
          ) {
            accounts.push(account);
          }
          break;
        case "expense-funding":
          if (sign < 0 && isAccountHolder(account, roots)) {
            accounts.push(account);
          }
          break;
        case "income-account":
          if (sign < 0 && underRoot(account, roots.income)) {
            accounts.push(account);
          }
          break;
        case "income-funding":
          if (sign > 0 && isAccountHolder(account, roots)) {
            accounts.push(account);
          }
          break;
      }
    }
  }
  return [...new Set(accounts)];
}

/** 一度に出す候補の数。多すぎると選ぶより打つほうが早くなる。 */
const MATCH_LIMIT = 16;

/**
 * 打った字で候補を絞る。頭から一致するものを先に出す。
 *
 * 勘定科目は `Expenses:Food` のように連なるので、途中の語で引きたいこともある
 * (`food` で `Expenses:Food`)。頭一致を先に、それ以外を後に置く。
 */
export function matchOptions(
  options: readonly string[],
  value: string,
): string[] {
  const text = value.trim().toLowerCase();
  if (text === "") return options.slice(0, MATCH_LIMIT);

  const heads: string[] = [];
  const rest: string[] = [];
  for (const option of options) {
    const lower = option.toLowerCase();
    if (lower.startsWith(text)) heads.push(option);
    else if (lower.includes(text)) rest.push(option);
  }

  return [...heads, ...rest].slice(0, MATCH_LIMIT);
}

function sorted(values: Set<string>): string[] {
  return [...values].sort((left, right) => left.localeCompare(right));
}
