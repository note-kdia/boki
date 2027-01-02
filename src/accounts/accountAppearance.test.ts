import { describe, expect, it } from "vitest";

import { DEFAULT_ACCOUNT_ROOTS, type AccountRoots } from "../ledger/accountRoots";
import {
  appearanceKey,
  defaultAppearance,
  EMPTY_ACCOUNT_APPEARANCE,
  resolveAppearance,
  withAppearance,
  type AccountAppearanceMap,
} from "./accountAppearance";
import { formatAccountSettings, parseAccountSettings } from "./accountOrder";

const EN = DEFAULT_ACCOUNT_ROOTS;
const JA: AccountRoots = {
  assets: "資産",
  liabilities: "負債",
  equity: "純資産",
  income: "収入",
  expenses: "費用",
};

function guessed(account: string, roots: AccountRoots): string {
  const { icon, color } = defaultAppearance(account, roots);
  return `${icon} ${color}`;
}

describe("名前からの推定", () => {
  it.each([
    ["費用:食費", "restaurant orange"],
    ["費用:コンビニ", "restaurant orange"],
    ["費用:カフェ", "cafe orange"],
    ["費用:居酒屋", "drink magenta"],
    ["費用:交際費", "drink magenta"],
    ["費用:日用品", "shopping-bag green"],
    ["費用:家賃", "home teal"],
    ["費用:電気", "flash yellow"],
    ["費用:ガス", "fire orange"],
    ["費用:水道", "water cyan"],
    ["費用:通信費", "mobile cyan"],
    ["費用:交通費", "train blue"],
    ["費用:ガソリン", "car blue"],
    ["費用:旅行", "plane cyan"],
    ["費用:医療費", "health red"],
    ["費用:保険", "health red"],
    ["費用:本", "book teal"],
    ["費用:趣味", "star purple"],
    ["費用:映画", "ticket purple"],
    ["費用:音楽", "music purple"],
    ["費用:ゲーム", "game purple"],
    ["費用:ジム", "run green"],
    ["費用:美容", "cut magenta"],
    ["費用:被服", "shopping-bag magenta"],
    ["費用:慶弔", "gift magenta"],
    ["費用:ペット", "pet orange"],
    ["費用:税金", "receipt default"],
    ["資産:ゆうちょ", "finance blue"],
    ["資産:現金", "wallet green"],
    ["負債:クレカ", "purchase purple"],
    ["資産:PayPay", "mobile cyan"],
    ["資産:NISA", "chart teal"],
    ["収入:給与", "money green"],
  ])("日本語の %s は %s になる", (account, expected) => {
    expect(guessed(account, JA)).toBe(expected);
  });

  it.each([
    ["Expenses:Food", "restaurant orange"],
    ["Expenses:groceries", "restaurant orange"],
    ["Expenses:Coffee", "cafe orange"],
    ["Expenses:Bar", "drink magenta"],
    ["Expenses:Rent", "home teal"],
    ["Expenses:Utilities", "flash yellow"],
    ["Expenses:Gas", "fire orange"],
    ["Expenses:Wi-Fi", "mobile cyan"],
    ["Expenses:Transport", "train blue"],
    ["Expenses:Car", "car blue"],
    ["Expenses:Travel", "plane cyan"],
    ["Expenses:Medical", "health red"],
    ["Expenses:Books", "book teal"],
    ["Expenses:Pets", "pet orange"],
    ["Expenses:Taxes", "receipt default"],
    ["Assets:Bank", "finance blue"],
    ["Assets:Cash", "wallet green"],
    ["Liabilities:CreditCard", "purchase purple"],
    ["Assets:Investments", "chart teal"],
    ["Income:Salary", "money green"],
  ])("英語の %s は %s になる", (account, expected) => {
    expect(guessed(account, EN)).toBe(expected);
  });

  it.each([
    ["費用:電車", "train blue", "車"],
    ["費用:水道光熱", "flash yellow", "水道"],
    ["費用:社会保険", "receipt default", "保険"],
    ["資産:定期預金", "finance blue", "定期"],
    ["資産:ネット銀行", "finance blue", "ネット"],
    ["資産:スマホ決済", "mobile cyan", "スマホ"],
    ["資産:日本円", "wallet default", "本"],
    ["負債:Card", "purchase purple", "car"],
    ["費用:Barber", "cut magenta", "bar"],
  ])("%s は %s になり、途中の「%s」には引きずられない", (account, expected) => {
    expect(guessed(account, JA)).toBe(expected);
  });

  it("推定できない名前は、根ごとの既定になる", () => {
    expect(guessed("費用:その他", JA)).toBe("tag default");
    expect(guessed("資産:その他", JA)).toBe("wallet default");
    expect(guessed("負債:その他", JA)).toBe("purchase default");
    expect(guessed("収入:その他", JA)).toBe("money default");
    expect(guessed("純資産:開始残高", JA)).toBe("folder default");
    expect(guessed("Expenses", EN)).toBe("tag default");
  });
});

describe("根の直下からの継承", () => {
  it("何階層下でも、根の直下の科目と同じアイコンと色になる", () => {
    expect(appearanceKey("資産:銀行:ゆうちょ:普通")).toBe("資産:銀行");
    expect(appearanceKey("資産")).toBe("資産");

    // Grocery や Cafe という名前ではなく、Food の選択に従う
    const chosen = withAppearance(EMPTY_ACCOUNT_APPEARANCE, "Expenses:Food", {
      icon: "apple",
      color: "red",
    });
    expect(resolveAppearance("Expenses:Food:Cafe:Morning", chosen, EN)).toEqual({
      icon: "apple",
      color: "red",
    });
    expect(
      resolveAppearance("Expenses:Food:Cafe", EMPTY_ACCOUNT_APPEARANCE, EN),
    ).toEqual({ icon: "restaurant", color: "orange" });
  });

  it("選択を消すと推定に戻り、ほかの科目の選択は残る", () => {
    const chosen: AccountAppearanceMap = {
      "Expenses:Food": { icon: "apple", color: "red" },
      "Expenses:Rent": { icon: "building", color: "cyan" },
    };
    const reset = withAppearance(chosen, "Expenses:Food", undefined);

    expect(resolveAppearance("Expenses:Food", reset, EN).icon).toBe("restaurant");
    expect(resolveAppearance("Expenses:Rent", reset, EN).icon).toBe("building");
  });
});

describe("accounts.json への保存", () => {
  const order = { Expenses: ["Expenses:Rent", "Expenses:Food"] };
  const appearance: AccountAppearanceMap = {
    "Expenses:Food": { icon: "restaurant", color: "orange" },
  };

  it("並び順とアイコンの両方が、書いて読み戻しても残る", () => {
    const text = formatAccountSettings({ order, appearance });

    expect(JSON.parse(text)).toEqual({ version: 1, order, appearance });
    expect(parseAccountSettings(text)).toEqual({ order, appearance });
  });

  it("アイコンを選べるようになる前のファイルは、並び順だけを持つものとして読める", () => {
    const old = JSON.stringify({ version: 1, order });

    expect(parseAccountSettings(old)).toEqual({
      order,
      appearance: EMPTY_ACCOUNT_APPEARANCE,
    });
  });

  it("知らないアイコンや色の項目だけを捨て、残りは読む", () => {
    const text = JSON.stringify({
      version: 1,
      order,
      appearance: {
        ...appearance,
        "Expenses:Rent": { icon: "no-such-icon", color: "blue" },
        "Expenses:Travel": { icon: "plane", color: "#ff0000" },
        "Expenses:Car": "car",
      },
    });

    expect(parseAccountSettings(text)).toEqual({ order, appearance });
  });
});
