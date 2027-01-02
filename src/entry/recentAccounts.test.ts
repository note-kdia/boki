import { describe, expect, it } from "vitest";

import { recentIn, withRecent } from "./recentAccounts";

/**
 * 最近使った勘定科目の覚え方。
 *
 * 覚えるのはこの端末で最後に選んだ順で、台帳の中身ではない。台帳をまたいで
 * 一つの記録なので、出すときに「いま選べるもの」で絞る。
 */

describe("使った順に覚える", () => {
  it("使ったものが先頭に来る", () => {
    expect(withRecent(["Expenses:Rent"], "Expenses:Food")).toEqual([
      "Expenses:Food",
      "Expenses:Rent",
    ]);
  });

  it("前に使ったものをまた使うと、二つには増えず先頭へ移る", () => {
    expect(
      withRecent(["Expenses:Rent", "Expenses:Food"], "Expenses:Food"),
    ).toEqual(["Expenses:Food", "Expenses:Rent"]);
  });

  it("覚える数には上限があり、古いものから落ちる", () => {
    expect(withRecent(["a", "b", "c"], "d", 3)).toEqual(["d", "a", "b"]);
  });
});

describe("出すときに絞る", () => {
  it("いま選べないもの (別の台帳の科目や、向きの違う科目) は出さない", () => {
    const recent = ["Income:Salary", "Expenses:Food", "Expenses:Rent"];

    expect(recentIn(recent, [], ["Expenses:Food", "Expenses:Rent"], 8)).toEqual(
      ["Expenses:Food", "Expenses:Rent"],
    );
  });

  it("出すのは頭から数えた分だけ", () => {
    expect(recentIn(["a", "b", "c"], [], ["a", "b", "c"], 2)).toEqual([
      "a",
      "b",
    ]);
  });
});

describe("台帳の実績で補う", () => {
  const options = ["Expenses:Food", "Expenses:Rent", "Expenses:Travel"];

  it("端末で使ったものが先で、足りない分だけ台帳の取引の科目が重複なく続く", () => {
    expect(
      recentIn(
        ["Expenses:Travel"],
        ["Expenses:Food", "Assets:Cash", "Expenses:Travel", "Expenses:Rent"],
        options,
        8,
      ),
    ).toEqual(["Expenses:Travel", "Expenses:Food", "Expenses:Rent"]);
  });

  it("端末の履歴だけで数が足りれば、台帳からは補わない", () => {
    expect(
      recentIn(
        ["Expenses:Travel", "Expenses:Rent"],
        ["Expenses:Food"],
        options,
        2,
      ),
    ).toEqual(["Expenses:Travel", "Expenses:Rent"]);
  });
});
