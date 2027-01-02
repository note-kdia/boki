import { describe, expect, it } from "vitest";

import { DEFAULT_BOKI_OPTIONS } from "../ledger/bokiOptions";
import { validateDraft } from "./draft";
import { formatEntry } from "./format";
import type { TransactionDraft } from "./draft";
import {
  emptySimple,
  simpleDraft,
  simpleFrom,
  type SimpleState,
} from "./simpleDraft";

/**
 * 簡易で打った内容が、台帳にどう書かれるか。
 *
 * 打つのは金額と、どの科目とどの口座か。符号も、どちらが借方かも打たない。
 * 書かれるテキストがそれで正しく、誤りとして咎められないことを見る。
 */

const roots = {
  assets: "Assets",
  liabilities: "Liabilities",
  equity: "Equity",
  income: "Income",
  expenses: "Expenses",
};

const align = { currencyColumn: DEFAULT_BOKI_OPTIONS.currencyColumn };

/** 簡易で打ったとおりの状態。 */
function typed(patch: Partial<SimpleState>): SimpleState {
  return { ...emptySimple("2026-02-01", "JPY"), ...patch };
}

/** 打った内容が台帳に書かれるテキスト。 */
function written(state: SimpleState): string {
  const draft = simpleDraft(state);
  expect(validateDraft(draft, roots)).toEqual([]);
  return formatEntry(draft, align);
}

describe("支出を打つ", () => {
  it("費用の科目に金額が入り、出金元は空けて帳尻を台帳に任せる", () => {
    const text = written(
      typed({
        direction: "expense",
        amount: "1200",
        account: "Expenses:Food",
        funding: "Assets:Cash",
        payee: "スーパー",
      }),
    );

    expect(text).toBe(
      [
        '2026-02-01 * "スーパー" ""',
        "  Expenses:Food                 1200 JPY",
        "  Assets:Cash",
        "",
      ].join("\n"),
    );
  });
});

describe("収入を打つ", () => {
  it("入金先に金額が入り、収入の科目を空ける (符号は打たない)", () => {
    const text = written(
      typed({
        direction: "income",
        amount: "250000",
        account: "Income:Salary",
        funding: "Assets:Bank",
        payee: "勤め先",
      }),
    );

    expect(text).toBe(
      [
        '2026-02-01 * "勤め先" ""',
        "  Assets:Bank                 250000 JPY",
        "  Income:Salary",
        "",
      ].join("\n"),
    );
  });
});

describe("残高を打つ", () => {
  it("その日の残高の宣言になる", () => {
    const text = written(
      typed({ kind: "balance", amount: "635000", account: "Assets:Bank" }),
    );

    expect(text).toBe("2026-02-01 balance Assets:Bank 635000 JPY\n");
  });
});

/**
 * 詳細から簡易へ戻すとき、何が持っていけて何が落ちるか。
 *
 * 落ちるものがあるときだけ人に訊く (画面はそこで確かめの窓を出す) ので、
 * 「打ってあるのに写せないもの」を漏れなく落ちたことにする。
 */

/** 詳細のフォームが組み立てる取引。書いていない欄は空のまま。 */
function detailedTransaction(patch: Partial<TransactionDraft>): TransactionDraft {
  return {
    type: "transaction",
    date: "2026-02-01",
    flag: "*",
    payee: "",
    narration: "",
    tags: [],
    links: [],
    postings: [],
    ...patch,
  };
}

const expense = detailedTransaction({
  payee: "スーパー",
  postings: [
    { account: "Expenses:Food", amount: "1200", currency: "JPY" },
    { account: "Assets:Cash", amount: "", currency: "" },
  ],
});

describe("詳細から簡易へ戻す", () => {
  it("支出の形はそのまま戻り、何も落ちない", () => {
    const { state, lost } = simpleFrom(expense, "JPY", roots);

    expect(lost).toBe(false);
    expect(state).toMatchObject({
      kind: "transaction",
      direction: "expense",
      amount: "1200",
      account: "Expenses:Food",
      funding: "Assets:Cash",
      payee: "スーパー",
      date: "2026-02-01",
    });
  });

  it("収入の形は、金額の入っている口座が入金先になる", () => {
    const { state, lost } = simpleFrom(
      detailedTransaction({
        postings: [
          { account: "Assets:Bank", amount: "250000", currency: "JPY" },
          { account: "Income:Salary", amount: "", currency: "" },
        ],
      }),
      "JPY",
      roots,
    );

    expect(lost).toBe(false);
    expect(state).toMatchObject({
      direction: "income",
      account: "Income:Salary",
      funding: "Assets:Bank",
    });
  });

  it("残高の宣言もそのまま戻る", () => {
    const { state, lost } = simpleFrom(
      {
        type: "balance",
        date: "2026-02-01",
        account: "Assets:Bank",
        amount: "635000",
        currency: "JPY",
      },
      "JPY",
      roots,
    );

    expect(lost).toBe(false);
    expect(state).toMatchObject({ kind: "balance", account: "Assets:Bank", amount: "635000" });
  });

  it("何も打っていなければ、種別を選んだだけでも落ちない", () => {
    expect(simpleFrom(detailedTransaction({}), "JPY", roots).lost).toBe(false);
    expect(
      simpleFrom({ type: "open", date: "2026-02-01", account: "", currencies: [] }, "JPY", roots).lost,
    ).toBe(false);
  });

  it("摘要は簡易にも欄があるので、そのまま持っていける", () => {
    const { state, lost } = simpleFrom(
      { ...expense, narration: "食料品" },
      "JPY",
      roots,
    );

    expect(lost).toBe(false);
    expect(state.narration).toBe("食料品");
  });

  it("タグ・リンク・記号は簡易に置き場所が無いので落ちる", () => {
    expect(simpleFrom({ ...expense, tags: ["groceries"] }, "JPY", roots).lost).toBe(true);
    expect(simpleFrom({ ...expense, links: ["receipt"] }, "JPY", roots).lost).toBe(true);
    expect(simpleFrom({ ...expense, flag: "#" }, "JPY", roots).lost).toBe(true);
  });

  it("明細が三つあると落ちる。金額だけは持っていく", () => {
    const { state, lost } = simpleFrom(
      detailedTransaction({
        postings: [
          { account: "Expenses:Food", amount: "1200", currency: "JPY" },
          { account: "Expenses:Rent", amount: "800", currency: "JPY" },
          { account: "Assets:Cash", amount: "", currency: "" },
        ],
      }),
      "JPY",
      roots,
    );

    expect(lost).toBe(true);
    expect(state.amount).toBe("1200");
    expect(state.account).toBe("");
  });

  it("資産・負債どうしの移動や同一口座も、支出としてそのまま戻る", () => {
    const transfer = simpleFrom(
      detailedTransaction({
        postings: [
          { account: "Assets:Bank", amount: "50000", currency: "JPY" },
          { account: "Assets:Cash", amount: "", currency: "" },
        ],
      }),
      "JPY",
      roots,
    );
    expect(transfer.lost).toBe(false);
    expect(transfer.state).toMatchObject({
      direction: "expense",
      account: "Assets:Bank",
      funding: "Assets:Cash",
    });

    const cardPay = simpleFrom(
      detailedTransaction({
        postings: [
          { account: "Liabilities:Card", amount: "30000", currency: "JPY" },
          { account: "Assets:Bank", amount: "", currency: "" },
        ],
      }),
      "JPY",
      roots,
    );
    expect(cardPay.lost).toBe(false);
    expect(cardPay.state).toMatchObject({
      direction: "expense",
      account: "Liabilities:Card",
      funding: "Assets:Bank",
    });

    const sameAccount = simpleFrom(
      detailedTransaction({
        postings: [
          { account: "Assets:Cash", amount: "1000", currency: "JPY" },
          { account: "Assets:Cash", amount: "", currency: "" },
        ],
      }),
      "JPY",
      roots,
    );
    expect(sameAccount.lost).toBe(false);
    expect(sameAccount.state).toMatchObject({
      direction: "expense",
      account: "Assets:Cash",
      funding: "Assets:Cash",
    });

    // 純資産は簡易の対象外なので落ちる
    expect(
      simpleFrom(
        detailedTransaction({
          postings: [
            { account: "Equity:Opening", amount: "1000", currency: "JPY" },
            { account: "Assets:Bank", amount: "", currency: "" },
          ],
        }),
        "JPY",
        roots,
      ).lost,
    ).toBe(true);
  });

  it("台帳の通貨でない通貨も、そのまま持っていける", () => {
    const { state, lost } = simpleFrom(
      detailedTransaction({
        postings: [
          { account: "Expenses:Food", amount: "12", currency: "USD" },
          { account: "Assets:Cash", amount: "", currency: "" },
        ],
      }),
      "JPY",
      roots,
    );

    expect(lost).toBe(false);
    expect(state.currency).toBe("USD");
  });

  it("口座を開く記入は簡易では書けないので、打ってあれば落ちる", () => {
    expect(
      simpleFrom(
        { type: "open", date: "2026-02-01", account: "Assets:Cash", currencies: [] },
        "JPY",
        roots,
      ).lost,
    ).toBe(true);
  });
});
