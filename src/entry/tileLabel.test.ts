import stringWidth from "string-width";
import { describe, expect, it } from "vitest";

import {
  MAX_TILE_COLUMNS,
  rootlessNames,
  trimStartToWidth,
  withoutRoot,
} from "./tileLabel";

/**
 * 勘定科目のタイルに出す名前。
 *
 * 後ろの区分ほど具体的なので、収まらないときは先頭側を省略する。
 */

describe("タイルに収まらない名前は先頭側を省略する", () => {
  it("二行に収まる名前は、そのまま出す", () => {
    expect(trimStartToWidth("食費:コンビニ等", MAX_TILE_COLUMNS)).toBe(
      "食費:コンビニ等",
    );
    // ちょうど上限の幅でも省略しない
    expect(trimStartToWidth("食費", 4)).toBe("食費");
  });

  it("長い名前は先頭を … に替え、いちばん具体的な末尾の区分を残す", () => {
    const trimmed = trimStartToWidth(
      "生活費:食費と日用品:外食と中食:コンビニ等",
      MAX_TILE_COLUMNS,
    );

    expect(trimmed).toBe("…食と中食:コンビニ等");
    expect(stringWidth(trimmed)).toBeLessThanOrEqual(MAX_TILE_COLUMNS);
  });

  it("半角の名前は、全角の倍の文字数まで残る", () => {
    expect(trimStartToWidth("Bank:International:Savings", 12)).toBe(
      "…al:Savings",
    );
  });

  it("結合文字や絵文字を途中で切らない", () => {
    // 「か」と結合文字の濁点で一文字
    expect(trimStartToWidth("食費か\u3099す", 6)).toBe("…か\u3099す");
    expect(trimStartToWidth("食費👨‍👩‍👧", 4)).toBe("…👨‍👩‍👧");
  });
});

describe("根を除いた名前", () => {
  it("根の次の区分から後ろを、階層が分かる形で出す", () => {
    expect(withoutRoot("費用:食費:コンビニ等")).toBe("食費:コンビニ等");
    expect(withoutRoot("Assets:Bank:Yucho")).toBe("Bank:Yucho");
  });

  it("根そのものを選べる台帳では、根の名前を出す", () => {
    expect(withoutRoot("Assets")).toBe("Assets");
  });

  it("根を除くと同じ名前になる科目だけ、根を付けて見分けられる", () => {
    expect([
      ...rootlessNames(["Assets:Card", "Assets:Cash", "Liabilities:Card"]).values(),
    ]).toEqual(["Assets:Card", "Cash", "Liabilities:Card"]);
  });
});
