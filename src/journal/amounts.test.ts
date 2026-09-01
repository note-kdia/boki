import { describe, expect, it } from "vitest";

import { add, groupDigits, sumByCurrency } from "./amounts";

/**
 * 金額の足し算。台帳に書いた数字と、画面に出る合計が一致することを仕様とする。
 */

describe("十進数を足す", () => {
  it("小数を足しても、台帳に書いたとおりの桁で答えが出る", () => {
    // Number で足すと 0.30000000000000004 になる組み合わせ
    expect(add("0.1", "0.2")).toBe("0.3");
  });

  it("桁数の違う金額どうしは、細かいほうの桁に揃う", () => {
    expect(add("100", "0.005")).toBe("100.005");
    expect(add("1.50", "2.5")).toBe("4.00");
  });

  it("符号が混ざっても、引き算として正しく足せる", () => {
    expect(add("320000", "-320000")).toBe("0");
    expect(add("-0.05", "0.02")).toBe("-0.03");
  });

  it("桁の多い金額でも丸められない", () => {
    expect(add("9007199254740993", "1")).toBe("9007199254740994");
  });

  it("台帳に書ける桁区切り付きの数字も足せる", () => {
    expect(add("1,000.00", "2,500.50")).toBe("3500.50");
  });
});

describe("通貨ごとに合計する", () => {
  it("同じ通貨はまとまり、違う通貨は分かれて出てくる", () => {
    const total = sumByCurrency([
      { number: "980", currency: "JPY" },
      { number: "5.25", currency: "USD" },
      { number: "20", currency: "JPY" },
    ]);

    // 並びは最初に現れた順
    expect(total).toEqual([
      { number: "1000", currency: "JPY" },
      { number: "5.25", currency: "USD" },
    ]);
  });

  it("何も渡さなければ、合計も無い", () => {
    expect(sumByCurrency([])).toEqual([]);
  });
});

describe("桁区切りを入れる", () => {
  it("区切り文字を渡さなければ、台帳のテキストのまま出る", () => {
    expect(groupDigits("320000", "")).toBe("320000");
  });

  it("三桁ごとに区切りが入る", () => {
    expect(groupDigits("320000", ",")).toBe("320,000");
    expect(groupDigits("1234567", ",")).toBe("1,234,567");
    expect(groupDigits("999", ",")).toBe("999");
  });

  it("小数点より下は区切らない", () => {
    expect(groupDigits("1234.5678", ",")).toBe("1,234.5678");
  });

  it("負の金額でも符号は残る", () => {
    expect(groupDigits("-320000", ",")).toBe("-320,000");
  });

  it("空白でもアポストロフィでも区切れる", () => {
    expect(groupDigits("320000", " ")).toBe("320 000");
    expect(groupDigits("320000", "'")).toBe("320'000");
  });
});
