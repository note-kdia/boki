import { describe, expect, it } from "vitest";

import { pressKey, type KeypadKey } from "./keypad";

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
