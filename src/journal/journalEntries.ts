import type {
  AmountValue,
  DirectiveJson,
  PostingCostJson,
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
  /** 取引の記号 (`*` や `!`)。取引でない行では空。 */
  flag: string;
  /** 取引でない行の directive 種別 (open, balance …)。取引では undefined。 */
  kind?: string;
  /** この行そのものが持つ金額。balance と price にはあり、取引にはない。 */
  units?: AmountValue;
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
 * directive を仕訳帳の行に均し、新しいものが上に来るように向きを反転する。
 * 家計簿で真っ先に見たいのは直近の出入りだから。
 *
 * 並べ替えはしない。並びを決めるのは rustledger で、`Ledger.fromFiles` は
 * 日付順に並べたものを返す。それはパースエラーのある台帳でも変わらない
 * (include をまたいでも日付順になることを @rustledger/wasm 0.22.0 で確かめた)。
 * ここで並べ直すと順序を決める場所が二つになるので、向きを返すだけにする。
 * 仕訳帳の並びが崩れたら、原因はこの関数ではなく台帳の組み立て側にある。
 *
 * 反転なので、日付が同じ行はその日のなかで台帳に書いた順の逆に並ぶ。beancount は
 * 同日内の順序に意味を与えないので、これは見え方の選択にすぎない。日付の順は
 * `journalEntries.test.ts` が実際の台帳で押さえている。
 */
export function toJournalEntries(
  directives: readonly DirectiveJson[],
): JournalEntry[] {
  return directives.map((directive, index) => toEntry(directive, index)).reverse();
}

function toEntry(directive: DirectiveJson, index: number): JournalEntry {
  const { title, accounts, postings, units } = describe(directive);
  const tags = "tags" in directive ? (directive.tags ?? []) : [];
  const links = "links" in directive ? (directive.links ?? []) : [];

  return {
    id: `${directive.date}-${directive.type}-${index}`,
    date: directive.date,
    directive,
    title,
    flag: directive.type === "transaction" ? directive.flag : "",
    kind: directive.type === "transaction" ? undefined : directive.type,
    units,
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

/** 行の見出し・口座・金額・posting を directive 種別ごとに取り出す。 */
function describe(directive: DirectiveJson): {
  title: string;
  accounts: string[];
  postings: PostingJson[];
  units?: AmountValue;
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
      // 金額は posting と同じ列に置きたいので、見出しには混ぜない
      return {
        title: directive.account,
        accounts: [directive.account],
        postings: [],
        units: directive.amount,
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
        title: directive.currency,
        accounts: [],
        postings: [],
        units: directive.amount,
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

export function amountText(amount: AmountValue): string {
  return `${amount.number} ${amount.currency}`;
}

/**
 * posting の原価と価格注記を beancount の書き方のまま組み立てる。
 *
 * 台帳のテキストと同じ形で見えるほうが、編集して直すときに迷わない。
 * 一単位あたりは `{}`、総額は `{{}}`、価格注記は `@`。
 */
export function costText(posting: PostingJson): string {
  const parts: string[] = [];
  if (posting.cost) parts.push(braced(posting.cost));
  if (posting.price) parts.push(`@ ${amountText(posting.price)}`);
  return parts.join(" ");
}

function braced(cost: PostingCostJson): string {
  const inside = [costNumberText(cost), cost.date, cost.label && `"${cost.label}"`]
    .filter((part) => part !== undefined && part !== "")
    .join(", ");
  // 総額指定だけは二重の波括弧で書く
  return cost.number?.kind === "total" ? `{{${inside}}}` : `{${inside}}`;
}

function costNumberText(cost: PostingCostJson): string {
  const currency = cost.currency ?? "";
  const number = cost.number;
  if (number === undefined) return currency;

  switch (number.kind) {
    case "compound":
      return `${number.per_unit} # ${number.total} ${currency}`;
    case "per_unit_from_total":
      return `${number.per_unit} ${currency}`;
    default:
      return `${number.value} ${currency}`;
  }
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
