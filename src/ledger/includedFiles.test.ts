import { describe, expect, it } from "vitest";

import { includedFiles } from "./includedFiles";

/**
 * 台帳がどのファイルで出来ているかを、テキストから辿る仕様。
 *
 * 書き込み先の候補を絞るために使う。ここに出てこないファイルに書くと、保存は
 * できるのに仕訳帳に出てこない。include の解き方は rustledger に合わせてある
 * (include を書いたファイルからの相対)。
 */

describe("入口から辿る", () => {
  it("入口だけの台帳では、入口が一つ挙がる", () => {
    const files = { "main.beancount": '2025-01-01 open Assets:Cash\n' };

    expect(includedFiles(files, "main.beancount")).toEqual(["main.beancount"]);
  });

  it("include したファイルが、書いた順に続く", () => {
    const files = {
      "main.beancount": 'include "accounts.beancount"\ninclude "2025.beancount"\n',
      "accounts.beancount": "",
      "2025.beancount": "",
    };

    expect(includedFiles(files, "main.beancount")).toEqual([
      "main.beancount",
      "accounts.beancount",
      "2025.beancount",
    ]);
  });

  it("include の入れ子も辿る", () => {
    const files = {
      "main.beancount": 'include "2025/index.beancount"\n',
      "2025/index.beancount": 'include "01.beancount"\n',
      "2025/01.beancount": "",
    };

    expect(includedFiles(files, "main.beancount")).toEqual([
      "main.beancount",
      "2025/index.beancount",
      "2025/01.beancount",
    ]);
  });

  it("include されていないファイルは挙がらない", () => {
    const files = {
      "main.beancount": 'include "accounts.beancount"\n',
      "accounts.beancount": "",
      // 取り込んだが include し忘れたファイル
      "2024.beancount": '2024-01-05 * "去年の記録" ""\n',
    };

    expect(includedFiles(files, "main.beancount")).not.toContain("2024.beancount");
  });
});

describe("壊れた書き方でも止まらない", () => {
  it("台帳に無いファイルを include していても、他は挙がる", () => {
    const files = {
      "main.beancount": 'include "missing.beancount"\ninclude "accounts.beancount"\n',
      "accounts.beancount": "",
    };

    expect(includedFiles(files, "main.beancount")).toEqual([
      "main.beancount",
      "accounts.beancount",
    ]);
  });

  it("同じファイルを二度 include しても、一度だけ挙がる", () => {
    const files = {
      "main.beancount": 'include "accounts.beancount"\ninclude "./accounts.beancount"\n',
      "accounts.beancount": "",
    };

    expect(includedFiles(files, "main.beancount")).toEqual([
      "main.beancount",
      "accounts.beancount",
    ]);
  });

  it("互いに include し合っていても回り続けない", () => {
    const files = {
      "main.beancount": 'include "a.beancount"\n',
      "a.beancount": 'include "main.beancount"\n',
    };

    expect(includedFiles(files, "main.beancount")).toEqual([
      "main.beancount",
      "a.beancount",
    ]);
  });

  it("入口が保存領域に無ければ、何も挙がらない", () => {
    expect(includedFiles({}, "main.beancount")).toEqual([]);
  });
});
