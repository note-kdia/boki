import type { AccountRoots } from "../ledger/accountRoots";
import type {
  BalanceDraft,
  EntryDraft,
  PostingDraft,
  TransactionDraft,
} from "./draft";

/**
 * 簡易の記入が持つ状態と、そこから作る draft。
 *
 * 簡易は「金額をまず打ち、次にどこからどこへかを選ぶ」二段の記入で、書けるのは
 * 家計簿でいちばん数の多い形だけに絞る (支出・収入と、残高の宣言)。それ以外は
 * 詳細のフォームに移ってもらう。
 *
 * 金額はどの向きでも正の数で打つ。符号は台帳の作法 (支出は費用が借方、収入は
 * 収入が貸方) の話で、打つ人の関心ではない。片側の金額を空けて beancount に
 * 帳尻を任せれば、符号を打たずに済む。
 *
 * 通貨も状態に持つ。既定は台帳の通貨だが、旅先の記入もここで書けるように、
 * 金額の脇で打ち替えられる。
 *
 * 作るのは詳細のフォームと同じ draft なので、下の層 (`validateDraft` →
 * `formatEntry` → `addEntry`) は何も変わらない。詳細へ移るときも、この draft を
 * そのまま `EntryForm` の seed に渡せる。
 */

export type SimpleKind = "transaction" | "balance";

/** 取引の向き。いずれ振替を足す。 */
export type SimpleDirection = "expense" | "income";

export type SimpleState = {
  kind: SimpleKind;
  direction: SimpleDirection;
  /** 打った文字列のまま。 */
  amount: string;
  /** 既定は台帳の通貨。金額の脇で打ち替えられる。 */
  currency: string;
  /** `YYYY-MM-DD`。 */
  date: string;
  /** 支出なら費用の科目、収入なら収入の科目、残高なら口座。 */
  account: string;
  /** 支出なら出金元、収入なら入金先。残高では使わない。 */
  funding: string;
  payee: string;
  narration: string;
};

export function emptySimple(date: string, currency: string): SimpleState {
  return {
    kind: "transaction",
    direction: "expense",
    amount: "",
    currency,
    date,
    account: "",
    funding: "",
    payee: "",
    narration: "",
  };
}

export function simpleDraft(state: SimpleState): TransactionDraft | BalanceDraft {
  if (state.kind === "balance") {
    return {
      type: "balance",
      date: state.date,
      account: state.account,
      amount: state.amount,
      currency: state.currency,
    };
  }

  // 金額を持つのは、支出なら費用の科目、収入なら入金先。相手側は空けておき、
  // その額 (符号は逆) を beancount に埋めさせる
  const booked = state.direction === "expense" ? state.account : state.funding;
  const other = state.direction === "expense" ? state.funding : state.account;

  return {
    type: "transaction",
    date: state.date,
    flag: "*",
    payee: state.payee,
    narration: state.narration,
    tags: [],
    links: [],
    postings: [
      { account: booked, amount: state.amount, currency: state.currency },
      { account: other, amount: "", currency: "" },
    ],
  };
}

/**
 * 詳細のフォームで打ちかけの記入を、簡易の状態に写す。
 *
 * 簡易で表せる形は狭い (支出・収入の二明細と、残高の宣言) ので、写せない分が
 * 出る。何が落ちるかを人に訊いてから移れるように、写した状態と「落ちたものが
 * あるか」を一緒に返す。落ちるのは、記号 (`!` `#`)、タグ、リンク、三つ以上の
 * 明細、両側に打った金額、口座を開く・閉じる・残高調整といった種別。
 *
 * 渡す通貨は既定で、打ってあればそちらを持っていく。
 *
 * 打っていない欄は落ちたことにしない。書き始めた直後に切り替えたときに、何も
 * 失っていないのに訊かれるのを避けるため。
 */
export function simpleFrom(
  draft: EntryDraft,
  currency: string,
  roots: AccountRoots,
): { state: SimpleState; lost: boolean } {
  const empty = emptySimple(draft.date, currency);

  switch (draft.type) {
    case "balance":
      return {
        state: {
          ...empty,
          kind: "balance",
          account: draft.account,
          amount: draft.amount,
          currency: written(draft.currency, currency),
        },
        lost: false,
      };
    case "transaction":
      return fromTransaction(draft, empty, roots);
    case "open":
      return {
        state: empty,
        lost: draft.account !== "" || draft.currencies.length > 0,
      };
    case "close":
      return { state: empty, lost: draft.account !== "" };
    case "pad":
      return { state: empty, lost: draft.account !== "" || draft.source !== "" };
  }
}

function fromTransaction(
  draft: TransactionDraft,
  empty: SimpleState,
  roots: AccountRoots,
): { state: SimpleState; lost: boolean } {
  const state = { ...empty, payee: draft.payee, narration: draft.narration };
  // 簡易には置き場所の無い欄。打ってあれば落ちる
  const dropped =
    draft.flag !== "*" || draft.tags.length > 0 || draft.links.length > 0;

  if (draft.postings.length === 0) return { state, lost: dropped };

  // 金額を持つ明細と、その相手。簡易はこの二つしか持てない
  const booked =
    draft.postings.find((posting) => posting.amount !== "") ?? draft.postings[0];
  const other = draft.postings.find((posting) => posting !== booked);
  const shaped =
    draft.postings.length <= 2 &&
    draft.postings.filter((posting) => posting.amount !== "").length <= 1 &&
    (other === undefined || (other.amount === "" && other.currency === ""));

  // 打ってある通貨はそのまま持っていく。空欄なら台帳の通貨のまま
  state.currency = written(booked.currency, empty.currency);

  // 形が違う。持っていけるのは金額まで
  if (!shaped) return { state: { ...state, amount: booked.amount }, lost: true };

  // まだ勘定科目を打っていない。向きは決めようがないので、既定のまま渡す
  if (booked.account === "" && (other?.account ?? "") === "") {
    return { state: { ...state, amount: booked.amount }, lost: dropped };
  }

  const pair = asPair(booked, other, roots);
  if (pair === undefined) {
    return { state: { ...state, amount: booked.amount }, lost: true };
  }

  return { state: { ...state, amount: booked.amount, ...pair }, lost: dropped };
}

/**
 * 金額を持つ側の根から、支出か収入かを決める。
 *
 * 金額が費用の科目にあれば支出、資産か負債の科目にあれば収入。相手側も、支出
 * なら財布・口座・カード、収入なら収入の科目でなければならない。資産から資産への
 * 振替は、どちらの向きでもないので簡易では表せない。
 */
function asPair(
  booked: PostingDraft,
  other: PostingDraft | undefined,
  roots: AccountRoots,
): Pick<SimpleState, "direction" | "account" | "funding"> | undefined {
  const from = other?.account ?? "";

  if (
    isUnder(booked.account, [roots.expenses]) &&
    isUnder(from, [roots.assets, roots.liabilities, ""])
  ) {
    return { direction: "expense", account: booked.account, funding: from };
  }
  if (
    isUnder(booked.account, [roots.assets, roots.liabilities]) &&
    isUnder(from, [roots.income, ""])
  ) {
    return { direction: "income", account: from, funding: booked.account };
  }
  return undefined;
}

/** その根の下にあるか。根に "" を混ぜると、まだ打っていない相手も通る。 */
function isUnder(account: string, roots: readonly string[]): boolean {
  return roots.some((root) =>
    root === "" ? account === "" : account === root || account.startsWith(`${root}:`),
  );
}

/** 打ってある通貨。空欄はまだ決めていないだけなので、既定のままにする。 */
function written(currency: string, fallback: string): string {
  return currency === "" ? fallback : currency;
}
