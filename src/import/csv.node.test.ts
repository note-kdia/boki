import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

import { decodeCsv, guessEncoding, parseCsv } from "./csv";

/**
 * 実際の明細に出てくる形を、表に開けることの仕様。
 *
 * `fixtures/` は手元の三つ (カード・電子マネー・銀行) の形をそのまま写し、
 * 中身だけを架空の取引に差し替えたもの。文字コード・改行・引用・前置きの行は
 * 本物と同じにしてある。
 */

/**
 * 明細は文字コードごと写したいので、バイト列で読む。ブラウザ向けの環境で
 * 走っているため `import.meta.url` は http の URL になり、パスの起点にできない。
 * vitest はプロジェクトの根で走るので、そこからの相対で取る。
 */
function fixture(name: string): Uint8Array {
  return new Uint8Array(readFileSync(resolve(process.cwd(), "src/import/fixtures", name)));
}

function open(name: string): string[][] {
  const bytes = fixture(name);
  return parseCsv(decodeCsv(bytes, guessEncoding(bytes)));
}

describe("カードの明細 (CP932、全欄が引用つき)", () => {
  it("明細の前に並ぶ行も、列数が違うまま返る", () => {
    const rows = open("card.csv");

    // 支払日・請求額の四行と、区切りの一行。読み飛ばすかどうかは上の層が決める
    expect(rows[0]).toEqual(["", "", "今回のお支払日", "2026/09/10"]);
    expect(rows[4]).toEqual(["【ご利用明細】"]);
    expect(rows[5][2]).toBe("ご利用日");
  });

  it("CP932 の二バイト文字に改行と同じ値が現れても、行が割れない", () => {
    // 全角の `ｅ` は 0x82 0x85。バイト列のまま行に切ると、ここで割れる
    expect(fixture("card.csv")).toContain(0x85);

    const rows = open("card.csv");

    expect(rows[6][10]).toBe("Ｓａｍｐｌｅ　Ｐａｙご利用分");
  });

  it("引用の中の改行は、一つの欄のまま残る", () => {
    const rows = open("card.csv");
    const overseas = rows[rows.length - 1];

    expect(overseas[3]).toBe("SAMPLE SHOP OVERSEAS");
    expect(overseas[10].split("\n")).toEqual([
      "（現地通貨額）５．００／ＵＳＤ",
      "（換算レート）２００．０００円／ＵＳＤ",
      "（換算日）０７／２２",
    ]);
  });

  it("日付の頭に空白が付いていても、そのまま返る (落とすのは上の層)", () => {
    expect(open("card.csv")[6][2]).toBe(" 2026/07/16");
  });

  it("同じ日に同じ額の行が何度も並ぶ", () => {
    const rows = open("card.csv").slice(6);
    const vending = rows.filter((row) => row[3].includes("ジハンキ"));

    // 自販機のように、同じ日・同じ額・同じ店が続く明細が実際にある。
    // 取り込み済みかどうかを一件ずつではなく件数で見る必要があるのはこのため
    expect(vending).toHaveLength(3);
    expect(new Set(vending.map((row) => row.join("\t"))).size).toBe(1);
  });
});

describe("電子マネーの明細 (UTF-8 BOM、必要な欄だけ引用)", () => {
  it("BOM は最初の見出しに残らない", () => {
    expect(guessEncoding(fixture("wallet.csv"))).toBe("utf-8");
    expect(open("wallet.csv")[0][0]).toBe("取引日");
  });

  it("引用の中のカンマでは欄が割れない", () => {
    const rows = open("wallet.csv");
    const split = rows.find((row) => row[8] === "ミホン配達" && row[1] !== "-");

    expect(split?.[9]).toBe("ミホンポイント (4円), サンプル残高 (1,270円)");
    expect(split).toHaveLength(13);
  });

  it("空欄の代わりの `-` と、桁区切り付きの金額はそのまま返る", () => {
    const [, first] = open("wallet.csv");

    expect(first[1]).toBe("8");
    expect(first[2]).toBe("-");
    expect(open("wallet.csv")[3][1]).toBe("1,274");
  });
});

describe("銀行の明細 (CP932、LF、行末にカンマ)", () => {
  it("行末のカンマが作る空欄は落ちない", () => {
    const rows = open("bank.csv");

    expect(guessEncoding(fixture("bank.csv"))).toBe("shift_jis");
    expect(rows[7]).toHaveLength(8);
    expect(rows[7][7]).toBe("");
    expect(rows[8]).toEqual([
      "20260801",
      "202608010000001",
      "",
      "110",
      "ＲＴ",
      "(ﾐﾎﾝﾃﾞﾋﾞﾂﾄ)",
      "9890",
      "",
    ]);
  });

  it("最後の行のあとに空の行は増えない", () => {
    const rows = open("bank.csv");

    expect(rows).toHaveLength(12);
    expect(rows[11][0]).toBe("20260810");
  });
});

describe("引用の書き方", () => {
  it("引用の中の二重引用符は一つに畳む", () => {
    expect(parseCsv('a,"言った""そうだ",c')).toEqual([["a", '言った"そうだ', "c"]]);
  });

  it("最後の行に改行が無くても、その行は返る", () => {
    expect(parseCsv("a,b\nc,d")).toEqual([
      ["a", "b"],
      ["c", "d"],
    ]);
  });

  it("引用が閉じないまま終わっても、そこまでを返す", () => {
    // 壊れた明細でも画面には出す。人が見て直せばよく、投げるほどのことではない
    expect(parseCsv('a,"閉じない')).toEqual([["a", "閉じない"]]);
  });

  it("区切りは選べる", () => {
    expect(parseCsv("a\tb\nc\td", "\t")).toEqual([
      ["a", "b"],
      ["c", "d"],
    ]);
  });
});
