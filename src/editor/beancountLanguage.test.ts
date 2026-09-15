import { describe, expect, it } from "vitest";

import { tokenizeLine, type BeancountToken } from "./beancountLanguage";

/**
 * 家計簿のテキストを読むときに、どこが何として色づくかを決めておく。
 *
 * 見ているのは「構造が見分けられること」だけで、台帳として正しいかは
 * ここでは判じない (誤りは rustledger が lint として返す)。
 */

/** 種別の付いたトークンだけを `種別:文字` の形で並べる。 */
function shape(line: string): string[] {
  return tokenizeLine(line)
    .filter((token: BeancountToken) => token.token !== null)
    .map((token) => `${token.token}:${token.text}`);
}

describe("beancount のトークン分け", () => {
  it("取引の見出しは、日付・フラグ・相手先・摘要・タグに分かれる", () => {
    expect(shape('2025-01-28 * "スーパー" "食料品" #groceries')).toEqual([
      "date:2025-01-28",
      "flag:*",
      'string:"スーパー"',
      'string:"食料品"',
      "tag:#groceries",
    ]);
  });

  it("posting の行は、勘定科目・金額・通貨に分かれる", () => {
    expect(shape("  Expenses:Food         4200 JPY")).toEqual([
      "account:Expenses:Food",
      "number:4200",
      "currency:JPY",
    ]);
  });

  it("勘定科目だけの posting も、通貨と取り違えない", () => {
    expect(shape("  Assets:Bank:Yucho")).toEqual(["account:Assets:Bank:Yucho"]);
  });

  it("日本語の根も、中黒を含む区分も、勘定科目として読む", () => {
    expect(shape("  費用:音楽:カラオケ・スタジオ   4200 JPY")).toEqual([
      "account:費用:音楽:カラオケ・スタジオ",
      "number:4200",
      "currency:JPY",
    ]);
  });

  it("directive の種別は日付のあとでだけ種別として読む", () => {
    expect(shape("2025-01-01 open Assets:Bank:Yucho   JPY")).toEqual([
      "date:2025-01-01",
      "keyword:open",
      "account:Assets:Bank:Yucho",
      "currency:JPY",
    ]);
    // 摘要に同じ語が出てきても、文字列は文字列のまま
    expect(shape('2025-01-05 * "書店" "open 記念"')).toEqual([
      "date:2025-01-05",
      "flag:*",
      'string:"書店"',
      'string:"open 記念"',
    ]);
  });

  it("行頭の指示 (option や include) は日付なしで読む", () => {
    expect(shape('option "title" "家計簿"')).toEqual([
      "pragma:option",
      'string:"title"',
      'string:"家計簿"',
    ]);
    expect(shape('include "accounts.beancount"')).toEqual([
      "pragma:include",
      'string:"accounts.beancount"',
    ]);
  });

  it("boki の設定行も、custom directive として普通に読める", () => {
    expect(shape('2026-09-02 custom "boki-option" "language" "ja"')).toEqual([
      "date:2026-09-02",
      "keyword:custom",
      'string:"boki-option"',
      'string:"language"',
      'string:"ja"',
    ]);
  });

  it("メタデータのキーは、勘定科目と区別して読む", () => {
    expect(shape('  document: "receipt.pdf"')).toEqual([
      "metaKey:document:",
      'string:"receipt.pdf"',
    ]);
  });

  it("原価と価格の記号を、金額と切り離して読む", () => {
    expect(shape("  Assets:Broker  10 ACME {120.50 USD} @ 130.00 USD")).toEqual(
      [
        "account:Assets:Broker",
        "number:10",
        "currency:ACME",
        "operator:{",
        "number:120.50",
        "currency:USD",
        "operator:}",
        "operator:@",
        "number:130.00",
        "currency:USD",
      ],
    );
  });

  it("桁区切りを含む金額を 1 つの数として読む", () => {
    expect(shape("  Expenses:Rent  85,000 JPY")).toEqual([
      "account:Expenses:Rent",
      "number:85,000",
      "currency:JPY",
    ]);
  });

  it("セミコロンから行末まではコメントで、中身は解釈しない", () => {
    expect(shape("  Expenses:Food  4200 JPY ; 2025-01-28 open メモ")).toEqual([
      "account:Expenses:Food",
      "number:4200",
      "currency:JPY",
      "comment:; 2025-01-28 open メモ",
    ]);
  });

  it("文字列が閉じていない書きかけの行でも、その行のうちに読み終える", () => {
    expect(shape('2025-01-28 * "スーパ')).toEqual([
      "date:2025-01-28",
      "flag:*",
      'string:"スーパ',
    ]);
  });
});
