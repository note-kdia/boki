import type {
  DirectiveJson,
  PostingJson,
  TypedValueJson,
} from "../ledger/rustledger";

/**
 * 仕訳帳に並べる行と、その絞り込み。
 *
 * 描くのは `snapshot.directives` そのままで、ここでは表示と絞り込みに必要な
 * 分だけを取り出す。集計はしない (残高や合計は BQL に寄せる)。
 * transaction 以外の directive も同じ時系列に混ぜる。open や balance が
 * 仕訳の間に見えることが、beancount の台帳を読むうえでの手掛かりになるため。
 */

export type JournalEntry = {
  /** 同じ日付・同じ種別が並ぶので、位置を含めて一意にした識別子。 */
  id: string;
  date: string;
  directive: DirectiveJson;
  /** 一覧の主行に出す見出し。transaction なら payee / narration。 */
  title: string;
  /** 見出しの前に出す短い符号。transaction なら flag、他は directive 種別。 */
  badge: string;
  tags: readonly string[];
  links: readonly string[];
  /** 展開して見せる posting。transaction 以外は空。 */
  postings: readonly PostingJson[];
  /** この行が触れている口座。絞り込みに使う。 */
  accounts: readonly string[];
  /** 全文検索の対象となる文字列。小文字化済み。 */
  haystack: string;
};

export type JournalCriteria = {
  /** 口座名の前方一致。`Expenses` で `Expenses:Food` も含む。 */
  account?: string;
  /** 期間の下限 (この日を含む)。`YYYY-MM-DD`。 */
  from?: string;
  /** 期間の上限 (この日を含む)。`YYYY-MM-DD`。 */
  to?: string;
  /** 空白区切りの全文検索。すべての語を含む行だけが残る。 */
  text?: string;
};

/**
 * directive を日付順の仕訳帳の行に均す。
 *
 * 日付が同じものは台帳に現れた順を保つ。beancount は同日内の順序に意味を
 * 与えないが、書いた順に見えたほうが編集中に追いやすい。
 */
export function toJournalEntries(
  directives: readonly DirectiveJson[],
): JournalEntry[] {
  return directives
    .map((directive, index) => toEntry(directive, index))
    .sort((a, b) => a.date.localeCompare(b.date));
}

function toEntry(directive: DirectiveJson, index: number): JournalEntry {
  const { title, accounts, postings } = describe(directive);
  const tags = "tags" in directive ? (directive.tags ?? []) : [];
  const links = "links" in directive ? (directive.links ?? []) : [];

  return {
    id: `${directive.date}-${directive.type}-${index}`,
    date: directive.date,
    directive,
    title,
    badge: directive.type === "transaction" ? directive.flag : directive.type,
    tags,
    links,
    postings,
    accounts,
    haystack: [
      title,
      ...accounts,
      ...tags.map((tag) => `#${tag}`),
      ...links.map((link) => `^${link}`),
    ]
      .join(" ")
      .toLowerCase(),
  };
}

/** 行の見出し・口座・posting を directive 種別ごとに取り出す。 */
function describe(directive: DirectiveJson): {
  title: string;
  accounts: string[];
  postings: PostingJson[];
} {
  switch (directive.type) {
    case "transaction":
      return {
        title: [directive.payee, directive.narration]
          .filter((part) => part !== undefined && part !== "")
          .join(" — "),
        accounts: directive.postings.map((posting) => posting.account),
        postings: directive.postings,
      };
    case "balance":
      return {
        title: `${directive.account} が ${amountText(directive.amount)} であること`,
        accounts: [directive.account],
        postings: [],
      };
    case "open":
      return {
        title:
          directive.currencies.length > 0
            ? `${directive.account} (${directive.currencies.join(", ")})`
            : directive.account,
        accounts: [directive.account],
        postings: [],
      };
    case "close":
      return { title: directive.account, accounts: [directive.account], postings: [] };
    case "pad":
      return {
        title: `${directive.account} ← ${directive.source_account}`,
        accounts: [directive.account, directive.source_account],
        postings: [],
      };
    case "note":
      return {
        title: `${directive.account}: ${directive.comment}`,
        accounts: [directive.account],
        postings: [],
      };
    case "document":
      return {
        title: `${directive.account}: ${directive.path}`,
        accounts: [directive.account],
        postings: [],
      };
    case "commodity":
      return { title: directive.currency, accounts: [], postings: [] };
    case "price":
      return {
        title: `${directive.currency} = ${amountText(directive.amount)}`,
        accounts: [],
        postings: [],
      };
    case "event":
      return {
        title: `${directive.event_type}: ${directive.value}`,
        accounts: [],
        postings: [],
      };
    case "query":
      return {
        title: `${directive.name}: ${directive.query_string}`,
        accounts: [],
        postings: [],
      };
    case "custom":
      return {
        title: [
          directive.custom_type,
          ...(directive.values ?? []).map(customValueText),
        ].join(" "),
        accounts: [],
        postings: [],
      };
  }
}

/** custom directive の値。amount だけ入れ子になっているので取り出す。 */
function customValueText(value: TypedValueJson): string {
  if (value.type === "amount") return amountText(value.value);
  return String(value.value);
}

export function amountText(amount: {
  number: string;
  currency: string;
}): string {
  return `${amount.number} ${amount.currency}`;
}

/**
 * 条件に合う行だけを残す。指定のない条件は素通しする。
 *
 * 日付は `YYYY-MM-DD` 固定なので辞書順の比較で足りる。
 */
export function filterEntries(
  entries: readonly JournalEntry[],
  criteria: JournalCriteria,
): JournalEntry[] {
  const terms = (criteria.text ?? "")
    .toLowerCase()
    .split(/\s+/)
    .filter((term) => term !== "");

  return entries.filter((entry) => {
    if (criteria.from !== undefined && entry.date < criteria.from) return false;
    if (criteria.to !== undefined && entry.date > criteria.to) return false;
    if (
      criteria.account !== undefined &&
      criteria.account !== "" &&
      !entry.accounts.some((account) => matchesAccount(account, criteria.account!))
    ) {
      return false;
    }
    return terms.every((term) => entry.haystack.includes(term));
  });
}

/**
 * 口座名の前方一致。`Expenses` は `Expenses:Food` に一致するが、
 * `Expensesfoo` のような別口座には一致させない。
 */
function matchesAccount(account: string, prefix: string): boolean {
  return account === prefix || account.startsWith(`${prefix}:`);
}

/** 絞り込みに使える口座名を、台帳に現れる順で重複なく集める。 */
export function collectAccounts(
  entries: readonly JournalEntry[],
): string[] {
  return [...new Set(entries.flatMap((entry) => entry.accounts))].sort();
}
