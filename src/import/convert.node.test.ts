import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

import { loadRustledger, type DirectiveJson, type FileMap } from "../ledger/rustledger";
import { convertRows, type ImportOptions, type ImportedRow } from "./convert";
import { decodeCsv, guessEncoding, parseCsv } from "./csv";
import { DEFAULT_PROFILE, parseImportSettings, type ImportProfile, type ImportRule } from "./profile";

/**
 * 明細の一行が、台帳に書ける一件になるまで。
 *
 * `fixtures/` は手元の三つ (カード・電子マネー・銀行) の形を写したもの。
 * 中身は架空の取引だが、文字コード・改行・引用・前置きの行は本物と同じ。
 *
 * 額は口座から見た符号に畳み、台帳にはその口座の増減として書く。明細から確定
 * しているのはそこだけなので、相手科目は額を持たない posting として添える。
 * 人は科目を選び、要れば posting を足して割る (一度の買い物を費用の科目に
 * 割る、立て替えを分ける)。
 */

const ACCOUNTS = `2026-01-01 open Liabilities:Card JPY
2026-01-01 open Assets:Bank:Yucho JPY
2026-01-01 open Assets:Wallet JPY
2026-01-01 open Expenses:Food JPY
2026-01-01 open Expenses:Daily JPY
2026-01-01 open Income:Salary JPY
2026-01-01 open Assets:EMoney:PayPay JPY
2026-01-01 open Liabilities:Card:PayPay JPY
`;

async function directivesOf(journal = ""): Promise<DirectiveJson[]> {
  const { Ledger } = await loadRustledger();
  const files: FileMap = {
    "main.beancount": `option "operating_currency" "JPY"\ninclude "accounts.beancount"\n\n${journal}`,
    "accounts.beancount": ACCOUNTS,
  };
  return Ledger.fromFiles(files, "main.beancount").getDirectives();
}

function table(name: string): string[][] {
  const bytes = new Uint8Array(readFileSync(resolve(process.cwd(), "src/import/fixtures", name)));
  return parseCsv(decodeCsv(bytes, guessEncoding(bytes)));
}

/** カードの明細。利用額の一列だけで、符号を持たない。 */
const CARD: ImportProfile = {
  ...DEFAULT_PROFILE,
  name: "カード",
  account: "Liabilities:Card",
  encoding: "shift_jis",
  skip: 5,
  columns: { date: 2, amount: { kind: "outflow", column: 4 }, description: [3] },
  dateSample: "2026/07/16",
  currency: "JPY",
};

/** 電子マネー。出金と入金の二列で、空欄は `-`。日付に時刻が付く。 */
const WALLET: ImportProfile = {
  ...DEFAULT_PROFILE,
  name: "電子マネー",
  account: "Assets:Wallet",
  skip: 0,
  columns: { date: 0, amount: { kind: "pair", inflow: 2, outflow: 1 }, description: [8] },
  dateSample: "2026/09/05 09:34:58",
  empty: "-",
  currency: "JPY",
};

/** 銀行。日付は区切りの無い八桁、摘要は二列に割れている。 */
const BANK: ImportProfile = {
  ...DEFAULT_PROFILE,
  name: "銀行",
  account: "Assets:Bank:Yucho",
  encoding: "shift_jis",
  skip: 7,
  columns: {
    date: 0,
    amount: { kind: "pair", inflow: 2, outflow: 3 },
    description: [4, 5],
    balance: 6,
  },
  dateSample: "20240901",
  thousands: "",
  currency: "JPY",
};

/**
 * 一枚に複数の口座が混ざる明細。
 *
 * PayPay の明細は、残高払い・カード払い・クレジットの利用が同じ表に並び、どれで
 * 払ったかは「取引方法」の列 (9) にだけ書いてある。値の末尾はカード番号や
 * `ゴールド` で揺れるので、部分一致で拾う。
 */
const PAYPAY: ImportProfile = {
  ...DEFAULT_PROFILE,
  name: "PayPay",
  account: "Assets:EMoney:PayPay",
  accounts: [
    { value: "PayPay残高", account: "Assets:EMoney:PayPay" },
    { value: "PayPayカード", account: "Liabilities:Card:PayPay" },
    { value: "クレジット", account: "Liabilities:Card:PayPay" },
  ],
  skip: 0,
  columns: {
    date: 0,
    amount: { kind: "pair", inflow: 2, outflow: 1 },
    description: [8],
    account: 9,
  },
  dateSample: "2026/09/28 12:16:04",
  empty: "-",
  currency: "JPY",
};

async function convert(
  name: string,
  profile: ImportProfile,
  { rules = [], journal = "" }: { rules?: ImportRule[]; journal?: string } = {},
): Promise<ImportedRow[]> {
  const options: ImportOptions = {
    profile,
    rules,
    directives: await directivesOf(journal),
    tag: "imported",
  };
  return convertRows(table(name), options);
}

describe("カードの明細", () => {
  it("前置きと見出しは明細にならず、利用の行だけが残る", async () => {
    const rows = await convert("card.csv", CARD);

    expect(rows).toHaveLength(6);
    expect(rows[0].line).toBe(7);
  });

  it("利用は口座から見て負。その口座の増減として書き、相手科目は額を持たない", async () => {
    const [first] = await convert("card.csv", CARD);

    expect(first.key).toEqual({
      account: "Liabilities:Card",
      date: "2026-07-16",
      number: "-200",
      currency: "JPY",
    });
    expect(first.draft?.postings).toEqual([
      { account: "Liabilities:Card", amount: "-200", currency: "JPY" },
      { account: "", amount: "", currency: "" },
    ]);
  });

  it("取り込んだ印を付ける", async () => {
    const [first] = await convert("card.csv", CARD);

    expect(first.draft?.tags).toEqual(["imported"]);
    expect(first.draft?.flag).toBe("*");
  });

  it("桁区切りの付いた額も読む", async () => {
    const rows = await convert("card.csv", CARD);

    expect(rows[3].key?.number).toBe("-1791");
  });

  it("引用の中で三行に折れていた摘要は、一行に畳んで書く", async () => {
    // 海外での利用に換算レートが三行で入る。台帳の narration は一行しか持てない
    const rows = await convert("card.csv", {
      ...CARD,
      columns: { ...CARD.columns, description: [3, 10] },
    });
    const overseas = rows[rows.length - 1];

    expect(overseas.draft?.narration).toBe(
      "SAMPLE SHOP OVERSEAS (現地通貨額)5.00/USD (換算レート)200.000円/USD (換算日)07/22",
    );
  });
});

describe("電子マネーの明細", () => {
  it("日時からは日付だけを採る", async () => {
    const [first] = await convert("wallet.csv", WALLET);

    expect(first.key?.date).toBe("2026-09-05");
  });

  it("入金の列に値があれば正、出金の列にあれば負", async () => {
    const rows = await convert("wallet.csv", WALLET);

    expect(rows.map((row) => row.key?.number)).toEqual(["-8", "-325", "-1274", "1000", "5"]);
  });

  it("空欄の代わりの `-` は、金額としても摘要としても読まない", async () => {
    const [first] = await convert("wallet.csv", {
      ...WALLET,
      columns: { ...WALLET.columns, payee: 3 },
    });

    // 海外出金金額の列は `-` で埋まっている
    expect(first.draft?.payee).toBe("");
  });
});

describe("銀行の明細", () => {
  it("区切りの無い八桁の日付を読む", async () => {
    const [first] = await convert("bank.csv", BANK);

    expect(first.key).toEqual({
      account: "Assets:Bank:Yucho",
      date: "2026-08-01",
      number: "-110",
      currency: "JPY",
    });
  });

  it("二列に割れた摘要を繋ぎ、全角と半角の揺れを揃える", async () => {
    const [first] = await convert("bank.csv", BANK);

    // 明細には全角の英字と半角のカナが混ざって出てくる
    expect(first.draft?.narration).toBe("RT (ミホンデビツト)");
  });

  it("受入は正の額になる", async () => {
    const rows = await convert("bank.csv", BANK);

    expect(rows[2].key?.number).toBe("10000");
    expect(rows[2].draft?.postings[0].amount).toBe("10000");
  });
});

describe("見出しと明細のあいだに挟まる行", () => {
  const table = [
    ["日付", "摘要", "金額"],
    ["", "【見本 太郎 様】", ""],
    ["2026/08/14", "買い物", "-100"],
  ];
  const profile: ImportProfile = {
    ...DEFAULT_PROFILE,
    name: "名義つき",
    account: "Assets:Wallet",
    columns: { date: 0, amount: { kind: "signed", column: 2 }, description: [1] },
    dateSample: "2026/08/14",
    currency: "JPY",
  };

  it("見出しの後の行数だけ読み飛ばし、その次から明細として読む", async () => {
    const rows = convertRows(table, {
      profile: { ...profile, skipAfterHeader: 1 },
      rules: [],
      directives: await directivesOf(),
      tag: "imported",
    });

    expect(rows.map((row) => row.key?.date)).toEqual(["2026-08-14"]);
    // 行番号は CSV の中の位置のまま
    expect(rows[0].line).toBe(3);
  });

  it("見出しの後の行数を書いていない imports.json は、見出しのすぐ下から読む", async () => {
    const { settings } = parseImportSettings(`{
      "profiles": [
        {
          "name": "名義つき",
          "account": "Assets:Wallet",
          "dateSample": "2026/08/14",
          "columns": { "date": 0, "amount": { "kind": "signed", "column": 2 }, "description": [1] }
        }
      ]
    }`);
    const rows = convertRows(table, {
      profile: settings.profiles[0],
      rules: [],
      directives: await directivesOf(),
      tag: "imported",
    });

    // 名義の行も明細として読み、日付が読めない行として残る
    expect(rows.map((row) => row.problem)).toEqual(["date", undefined]);
  });
});

describe("年月日で書かれた日付", () => {
  const header = ["日付", "摘要", "金額"];
  const profile: ImportProfile = {
    ...DEFAULT_PROFILE,
    name: "年月日",
    account: "Assets:Wallet",
    columns: { date: 0, amount: { kind: "signed", column: 2 }, description: [1] },
    dateSample: "2026年8月14日",
    currency: "JPY",
  };

  it("「2026年8月14日」を読む", async () => {
    const rows = convertRows([header, ["2026年8月14日", "買い物", "-100"]], {
      profile,
      rules: [],
      directives: await directivesOf(),
      tag: "imported",
    });

    expect(rows[0].key?.date).toBe("2026-08-14");
  });
});

describe("一枚に複数の口座が混ざる明細", () => {
  it("取引方法の列で、行ごとに口座が分かれる", async () => {
    const rows = await convert("paypay.csv", PAYPAY);

    // 残高で受け取った 800 円は資産の増、クレジットとカードの利用は負債の増
    expect(rows.map((row) => row.draft?.postings[0])).toEqual([
      { account: "Liabilities:Card:PayPay", amount: "-1148", currency: "JPY" },
      { account: "Liabilities:Card:PayPay", amount: "-438", currency: "JPY" },
      { account: "Assets:EMoney:PayPay", amount: "800", currency: "JPY" },
      { account: "Liabilities:Card:PayPay", amount: "-1210", currency: "JPY" },
    ]);
  });

  it("値の末尾が揺れても同じ口座に入る", async () => {
    const rows = await convert("paypay.csv", PAYPAY);

    // `PayPayカード ゴールド VISA 3232` と `クレジット VISA 3232` はどちらも
    // 同じカード。カード番号まで書いた完全一致では拾えない
    expect(rows[3].cells[9]).toBe("PayPayカード ゴールド VISA 3232");
    expect(rows[3].key?.account).toBe("Liabilities:Card:PayPay");
  });

  it("どの振り分けにも当たらない行は、プロファイルの口座になる", async () => {
    const rows = await convert("paypay.csv", {
      ...PAYPAY,
      accounts: [{ value: "PayPay残高", account: "Assets:EMoney:PayPay" }],
    });

    // 書き忘れた行が黙って消えるより、既定の口座に出て人が気付けるほうがよい
    expect(rows.map((row) => row.key?.account)).toEqual([
      "Assets:EMoney:PayPay",
      "Assets:EMoney:PayPay",
      "Assets:EMoney:PayPay",
      "Assets:EMoney:PayPay",
    ]);
  });

  it("取り込み済みの判定も口座ごとに分かれる", async () => {
    const written = await convert("paypay.csv", PAYPAY, {
      journal: `2026-09-28 * "CoCo壱番屋 - 中区伏見通店" "" #imported
  Liabilities:Card:PayPay      -1148 JPY
  Expenses:Food
`,
    });

    expect(written.map((row) => row.match !== undefined)).toEqual([
      true,
      false,
      false,
      false,
    ]);
  });

  it("同じ日・同じ額でも、口座が違えば取り込み済みにはならない", async () => {
    const rows = await convert("paypay.csv", PAYPAY, {
      journal: `2026-09-28 * "別の買い物" ""
  Assets:EMoney:PayPay        -1148 JPY
  Expenses:Daily
`,
    });

    // 残高から出た 1,148 円は、カードで払った 1,148 円とは別の取引
    expect(rows.map((row) => row.match !== undefined)).toEqual([
      false,
      false,
      false,
      false,
    ]);
  });
});

describe("相手科目の決め方", () => {
  it("ルールが当たれば、その科目と支払先を使う", async () => {
    const rules: ImportRule[] = [
      {
        when: [{ field: "description", how: "contains", value: "ミホンジハンキ" }],
        then: { account: "Expenses:Food", payee: "ミホンジハンキ", tags: ["drink"] },
      },
    ];

    const [first] = await convert("card.csv", CARD, { rules });

    expect(first.draft?.payee).toBe("ミホンジハンキ");
    expect(first.draft?.postings[1].account).toBe("Expenses:Food");
    expect(first.draft?.tags).toEqual(["imported", "drink"]);
  });

  it("摘要とは別の列にも条件を書ける", async () => {
    // 取引の種別 (支払い・チャージ) が別の列にある明細がある
    const rules: ImportRule[] = [
      {
        when: [{ field: "column", column: 7, how: "equals", value: "チャージ" }],
        then: { account: "Assets:Bank:Yucho" },
      },
    ];

    const rows = await convert("wallet.csv", WALLET, { rules });
    const charge = rows[3];

    expect(charge.draft?.postings).toEqual([
      { account: "Assets:Wallet", amount: "1000", currency: "JPY" },
      { account: "Assets:Bank:Yucho", amount: "", currency: "" },
    ]);
  });

  it("ルールが無ければ、過去に同じ支払先へ書いた科目を使う", async () => {
    const rows = await convert("bank.csv", BANK, {
      journal: `2026-07-05 * "RT (ミホンデビツト)" ""
  Expenses:Daily          110 JPY
  Assets:Bank:Yucho
`,
    });

    // 一件目は人が選び、二件目からはここが埋める
    expect(rows[0].draft?.postings[1].account).toBe("Expenses:Daily");
  });

  it("どちらでも決まらなければ空欄のままにして、人に選ばせる", async () => {
    const [first] = await convert("card.csv", CARD);

    expect(first.draft?.postings[1]).toEqual({ account: "", amount: "", currency: "" });
    expect(first.draft?.postings[0].amount).toBe("-200");
  });
});

describe("ルールの条件", () => {
  /** そのルールが当たった行の、日付と額。 */
  async function hit(when: ImportRule["when"]): Promise<string[]> {
    const rows = await convert("card.csv", CARD, {
      rules: [{ when, then: { account: "Expenses:Daily" } }],
    });
    return rows
      .filter((row) => row.draft?.postings[1].account === "Expenses:Daily")
      .map((row) => `${row.key?.date} ${row.key?.number}`);
  }

  it("金額が等しい行に当たる", async () => {
    // 一覧に出ている数をそのまま書ける。カードの利用なので負
    expect(await hit([{ field: "amount", how: "equals", value: "-1791" }])).toEqual([
      "2026-07-17 -1791",
    ]);
  });

  it("桁区切りを書いても同じ額として当たる", async () => {
    expect(await hit([{ field: "amount", how: "equals", value: "-1,791" }])).toEqual([
      "2026-07-17 -1791",
    ]);
  });

  it("金額が以下・以上の行に当たる", async () => {
    expect(await hit([{ field: "amount", how: "at_most", value: "-1000" }])).toEqual([
      "2026-07-17 -1791",
      "2026-07-18 -1000",
      "2026-07-20 -1000",
    ]);
    expect(await hit([{ field: "amount", how: "at_least", value: "-200" }])).toEqual([
      "2026-07-16 -200",
      "2026-07-16 -200",
      "2026-07-16 -200",
    ]);
  });

  it("月の何日から何日まで、で当たる", async () => {
    // 給与や家賃のように、月内の決まった時期に来るものを言い当てる
    expect(await hit([{ field: "day", from: 17, to: 18 }])).toEqual([
      "2026-07-17 -1791",
      "2026-07-18 -1000",
    ]);
  });

  it("条件はすべて満たしたときに当たる", async () => {
    const both = await hit([
      { field: "description", how: "contains", value: "ミホン" },
      { field: "day", from: 16, to: 16 },
    ]);

    expect(both).toEqual(["2026-07-16 -200", "2026-07-16 -200", "2026-07-16 -200"]);
  });
});

describe("ルールで支払先と摘要を書き換える", () => {
  const rules: ImportRule[] = [
    {
      when: [{ field: "description", how: "contains", value: "ミホンジハンキ" }],
      then: { account: "Expenses:Food", payee: "ミホンジハンキ", narration: "" },
    },
  ];

  it("書いた通りになり、摘要は空にできる", async () => {
    const [first] = await convert("card.csv", CARD, { rules });

    // 支払先と摘要が同じことを二度言わずに済む
    expect(first.draft).toMatchObject({ payee: "ミホンジハンキ", narration: "" });
  });

  it("欄そのものを書かなければ、CSV のまま", async () => {
    const [first] = await convert("card.csv", CARD, {
      rules: [{ when: rules[0].when, then: { account: "Expenses:Food" } }],
    });

    expect(first.draft).toMatchObject({
      payee: "",
      narration: "ミホンジハンキ〔飲料自販機",
    });
  });
});

describe("取り込み済みの行", () => {
  it("同じ日に同じ額が三行あって一行書いてあれば、その一行だけが済みになる", async () => {
    const rows = await convert("card.csv", CARD, {
      journal: `2026-07-16 * "ミホンジハンキ" "" #imported
  Expenses:Food          200 JPY
  Liabilities:Card
`,
    });

    expect(rows.slice(0, 3).map((row) => row.match !== undefined)).toEqual([
      true,
      false,
      false,
    ]);
    expect(rows[3].match).toBeUndefined();
  });

  it("見込みと重なった行は、重なった相手が見込みとして返る", async () => {
    // 家賃の見込みを先に書いてあり、カードの明細にその引き落としが来た
    const rows = await convert("card.csv", CARD, {
      journal: `2026-07-17 # "ミホンストア" "見込み"
  Expenses:Food         1791 JPY
  Liabilities:Card
`,
    });

    // 実績はこれから書く。書いたあとに見込みの側を消す
    expect(rows[3].match).toMatchObject({ flag: "#" });
    expect(rows[3].draft).toBeDefined();
  });
});

describe("残高の宣言", () => {
  it("その日の最後の行にだけ付き、日付は翌日になる", async () => {
    const rows = await convert("bank.csv", BANK);

    // beancount の balance はその日の始まりで突き合わせる。明細の残高は
    // その日が終わったところの額なので、一日ずらさないと食い違う
    expect(rows.map((row) => row.balance?.date)).toEqual([
      undefined,
      "2026-08-02",
      "2026-08-06",
      "2026-08-11",
    ]);
    expect(rows[1].balance).toEqual({
      type: "balance",
      date: "2026-08-02",
      account: "Assets:Bank:Yucho",
      amount: "6890",
      currency: "JPY",
    });
  });

  it("日付が下るほど古い明細では、その日の最初の行が終わりの残高", async () => {
    const rows = convertRows(
      [
        ["日付", "金額", "残高"],
        ["2026/08/02", "-100", "900"],
        ["2026/08/01", "-200", "1000"],
        ["2026/08/01", "-300", "1200"],
      ],
      {
        profile: {
          ...DEFAULT_PROFILE,
          name: "逆順",
          account: "Assets:Wallet",
          columns: { date: 0, amount: { kind: "signed", column: 1 }, description: [], balance: 2 },
          dateSample: "2026/08/02",
          currency: "JPY",
        },
        rules: [],
        directives: await directivesOf(),
        tag: "imported",
      },
    );

    expect(rows.map((row) => row.balance?.amount)).toEqual(["900", "1000", undefined]);
  });

  it("残高の列が無ければ付かない", async () => {
    const rows = await convert("card.csv", CARD);

    expect(rows.every((row) => row.balance === undefined)).toBe(true);
  });
});

describe("読めない行", () => {
  const header = ["日付", "摘要", "金額"];
  const profile: ImportProfile = {
    ...DEFAULT_PROFILE,
    name: "手書き",
    account: "Assets:Wallet",
    columns: { date: 0, amount: { kind: "signed", column: 2 }, description: [1] },
    dateSample: "2026/01/02",
    currency: "JPY",
  };

  it("日付を読めない行は、理由を添えて残す (黙って落とさない)", async () => {
    const rows = convertRows([header, ["合計", "", "1,000"]], {
      profile,
      rules: [],
      directives: await directivesOf(),
      tag: "imported",
    });

    expect(rows[0]).toMatchObject({ problem: "date" });
    expect(rows[0].draft).toBeUndefined();
    expect(rows[0].match).toBeUndefined();
  });

  it("金額の無い行も同じ", async () => {
    const rows = convertRows([header, ["2026/01/02", "書きかけ", ""]], {
      profile,
      rules: [],
      directives: await directivesOf(),
      tag: "imported",
    });

    expect(rows[0]).toMatchObject({ problem: "amount" });
  });

  it("見出しと列数の違う行は明細ではない", async () => {
    const rows = convertRows([header, ["2026/01/02", "-100"], ["2026/01/03", "買い物", "-100"]], {
      profile,
      rules: [],
      directives: await directivesOf(),
      tag: "imported",
    });

    expect(rows).toHaveLength(1);
    expect(rows[0].key?.date).toBe("2026-01-03");
  });
});
