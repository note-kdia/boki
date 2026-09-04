import { describe, expect, it } from "vitest";

import {
  duplicatesOf,
  findDuplicates,
  signatureOfPostings,
} from "./duplicates";
import { loadRustledger, type FileMap } from "./rustledger";

/**
 * 同じ記入を二度書いてしまったときに、それに気付けること。
 *
 * 台帳のテキストから本物の台帳を組んで見る。金額を省いた posting は台帳が
 * 補完するので、突き合わせに載るのは補完後の姿になる。
 */

const ACCOUNTS = `2025-01-01 open Assets:Bank:Yucho JPY
2025-01-01 open Assets:Cash JPY
2025-01-01 open Liabilities:Card JPY
2025-01-01 open Expenses:Food JPY
2025-01-01 open Expenses:Rent JPY
`;

async function directivesOf(journal: string) {
  const { Ledger } = await loadRustledger();
  const files: FileMap = {
    "main.beancount": `option "operating_currency" "JPY"\ninclude "accounts.beancount"\n\n${journal}`,
    "accounts.beancount": ACCOUNTS,
  };
  return Ledger.fromFiles(files, "main.beancount").getDirectives();
}

describe("重複の候補を挙げる", () => {
  it("同じ日に同じ買い物を二度書いたら、その二件が組で挙がる", async () => {
    const directives = await directivesOf(`2025-01-28 * "スーパー" "食料品"
  Expenses:Food         4200 JPY
  Assets:Bank:Yucho

2025-01-28 * "スーパー" "食料品"
  Expenses:Food         4200 JPY
  Assets:Bank:Yucho
`);

    const [candidate, ...rest] = findDuplicates(directives);
    expect(rest).toEqual([]);
    expect(candidate.entry).toMatchObject({ date: "2025-01-28" });
    expect(candidate.earlier).toMatchObject({ date: "2025-01-28" });
    // 後から書いたほうを、先に書いてあるほうと組む
    expect(candidate.entry).not.toBe(candidate.earlier);
  });

  it("打ち方が違っても、日付と勘定科目と額が同じなら挙がる", async () => {
    // 一度目は店の名前を書き、二度目は摘要だけ。桁区切りの有無も揃っていない
    const directives = await directivesOf(`2025-01-28 * "スーパー" "食料品"
  Expenses:Food         4200 JPY
  Assets:Bank:Yucho

2025-01-28 * "食料品を買った"
  Expenses:Food       4,200.00 JPY
  Assets:Bank:Yucho
`);

    expect(findDuplicates(directives)).toHaveLength(1);
  });

  it("額が違えば、同じ店で同じ日でも挙げない", async () => {
    const directives = await directivesOf(`2025-01-28 * "スーパー" "食料品"
  Expenses:Food          780 JPY
  Assets:Bank:Yucho

2025-01-28 * "スーパー" "日用品"
  Expenses:Food          800 JPY
  Assets:Bank:Yucho
`);

    expect(findDuplicates(directives)).toEqual([]);
  });

  it("日が違えば挙げない (毎日同じ額で買うものを重複にしない)", async () => {
    const directives = await directivesOf(`2025-01-27 * "コンビニ" "昼食"
  Expenses:Food          780 JPY
  Assets:Cash

2025-01-28 * "コンビニ" "昼食"
  Expenses:Food          780 JPY
  Assets:Cash
`);

    expect(findDuplicates(directives)).toEqual([]);
    // 窓を広げれば、同じものが挙がる
    expect(findDuplicates(directives, 1)).toHaveLength(1);
  });

  it("払った先が違えば挙げない (現金とカードの別々の買い物)", async () => {
    const directives = await directivesOf(`2025-01-28 * "スーパー" "食料品"
  Expenses:Food         4200 JPY
  Assets:Cash

2025-01-28 * "スーパー" "食料品"
  Expenses:Food         4200 JPY
  Liabilities:Card
`);

    // 食費の額は揃うが、勘定科目の集合はどちらも他方に収まらない
    expect(findDuplicates(directives)).toEqual([]);
  });

  it("三件並んだら、二件目と三件目がそれぞれ一件目と組む", async () => {
    const twice = `2025-01-28 * "スーパー" "食料品"
  Expenses:Food         4200 JPY
  Assets:Bank:Yucho
`;
    const directives = await directivesOf(`${twice}\n${twice}\n${twice}`);

    const candidates = findDuplicates(directives);
    expect(candidates).toHaveLength(2);
    expect(candidates[0].earlier).toBe(candidates[1].earlier);
  });

  it("残高の確認は、同じものが二度あっても重複にしない", async () => {
    const directives = await directivesOf(`2025-01-28 balance Assets:Cash 0 JPY
2025-01-28 balance Assets:Cash 0 JPY
`);

    expect(findDuplicates(directives)).toEqual([]);
  });
});

describe("これから書く一件が、台帳にあるものと重なるか", () => {
  it("金額を片方しか打っていなくても、その額で重なりが分かる", async () => {
    const directives = await directivesOf(`2025-01-28 * "スーパー" "食料品"
  Expenses:Food         4200 JPY
  Assets:Bank:Yucho
`);

    // 記入の欄に打った途中の姿。貸方の額は台帳に任せるので空
    const draft = signatureOfPostings("2025-01-28", [
      { account: "Expenses:Food", units: { number: "4200", currency: "JPY" } },
      { account: "Assets:Bank:Yucho" },
    ]);

    expect(duplicatesOf(draft, directives)).toMatchObject([
      { date: "2025-01-28", narration: "食料品" },
    ]);
  });

  it("重なるものが無ければ、何も返らない", async () => {
    const directives = await directivesOf(`2025-01-28 * "スーパー" "食料品"
  Expenses:Food         4200 JPY
  Assets:Bank:Yucho
`);

    const draft = signatureOfPostings("2025-01-28", [
      { account: "Expenses:Rent", units: { number: "85000", currency: "JPY" } },
      { account: "Assets:Bank:Yucho" },
    ]);

    expect(duplicatesOf(draft, directives)).toEqual([]);
  });
});
