import { describe, expect, it } from "vitest";

import {
  accountTypeOf,
  DEFAULT_ACCOUNT_ROOTS,
  readAccountRoots,
  rootNames,
} from "./accountRoots";
import type { FileMap } from "./rustledger";

/**
 * 勘定科目の根の名前を台帳から読む仕様。
 *
 * beancount は根の名前を差し替えられるので、日本語で家計簿を付ける人は
 * `資産:銀行` のように書ける。boki は五つの名前を決め打ちにせず、その台帳が
 * 使っている名前で判断する。
 */

describe("台帳が使っている根の名前を読む", () => {
  it("何も書いていなければ、beancount の既定のまま", () => {
    const files: FileMap = {
      "main.beancount": '2025-01-01 open Assets:Bank JPY\n',
    };

    expect(readAccountRoots(files, "main.beancount")).toEqual(
      DEFAULT_ACCOUNT_ROOTS,
    );
  });

  it("日本語の名前を書いた台帳では、その名前で読める", () => {
    const files: FileMap = {
      "main.beancount": `option "name_assets" "資産"
option "name_liabilities" "負債"
option "name_equity" "純資産"
option "name_income" "収入"
option "name_expenses" "費用"

2025-01-01 open 資産:銀行 JPY
`,
    };

    expect(rootNames(readAccountRoots(files, "main.beancount"))).toEqual([
      "資産",
      "負債",
      "純資産",
      "収入",
      "費用",
    ]);
  });

  it("一つだけ変えた台帳では、残りは既定のまま", () => {
    const files: FileMap = {
      "main.beancount": 'option "name_expenses" "費用"\n',
    };

    const roots = readAccountRoots(files, "main.beancount");
    expect(roots.expenses).toBe("費用");
    expect(roots.assets).toBe("Assets");
  });

  it("include 先のファイルに書いてあっても効く (台帳がそう扱うため)", () => {
    const files: FileMap = {
      "main.beancount": 'include "settings.beancount"\n',
      "settings.beancount": 'option "name_assets" "資産"\n',
    };

    expect(readAccountRoots(files, "main.beancount").assets).toBe("資産");
  });

  it("台帳に入っていないファイルの設定は読まない", () => {
    const files: FileMap = {
      "main.beancount": '2025-01-01 open Assets:Bank JPY\n',
      "old.beancount": 'option "name_assets" "資産"\n',
    };

    expect(readAccountRoots(files, "main.beancount").assets).toBe("Assets");
  });

  it("同じ設定を二度書いたら、後に書いたほうが効く", () => {
    const files: FileMap = {
      "main.beancount": `option "name_assets" "資産"
option "name_assets" "資産の部"
`,
    };

    expect(readAccountRoots(files, "main.beancount").assets).toBe("資産の部");
  });

  it("コメントに書いた行は設定として読まない", () => {
    const files: FileMap = {
      "main.beancount": '; option "name_assets" "資産"\n',
    };

    expect(readAccountRoots(files, "main.beancount").assets).toBe("Assets");
  });
});

describe("勘定科目の種別を判じる", () => {
  const roots = readAccountRoots(
    { "main.beancount": 'option "name_expenses" "費用"\n' },
    "main.beancount",
  );

  it("台帳の名前で始まる勘定科目は、その種別になる", () => {
    expect(accountTypeOf("費用:食費", roots)).toBe("expenses");
    expect(accountTypeOf("Assets:Bank", roots)).toBe("assets");
  });

  it("根そのものも同じ種別として扱う", () => {
    expect(accountTypeOf("費用", roots)).toBe("expenses");
  });

  it("名前を変えたあとの英語名は、もう種別を持たない (台帳も受け付けない)", () => {
    expect(accountTypeOf("Expenses:Food", roots)).toBeUndefined();
  });

  it("根の名前が途中まで同じだけの勘定科目は、別のものとして扱う", () => {
    expect(accountTypeOf("費用的なもの:食費", roots)).toBeUndefined();
  });
});
