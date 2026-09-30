import { describe, expect, it } from "vitest";

import {
  formatImportSettings,
  parseImportSettings,
  type ImportProfile,
  type ImportRule,
} from "./profile";

/**
 * `imports.json` に置いた明細の読み方とルールを、読み書きできること。
 *
 * 人が直せるファイルなので、壊れた形も来る。読めたものだけ効かせ、捨てたものは
 * 数えて返す (黙って消さない)。
 */

const card: ImportProfile = {
  name: "カード",
  account: "Liabilities:Card",
  accounts: [],
  encoding: "shift_jis",
  delimiter: ",",
  skip: 5,
  skipAfterHeader: 1,
  columns: {
    date: 2,
    amount: { kind: "outflow", column: 4 },
    description: [3],
    balance: undefined,
    payee: undefined,
    currency: undefined,
    account: undefined,
  },
  dateSample: "2026/07/16",
  decimal: ".",
  thousands: ",",
  empty: "",
  currency: "JPY",
  file: "2026.beancount",
};

const rule: ImportRule = {
  when: [{ field: "description", how: "contains", value: "ミホンストア" }],
  then: {
    account: "Expenses:Food",
    payee: "ミホンストア",
    narration: undefined,
    tags: ["grocery"],
  },
};

describe("書いたものを読み戻す", () => {
  it("プロファイルとルールが、書いた形のまま返る", () => {
    const { settings, ignored } = parseImportSettings(
      formatImportSettings({ profiles: [card], rules: [rule] }),
    );

    expect(settings).toEqual({ profiles: [card], rules: [rule] });
    expect(ignored).toEqual([]);
  });

  it("まだ一度も取り込んでいなければ、ファイルは無い", () => {
    expect(parseImportSettings(undefined).settings).toEqual({ profiles: [], rules: [] });
  });
});

describe("手で書いた imports.json", () => {
  it("省いた欄は既定になる", () => {
    const { settings } = parseImportSettings(`{
      "profiles": [
        {
          "name": "銀行",
          "account": "Assets:Bank:Yucho",
          "dateSample": "20240901",
          "skip": 7,
          "columns": {
            "date": 0,
            "amount": { "kind": "pair", "inflow": 2, "outflow": 3 },
            "description": [4, 5],
            "balance": 6
          }
        }
      ]
    }`);

    const [profile] = settings.profiles;
    expect(profile.columns.description).toEqual([4, 5]);
    expect(profile.encoding).toBe("utf-8");
    expect(profile.delimiter).toBe(",");
    expect(profile.empty).toBe("");
  });

  it("条件を省いたルールは当てない", () => {
    // 条件の無いルールは全部の行に当たってしまう
    const { settings, ignored } = parseImportSettings(
      `{ "rules": [{ "when": [], "then": { "account": "Expenses:Food" } }] }`,
    );

    expect(settings.rules).toEqual([]);
    expect(ignored).toEqual([{ kind: "rule", index: 0 }]);
  });

  it("条件が一つでも読めなければ、そのルールごと捨てる", () => {
    // 残りの条件だけで当てると、書いた人の意図より広く当たる
    const { settings, ignored } = parseImportSettings(`{
      "rules": [
        {
          "when": [
            { "field": "description", "value": "ミホン" },
            { "field": "column", "value": "チャージ" }
          ],
          "then": { "account": "Assets:Wallet" }
        }
      ]
    }`);

    expect(settings.rules).toEqual([]);
    expect(ignored).toEqual([{ kind: "rule", index: 0 }]);
  });

  it("当て方を書かなければ、部分一致で当てる", () => {
    const { settings } = parseImportSettings(
      `{ "rules": [{ "when": [{ "field": "description", "value": "ミホン" }], "then": { "account": "Expenses:Food" } }] }`,
    );

    expect(settings.rules[0].when[0]).toEqual({
      field: "description",
      how: "contains",
      value: "ミホン",
    });
  });

  it("口座も日付の見本も無いプロファイルは、一行も読めないので捨てる", () => {
    const { settings, ignored } = parseImportSettings(`{
      "profiles": [
        { "name": "書きかけ" },
        {
          "name": "カード",
          "account": "Liabilities:Card",
          "dateSample": "2026/07/16",
          "columns": { "date": 2, "amount": { "kind": "outflow", "column": 4 } }
        }
      ]
    }`);

    expect(settings.profiles.map((profile) => profile.name)).toEqual(["カード"]);
    expect(ignored).toEqual([{ kind: "profile", index: 0 }]);
  });

  it("振り分けが一つでも読めなければ、そのプロファイルごと捨てる", () => {
    // 読めない振り分けを黙って落とすと、その行が既定の口座に入る。行き先の違う
    // 取引が台帳に書かれるほうが、プロファイルが一つ出てこないより困る
    const { settings, ignored } = parseImportSettings(`{
      "profiles": [
        {
          "name": "PayPay",
          "account": "Assets:EMoney:PayPay",
          "dateSample": "2026/09/28 12:16:04",
          "columns": {
            "date": 0,
            "amount": { "kind": "pair", "inflow": 2, "outflow": 1 },
            "account": 9
          },
          "accounts": [
            { "value": "PayPay残高", "account": "Assets:EMoney:PayPay" },
            { "value": "クレジット" }
          ]
        }
      ]
    }`);

    expect(settings.profiles).toEqual([]);
    expect(ignored).toEqual([{ kind: "profile", index: 0 }]);
  });

  it("振り分けを書かない明細は、口座が一つのまま読める", () => {
    const { settings, ignored } = parseImportSettings(`{
      "profiles": [
        {
          "name": "カード",
          "account": "Liabilities:Card",
          "dateSample": "2026/07/16",
          "columns": { "date": 2, "amount": { "kind": "outflow", "column": 4 } }
        }
      ]
    }`);

    expect(settings.profiles[0].accounts).toEqual([]);
    expect(ignored).toEqual([]);
  });

  it("列の番号が数でなければ、そのプロファイルは捨てる", () => {
    const { ignored } = parseImportSettings(`{
      "profiles": [
        {
          "name": "カード",
          "account": "Liabilities:Card",
          "dateSample": "2026/07/16",
          "columns": { "date": "ご利用日", "amount": { "kind": "outflow", "column": 4 } }
        }
      ]
    }`);

    expect(ignored).toEqual([{ kind: "profile", index: 0 }]);
  });

  it("JSON として壊れていても、取り込み画面は開ける", () => {
    expect(parseImportSettings("{ profiles: ").settings).toEqual({ profiles: [], rules: [] });
  });
});
