import {
  EMPTY_ACCOUNT_ORDER,
  hasCustomOrder,
  sortAccounts,
  type AccountOrder,
} from "../accounts/accountOrder";
import { isUnder, type AccountRoots } from "../ledger/accountRoots";
import { isBokiOption } from "../ledger/bokiOptions";
import { FORECAST_FLAG } from "../ledger/forecast";
import { UNTIL_KEY } from "../plan/expectations";
import { sumByCurrency } from "./amounts";
import type {
  AmountValue,
  DirectiveJson,
  PostingCostJson,
  PostingJson,
  SourceLocationJson,
  TypedValueJson,
} from "../ledger/rustledger";

/**
 * 仕訳帳に並べる行と、その絞り込み。
 *
 * 描くのは `snapshot.directives` そのままで、ここでは表示と絞り込みに必要な
 * 分だけを取り出す。集計はしない (残高や合計は BQL に寄せる)。
 * transaction 以外の directive も同じ時系列に混ぜる。
 */

export type JournalEntry = {
  /** 同じ日付・同じ種別が並ぶので、位置を含めて一意にした識別子。 */
  id: string;
  date: string;
  directive: DirectiveJson;
  /**
   * 一覧の主行に出す見出し。取引では payee と narration をつないだもので、
   * 全文検索と、区切りを描けない場所 (読み上げなど) のための平文。
   */
  title: string;
  /** 取引の支払先。無い取引もある。 */
  payee?: string;
  /** 取引の摘要。無い取引もある。 */
  narration?: string;
  /** 取引の記号 (`*` や `!`)。取引でない行では空。 */
  flag: string;
  /** 取引でない行の directive 種別 (open, balance …)。取引では undefined。 */
  kind?: string;
  /**
   * この行が示す金額。取引ではその取引の損益 (支出と収入の合計)、balance では
   * 表明された残高、price では価格。示す金額が無い行では空。
   * 通貨をまたぐ取引もあるので、通貨ごとに一つずつ並ぶ。
   */
  units: AmountValue[];
  tags: readonly string[];
  links: readonly string[];
  /**
   * 期間の終わり (`until:`)。予算枠に書くもの (`plans/budget_forecast.md`)。
   * 台帳に書いてあれば、意味の分かる形かどうかに関わらずそのまま持つ。
   */
  until?: string;
  /** 展開して見せる posting。transaction 以外は空。 */
  postings: readonly PostingJson[];
  /** この行が触れている口座。絞り込みに使う。 */
  accounts: readonly string[];
  /** 全文検索の対象となる文字列。小文字化済み。 */
  haystack: string;
  /**
   * 台帳のどこに書いてあるか。ファイルと、開始・終了の行 (1 から数え、両端を
   * 含む)。テキストに無い directive (プラグインが合成した open) には付かない。
   */
  location?: SourceLocationJson;
};

/**
 * 種別のトグル。仕訳帳に何を出すかを種別で選ぶ。
 *
 * `cleared` と `pending` と `forecast` は取引の flag (`*` `!` `#`) で、`txn` の
 * 下にある。
 * ここに無い種別 (note, price, pad …) はトグルの対象外で、常に出る。
 */
export type EntryToggle =
  | "open"
  | "close"
  | "txn"
  | "cleared"
  | "pending"
  | "forecast"
  | "balance";

export const ENTRY_TOGGLES: readonly EntryToggle[] = [
  "open",
  "close",
  "txn",
  "cleared",
  "pending",
  "forecast",
  "balance",
];

/** トグルに対応する directive 種別。取引は flag も見るので別扱い。 */
const TOGGLE_BY_KIND: Partial<Record<DirectiveJson["type"], EntryToggle>> = {
  open: "open",
  close: "close",
  balance: "balance",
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
  /** 出さない種別。空なら全部出る。 */
  hidden?: readonly EntryToggle[];
};

/**
 * directive を仕訳帳の行に直し、新しいものが上に来るように向きを反転する関数。
 *
 * `Ledger.fromFiles` が日付順に並べたものを返す (パースエラーのある台帳でも、
 * include をまたいでも。@rustledger/wasm 0.22.0 で確かめた) ので、
 * 並べ替えはせず、向きを反転するだけにする。仕訳帳の並びが崩れたら、原因は
 * この関数ではなく台帳の組み立て側にある。
 *
 * アプリの設定である boki 自身の設定 (boki-option) は外す。
 *
 * 反転なので、日付が同じ行はその日のなかで台帳に書いた順の逆に並ぶ。beancount は
 * 同日内の順序に意味を与えないので、これは見え方の選択にすぎない。日付の順は
 * `journalEntries.test.ts` が実際の台帳で押さえている。
 */
export function toJournalEntries(
  directives: readonly DirectiveJson[],
  roots: AccountRoots,
): JournalEntry[] {
  return directives
    .filter((directive) => !isBokiOption(directive))
    .map((directive, index) => toEntry(directive, index, roots))
    .reverse();
}

function toEntry(
  directive: DirectiveJson,
  index: number,
  roots: AccountRoots,
): JournalEntry {
  const { title, accounts, postings, units } = describe(directive, roots);
  const payee = directive.type === "transaction" ? directive.payee : undefined;
  const narration =
    directive.type === "transaction" ? directive.narration : undefined;
  const tags = "tags" in directive ? (directive.tags ?? []) : [];
  const links = "links" in directive ? (directive.links ?? []) : [];
  const until = "meta" in directive ? directive.meta?.[UNTIL_KEY] : undefined;

  return {
    id: `${directive.date}-${directive.type}-${index}`,
    date: directive.date,
    directive,
    title,
    payee,
    narration,
    flag: directive.type === "transaction" ? directive.flag : "",
    kind: directive.type === "transaction" ? undefined : directive.type,
    units,
    tags,
    links,
    until: typeof until === "string" ? until : undefined,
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
    location: directive.location,
  };
}

/** 日付でまとめた一日分。 */
export type JournalDay = {
  date: string;
  entries: readonly JournalEntry[];
  /** その日の取引の合計。通貨ごとに一つずつ。取引が無い日は空。 */
  total: readonly AmountValue[];
};

/**
 * 並んでいる行を日付でまとめる。並べ替えはしないので、隣り合う同じ日付だけが
 * 一つになる (並びを決めるのは `toJournalEntries` と同じく台帳の側)。
 *
 * 合計に足すのは取引の金額 (損益) だけ。
 */
export function groupByDay(entries: readonly JournalEntry[]): JournalDay[] {
  const days = entries.reduce<{ date: string; entries: JournalEntry[] }[]>(
    (grouped, entry) => {
      const last = grouped.at(-1);
      if (last?.date === entry.date) last.entries.push(entry);
      else grouped.push({ date: entry.date, entries: [entry] });
      return grouped;
    },
    [],
  );

  return days.map((day) => ({
    ...day,
    total: sumByCurrency(
      day.entries
        .filter((entry) => entry.directive.type === "transaction")
        .flatMap((entry) => entry.units),
    ),
  }));
}

/** 行の見出し・口座・金額・posting を directive 種別ごとに取り出す。 */
function describe(
  directive: DirectiveJson,
  roots: AccountRoots,
): {
  title: string;
  accounts: string[];
  postings: PostingJson[];
  units: AmountValue[];
} {
  switch (directive.type) {
    case "transaction":
      return {
        // 支払先と摘要の区切りは CSS で描くので、平文では空白でつなぐだけ
        title: [directive.payee, directive.narration]
          .filter((part) => part !== undefined && part !== "")
          .join(" "),
        accounts: directive.postings.map((posting) => posting.account),
        postings: directive.postings,
        units: profitAndLoss(directive.postings, roots),
      };
    case "balance":
      // 金額は posting と同じ列に置くので、見出しは勘定科目だけにする
      return {
        title: directive.account,
        accounts: [directive.account],
        postings: [],
        units: [directive.amount],
      };
    case "open":
      return {
        title:
          directive.currencies.length > 0
            ? `${directive.account} (${directive.currencies.join(", ")})`
            : directive.account,
        accounts: [directive.account],
        postings: [],
        units: [],
      };
    case "close":
      return {
        title: directive.account,
        accounts: [directive.account],
        postings: [],
        units: [],
      };
    case "pad":
      return {
        title: `${directive.account} ← ${directive.source_account}`,
        accounts: [directive.account, directive.source_account],
        postings: [],
        units: [],
      };
    case "note":
      return {
        title: `${directive.account}: ${directive.comment}`,
        accounts: [directive.account],
        postings: [],
        units: [],
      };
    case "document":
      return {
        title: `${directive.account}: ${directive.path}`,
        accounts: [directive.account],
        postings: [],
        units: [],
      };
    case "commodity":
      return { title: directive.currency, accounts: [], postings: [], units: [] };
    case "price":
      return {
        title: directive.currency,
        accounts: [],
        postings: [],
        units: [directive.amount],
      };
    case "event":
      return {
        title: `${directive.event_type}: ${directive.value}`,
        accounts: [],
        postings: [],
        units: [],
      };
    case "query":
      return {
        title: `${directive.name}: ${directive.query_string}`,
        accounts: [],
        postings: [],
        units: [],
      };
    case "custom":
      return {
        title: [
          directive.custom_type,
          ...(directive.values ?? []).map(customValueText),
        ].join(" "),
        accounts: [],
        postings: [],
        units: [],
      };
  }
}

/** custom directive の値。amount だけ入れ子になっているので取り出す。 */
function customValueText(value: TypedValueJson): string {
  if (value.type === "amount") return amountText(value.value);
  return String(value.value);
}

/**
 * 取引の損益。支出と収入の posting だけを通貨ごとに足す。
 *
 * 口座間の振替のように支出も収入も動かない取引では、0 ではなく空になる。
 *
 * 符号は beancount のまま。支出が正 (流出)、収入が負 (流入) で、展開した
 * posting と符号が一致する。
 */
function profitAndLoss(
  postings: readonly PostingJson[],
  roots: AccountRoots,
): AmountValue[] {
  return sumByCurrency(
    postings
      .filter((posting) => isProfitAndLoss(posting.account, roots))
      .flatMap((posting) => posting.units ?? []),
  );
}

/**
 * 損益に数える口座か。根の名前は台帳が決める (`option "name_expenses" "費用"`)。
 */
function isProfitAndLoss(account: string, roots: AccountRoots): boolean {
  return isUnder(account, roots.expenses) || isUnder(account, roots.income);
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

  const hidden = new Set(criteria.hidden ?? []);

  return entries.filter((entry) => {
    if (!isShownKind(entry, hidden)) return false;
    if (criteria.from !== undefined && entry.date < criteria.from) return false;
    if (criteria.to !== undefined && entry.date > criteria.to) return false;
    if (
      criteria.account !== undefined &&
      criteria.account !== "" &&
      !entry.accounts.some((account) =>
        matchesAccount(account, criteria.account!),
      )
    ) {
      return false;
    }
    return terms.every((term) => entry.haystack.includes(term));
  });
}

/**
 * 種別のトグルで出す行かどうか。
 *
 * 取引は `txn` を切ると flag によらず全部消える。`txn` が入ったままなら、
 * flag ごとのトグル (`*` `!` `#`) で選ぶ。どれにも当たらない flag の取引は、
 * 切るトグルが無いので常に出す。
 */
function isShownKind(
  entry: JournalEntry,
  hidden: ReadonlySet<EntryToggle>,
): boolean {
  if (entry.directive.type === "transaction") {
    if (hidden.has("txn")) return false;
    if (entry.flag === "*") return !hidden.has("cleared");
    if (entry.flag === "!") return !hidden.has("pending");
    if (entry.flag === FORECAST_FLAG) return !hidden.has("forecast");
    return true;
  }

  const toggle = TOGGLE_BY_KIND[entry.directive.type];
  return toggle === undefined || !hidden.has(toggle);
}

/**
 * 口座名の前方一致。`Expenses` は `Expenses:Food` に一致するが、
 * `Expensesfoo` のような別口座には一致させない。
 */
/**
 * 口座の絞り込みに当たるか。`Expenses` は `Expenses:Food` に当たり、
 * `Expensesfoo` には当たらない。
 *
 * 絞り込みだけでなく、当たった明細に印を付けるのにも使う。同じ判定を画面の側で
 * 書き直すと、絞り込みに残った行のうちどれが当たったのかが食い違う。
 */
export function matchesAccount(account: string, prefix: string): boolean {
  return account === prefix || account.startsWith(`${prefix}:`);
}

/** 絞り込みに使える口座名を重複なく集める。並び順が設定されていればそれに従う。 */
export function collectAccounts(
  entries: readonly JournalEntry[],
  accountOrder: AccountOrder = EMPTY_ACCOUNT_ORDER,
  roots?: AccountRoots,
): string[] {
  const unique = [...new Set(entries.flatMap((entry) => entry.accounts))];
  return hasCustomOrder(accountOrder)
    ? sortAccounts(unique, accountOrder, roots)
    : unique.sort();
}
