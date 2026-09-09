import { describe, expect, it } from "vitest";

import { evaluate, pressKey, showAmount, type KeypadKey } from "./keypad";

/**
 * テンキーで金額を打つ。押した順に字が並び、消せる。
 */

/** 押した順に打っていく。 */
function type(...keys: KeypadKey[]): string {
  return keys.reduce((amount, key) => pressKey(amount, key), "");
}

describe("テンキーで金額を打つ", () => {
  it("押した順に並ぶ", () => {
    expect(type("1", "2", "0", "0")).toBe("1200");
  });

  it("00 は 0 を二つ打つのと同じ", () => {
    expect(type("1", "2", "00")).toBe("1200");
  });

  it("頭の 0 は打ち替わる。01200 にはならない", () => {
    expect(type("0", "1", "2", "00")).toBe("1200");
    expect(type("00", "5")).toBe("5");
  });

  it("小数点から打ち始めると 0 が付く", () => {
    expect(type(".", "5")).toBe("0.5");
  });

  it("小数点は一つしか入らない", () => {
    expect(type("1", ".", "5", ".", "2")).toBe("1.52");
  });

  it("一字ずつ消せる。空になっても消し続けられる", () => {
    expect(type("1", "2", "backspace")).toBe("1");
    expect(type("1", "backspace", "backspace")).toBe("");
  });
});

describe("その場で計算する", () => {
  it("足し合わせた式は、一つの金額になる", () => {
    expect(evaluate(type("1", "2", "00", "+", "3", "00"))).toBe("1500");
  });

  it("割り勘は割り算で出せる", () => {
    expect(evaluate(type("1", "2", "00", "÷", "3"))).toBe("400");
  });

  it("割り切れないときは小数第二位まで", () => {
    expect(evaluate(type("1", "0", "00", "÷", "3"))).toBe("333.33");
  });

  it("優先順位は見ず、左から順に畳む", () => {
    expect(evaluate("1+2×3")).toBe("9");
  });

  it("打ちかけの末尾は無かったことにする", () => {
    expect(evaluate(type("1", "2", "00", "+"))).toBe("1200");
    expect(evaluate(type("1", "2", "."))).toBe("12");
  });

  it("数にならないものは空にする (0 で割ったときなど)", () => {
    expect(evaluate(type("1", "2", "00", "÷", "0"))).toBe("");
    expect(evaluate("")).toBe("");
  });
});

describe("式を打つ", () => {
  it("演算子は続けて押すと打ち替わる", () => {
    expect(type("1", "+", "×")).toBe("1×");
  });

  it("何も打っていないうちは、演算子だけ置けない", () => {
    expect(type("+")).toBe("");
  });

  it("演算子のあとは、また頭の 0 から打ち始められる", () => {
    expect(type("1", "+", "0", "5")).toBe("1+5");
  });

  it("小数点は項ごとに一つ", () => {
    expect(type("1", ".", "5", "+", "2", ".", "5")).toBe("1.5+2.5");
  });
});

describe("台帳の表示形式で出す", () => {
  it("桁区切りは台帳の決めたもので入る", () => {
    expect(showAmount("1200", ",")).toBe("1,200");
    expect(showAmount("1200", "")).toBe("1200");
  });

  it("式は項ごとに区切る", () => {
    expect(showAmount("12000+3400", ",")).toBe("12,000+3,400");
  });

  it("打ちかけの小数点も、末尾の 0 もそのまま残る", () => {
    expect(showAmount("1200.", ",")).toBe("1,200.");
    expect(showAmount("1200.50", ",")).toBe("1,200.50");
  });
});
