import { describe, expect, it } from "vitest";

import {
  validateDraft,
  type BalanceDraft,
  type EntryDraft,
  type OpenDraft,
  type TransactionDraft,
} from "./draft";
import {
  DEFAULT_ACCOUNT_ROOTS,
  readAccountRoots,
} from "../ledger/accountRoots";

/**
 * フォームに書き込まれたものを、テキストに直す前に確かめる仕様。
 *
 * ここで見るのはこの一件だけで判じられることに限る。未 open の勘定科目や
 * 貸借の不一致は台帳全体を見ないと分からないので、ここでは通し、保存したあとの
 * 誤り一覧で見る。「とりあえず記録する」を止めないための切り分け。
 */

/**
 * 既定の根 (Assets, Liabilities, …) を使っている台帳での検査。根の名前を
 * 変えた台帳は、最後の describe で見る。
 */
const validate = (draft: EntryDraft) =>
  validateDraft(draft, DEFAULT_ACCOUNT_ROOTS);

/** 買い物を一件書いた、ごく普通の記入。 */
function shopping(override: Partial<TransactionDraft> = {}): TransactionDraft {
  return {
    type: "transaction",
    date: "2025-01-28",
    flag: "*",
    payee: "スーパー",
    narration: "食料品",
    tags: [],
    links: [],
    postings: [
      { account: "Expenses:Food", amount: "4200", currency: "JPY" },
      { account: "Assets:Bank:Yucho", amount: "", currency: "" },
    ],
    ...override,
  };
}

describe("そのまま書ける記入", () => {
  it("買い物を一件書いただけなら、何も言われない", () => {
    expect(validate(shopping())).toEqual([]);
  });

  it("片方の金額を省いてよい (帳尻は beancount が合わせる)", () => {
    const draft = shopping();
    expect(draft.postings[1].amount).toBe("");
    expect(validate(draft)).toEqual([]);
  });

  it("桁区切りを打ち込んでも、数として受け取る", () => {
    const draft = shopping({
      postings: [
        { account: "Expenses:Rent", amount: "85,000", currency: "JPY" },
        { account: "Assets:Bank:Yucho", amount: "", currency: "" },
      ],
    });

    expect(validate(draft)).toEqual([]);
  });

  it("支払先も摘要もタグも無い記入は、それだけで駄目にはならない", () => {
    expect(validate(shopping({ payee: "", narration: "" }))).toEqual([]);
  });
});

describe("日付", () => {
  it("空のままでは書けない", () => {
    expect(validate(shopping({ date: "" }))).toEqual([
      { field: "date", reason: "missing" },
    ]);
  });

  it("2 月 30 日のような、形は合っていても無い日は撥ねる", () => {
    expect(validate(shopping({ date: "2025-02-30" }))).toEqual([
      { field: "date", reason: "date_format" },
    ]);
  });

  it("日本の書き方で打つと撥ねる (台帳の日付は YYYY-MM-DD だけ)", () => {
    expect(validate(shopping({ date: "2025/01/28" }))).toEqual([
      { field: "date", reason: "date_format" },
    ]);
  });
});

describe("勘定科目", () => {
  it("空のままでは書けない", () => {
    const draft = shopping({
      postings: [
        { account: "", amount: "4200", currency: "JPY" },
        { account: "Assets:Bank:Yucho", amount: "", currency: "" },
      ],
    });

    expect(validate(draft)).toEqual([
      { field: "account", index: 0, reason: "missing" },
    ]);
  });

  it("根が五つのどれでもないものは撥ねる", () => {
    const draft = shopping({
      postings: [
        { account: "Food:Groceries", amount: "4200", currency: "JPY" },
        { account: "Assets:Bank:Yucho", amount: "", currency: "" },
      ],
    });

    expect(validate(draft)).toEqual([
      { field: "account", index: 0, reason: "account_name" },
    ]);
  });

  it("日本語の勘定科目は書ける (台帳が受けるため)", () => {
    const draft = shopping({
      postings: [
        { account: "Expenses:食費:外食", amount: "4200", currency: "JPY" },
        { account: "Assets:Bank:Yucho", amount: "", currency: "" },
      ],
    });

    expect(validate(draft)).toEqual([]);
  });

  it("中黒を含む勘定科目は書ける (非 ASCII の記号は台帳が受ける)", () => {
    const draft = shopping({
      postings: [
        {
          account: "Expenses:音楽:カラオケ・スタジオ",
          amount: "4200",
          currency: "JPY",
        },
        { account: "Assets:Bank:Yucho", amount: "", currency: "" },
      ],
    });

    expect(validate(draft)).toEqual([]);
  });

  it("語をつなぐ記号はハイフンだけ (下線は台帳が受けない)", () => {
    const draft = shopping({
      postings: [
        { account: "Expenses:Food_and_drink", amount: "4200", currency: "JPY" },
        { account: "Assets:Bank:Yucho", amount: "", currency: "" },
      ],
    });

    expect(validate(draft)).toEqual([
      { field: "account", index: 0, reason: "account_name" },
    ]);
  });

  it("区分の頭が長音符のものは撥ねる (台帳が読めないため)", () => {
    const draft = shopping({
      postings: [
        { account: "Expenses:ーメン", amount: "4200", currency: "JPY" },
        { account: "Assets:Bank:Yucho", amount: "", currency: "" },
      ],
    });

    expect(validate(draft)).toEqual([
      { field: "account", index: 0, reason: "account_name" },
    ]);
  });

  it("区分の頭が小文字のものは撥ねる (台帳が読めないため)", () => {
    const draft = shopping({
      postings: [
        { account: "Expenses:food", amount: "4200", currency: "JPY" },
        { account: "Assets:Bank:Yucho", amount: "", currency: "" },
      ],
    });

    expect(validate(draft)).toEqual([
      { field: "account", index: 0, reason: "account_name" },
    ]);
  });
});

describe("金額と通貨", () => {
  it("数でないものは撥ねる", () => {
    const draft = shopping({
      postings: [
        { account: "Expenses:Food", amount: "四千二百", currency: "JPY" },
        { account: "Assets:Bank:Yucho", amount: "", currency: "" },
      ],
    });

    expect(validate(draft)).toEqual([
      { field: "amount", index: 0, reason: "amount_number" },
    ]);
  });

  it("金額を書いたのに通貨が無ければ、通貨を求める", () => {
    const draft = shopping({
      postings: [
        { account: "Expenses:Food", amount: "4200", currency: "" },
        { account: "Assets:Bank:Yucho", amount: "", currency: "" },
      ],
    });

    expect(validate(draft)).toEqual([
      { field: "currency", index: 0, reason: "missing" },
    ]);
  });

  it("通貨だけ選んで金額を打ち忘れたら、金額を求める", () => {
    const draft = shopping({
      postings: [
        { account: "Expenses:Food", amount: "4200", currency: "JPY" },
        { account: "Assets:Bank:Yucho", amount: "", currency: "JPY" },
      ],
    });

    expect(validate(draft)).toEqual([
      { field: "amount", index: 1, reason: "missing" },
    ]);
  });

  it("小文字の通貨は撥ねる", () => {
    const draft = shopping({
      postings: [
        { account: "Expenses:Food", amount: "4200", currency: "jpy" },
        { account: "Assets:Bank:Yucho", amount: "", currency: "" },
      ],
    });

    expect(validate(draft)).toEqual([
      { field: "currency", index: 0, reason: "currency_name" },
    ]);
  });
});

describe("posting の並び", () => {
  it("posting が一つだけの記入は書かせない", () => {
    const draft = shopping({
      postings: [{ account: "Expenses:Food", amount: "4200", currency: "JPY" }],
    });

    expect(validate(draft)).toEqual([
      { field: "postings", reason: "too_few_postings" },
    ]);
  });

  it("金額を省いた posting が二つあると、帳尻の付けようがない", () => {
    const draft = shopping({
      postings: [
        { account: "Expenses:Food", amount: "", currency: "" },
        { account: "Assets:Bank:Yucho", amount: "", currency: "" },
      ],
    });

    expect(validate(draft)).toEqual([
      { field: "postings", reason: "too_many_blank_amounts" },
    ]);
  });
});

describe("タグとリンク", () => {
  it("日本語のタグは撥ねる (rustledger が P0012 で落とすため)", () => {
    expect(validate(shopping({ tags: ["日用品"] }))).toEqual([
      { field: "tags", reason: "label_name" },
    ]);
  });

  it("英数字とハイフンのタグは通る", () => {
    expect(validate(shopping({ tags: ["groceries", "trip-2025"] }))).toEqual([]);
  });

  it("リンクも同じ字だけを受ける", () => {
    expect(validate(shopping({ links: ["領収書"] }))).toEqual([
      { field: "links", reason: "label_name" },
    ]);
  });
});

describe("支払先と摘要", () => {
  it("ダブルクォートは書けない (文字列を閉じてしまうため)", () => {
    expect(validate(shopping({ narration: 'ケーキ "特上"' }))).toEqual([
      { field: "narration", reason: "quote_or_newline" },
    ]);
  });

  it("改行も書けない", () => {
    expect(validate(shopping({ payee: "スーパー\n本店" }))).toEqual([
      { field: "payee", reason: "quote_or_newline" },
    ]);
  });
});

describe("口座を開く", () => {
  const open = (override: Partial<Omit<OpenDraft, "type">> = {}): EntryDraft => ({
    type: "open",
    date: "2025-01-01",
    account: "Assets:Bank:Yucho",
    currencies: ["JPY"],
    ...override,
  });

  it("日付と勘定科目と通貨があれば書ける", () => {
    expect(validate(open())).toEqual([]);
  });

  it("通貨は書かなくてよい (口座の通貨を限らないという意味になる)", () => {
    expect(validate(open({ currencies: [] }))).toEqual([]);
  });

  it("通貨を複数書ける", () => {
    expect(validate(open({ currencies: ["JPY", "USD"] }))).toEqual([]);
  });

  it("通貨コードとして読めないものは撥ねる", () => {
    expect(validate(open({ currencies: ["JPY", "円"] }))).toEqual([
      { field: "currencies", reason: "currency_name" },
    ]);
  });

  it("勘定科目は取引のときと同じ綴りを求める", () => {
    expect(validate(open({ account: "Bank:Yucho" }))).toEqual([
      { field: "account", reason: "account_name" },
    ]);
  });

  it("日付の検査も取引と同じ", () => {
    expect(validate(open({ date: "" }))).toEqual([
      { field: "date", reason: "missing" },
    ]);
  });
});

describe("口座を閉じる", () => {
  const close = (account: string): EntryDraft => ({
    type: "close",
    date: "2025-03-31",
    account,
  });

  it("日付と勘定科目だけで書ける", () => {
    expect(validate(close("Assets:Bank:Yucho"))).toEqual([]);
  });

  it("勘定科目が空なら書けない", () => {
    expect(validate(close(""))).toEqual([
      { field: "account", reason: "missing" },
    ]);
  });
});

describe("残高を確認する", () => {
  const balance = (
    override: Partial<Omit<BalanceDraft, "type">> = {},
  ): EntryDraft => ({
    type: "balance",
    date: "2025-02-01",
    account: "Assets:Bank:Yucho",
    amount: "230020",
    currency: "JPY",
    ...override,
  });

  it("勘定科目と金額と通貨があれば書ける", () => {
    expect(validate(balance())).toEqual([]);
  });

  it("桁区切りを打ち込んでも数として受け取る", () => {
    expect(validate(balance({ amount: "230,020" }))).toEqual([]);
  });

  it("金額は省けない (突き合わせる相手が要るため)", () => {
    expect(validate(balance({ amount: "" }))).toEqual([
      { field: "amount", reason: "missing" },
    ]);
  });

  it("通貨も省けない", () => {
    expect(validate(balance({ currency: "" }))).toEqual([
      { field: "currency", reason: "missing" },
    ]);
  });

  it("残高が 0 の確認も書ける", () => {
    expect(validate(balance({ amount: "0" }))).toEqual([]);
  });
});

describe("残高を調整する", () => {
  const pad = (account: string, source: string): EntryDraft => ({
    type: "pad",
    date: "2025-01-01",
    account,
    source,
  });

  it("差額を入れる先と出どころがあれば書ける", () => {
    expect(validate(pad("Assets:Cash", "Equity:Opening-Balances"))).toEqual([]);
  });

  it("出どころが空なら書けない", () => {
    expect(validate(pad("Assets:Cash", ""))).toEqual([
      { field: "source", reason: "missing" },
    ]);
  });

  it("出どころの勘定科目も、綴りは取引のときと同じ", () => {
    expect(validate(pad("Assets:Cash", "Equity:opening"))).toEqual([
      { field: "source", reason: "account_name" },
    ]);
  });
});

describe("根の名前を変えた台帳", () => {
  const roots = readAccountRoots(
    {
      "main.beancount": `option "name_assets" "資産"
option "name_expenses" "費用"
`,
    },
    "main.beancount",
  );

  it("台帳が使っている名前の勘定科目を書ける", () => {
    const draft = shopping({
      postings: [
        { account: "費用:食費", amount: "4200", currency: "JPY" },
        { account: "資産:銀行", amount: "", currency: "" },
      ],
    });

    expect(validateDraft(draft, roots)).toEqual([]);
  });

  it("名前を変えたあとの英語名は撥ねる (台帳が受け付けないため)", () => {
    const draft = shopping({
      postings: [
        { account: "Expenses:Food", amount: "4200", currency: "JPY" },
        { account: "資産:銀行", amount: "", currency: "" },
      ],
    });

    expect(validateDraft(draft, roots)).toEqual([
      { field: "account", index: 0, reason: "account_name" },
    ]);
  });

  it("名前を変えていない種別は、英語名のまま書ける", () => {
    const draft = shopping({
      postings: [
        { account: "費用:食費", amount: "4200", currency: "JPY" },
        { account: "Liabilities:Card", amount: "", currency: "" },
      ],
    });

    expect(validateDraft(draft, roots)).toEqual([]);
  });

  it("根だけの勘定科目は書けない (区分が要る)", () => {
    const draft = shopping({
      postings: [
        { account: "費用", amount: "4200", currency: "JPY" },
        { account: "資産:銀行", amount: "", currency: "" },
      ],
    });

    expect(validateDraft(draft, roots)).toEqual([
      { field: "account", index: 0, reason: "account_name" },
    ]);
  });
});
