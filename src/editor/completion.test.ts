import { describe, expect, it } from "vitest";

import { completionStart } from "./completion";

/**
 * 補完で置き換わる範囲の決め方。
 *
 * 勘定科目はコロンで繋がるひと続きの名前なので、`Expenses:Fo` まで打った
 * ところで候補を選んだら、行に `Expenses:Expenses:Food` と積み上がっては
 * ならない。書きかけの語を丸ごと差し替える。
 */

/** 書きかけの行と、カーソルの位置 (`|`) から、置き換わる部分を取り出す。 */
function replaced(line: string, context = ""): string {
  const cursor = line.indexOf("|");
  const text = line.replace("|", "");
  return text.slice(completionStart(text, cursor, context), cursor);
}

describe("補完で置き換わる範囲", () => {
  it("勘定科目は、コロンを含めて書きかけの全体を置き換える", () => {
    expect(replaced("  Expenses:Fo|")).toBe("Expenses:Fo");
  });

  it("勘定科目の途中では、続きの区分だけを置き換える", () => {
    // rustledger は途中まで書いた勘定科目に、続きの区分だけを候補として返す
    // (`Expenses:Re` に対して `Rent`)。置き換えもコロンから後ろだけにする。
    expect(replaced("  Expenses:Re|", "account_segment:Expenses:")).toBe("Re");
  });

  it("非 ASCII の区分も、書きかけの全体を置き換える", () => {
    expect(replaced("  費用:音楽:カラオケ・ス|")).toBe("費用:音楽:カラオケ・ス");
  });

  it("金額まで書いてある行では、いま打っている語だけを置き換える", () => {
    expect(replaced("  Expenses:Food  1000 JP|")).toBe("JP");
  });

  it("タグは # から置き換える", () => {
    expect(replaced('2025-01-28 * "店" "食料品" #groc|')).toBe("#groc");
  });

  it("何も打っていないところでは、置き換える範囲を持たない", () => {
    expect(replaced("  |")).toBe("");
  });
});
