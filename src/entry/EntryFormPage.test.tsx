import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";

import { App } from "../App";
import { LedgerProvider } from "../ledger/LedgerProvider";
import type { FileMap } from "../ledger/rustledger";
import { openTestLedger } from "../test/ledgerHarness";

/**
 * 記入の画面。家計簿を付ける人の操作をそのままなぞる。
 *
 * 打ち込んだものが台帳のテキストになり、仕訳帳に出るところまでを一つの筋として
 * 見る。書き損じたときに何が起きるか (書かせない / 書かせる) の切り分けも
 * ここで確かめる。
 */

const LEDGER: FileMap = {
  "main.beancount": `option "title" "家計簿"
option "operating_currency" "JPY"

1999-01-01 custom "ray-option" "language" "ja"

include "accounts.beancount"

2025-01-25 * "勤務先" "1月分給与"
  Assets:Bank:Yucho   320000 JPY
  Income:Salary

2025-01-28 * "スーパー" "食料品" #groceries
  Expenses:Food         4200 JPY
  Assets:Bank:Yucho
`,
  "accounts.beancount": `2025-01-01 open Assets:Bank:Yucho   JPY
2025-01-01 open Income:Salary       JPY
2025-01-01 open Expenses:Food       JPY
2025-01-01 open Expenses:Rent       JPY
`,
};

async function openForm(files: FileMap = LEDGER) {
  render(
    <MemoryRouter initialEntries={["/new"]}>
      <LedgerProvider
        open={() => openTestLedger({ files, entryPoint: "main.beancount" })}
      >
        <App />
      </LedgerProvider>
    </MemoryRouter>,
  );
  // 台帳を読むと、そこに書いてある language が効いて画面が日本語になる
  await screen.findByRole("link", { name: "仕訳帳" });
}

/** 一件ぶんの欄を埋める。埋めない欄はそのまま (既定) にする。 */
function fill(entry: {
  date?: string;
  payee?: string;
  narration?: string;
  tags?: string;
  postings: { account: string; amount?: string; currency?: string }[];
}) {
  if (entry.date !== undefined) {
    fireEvent.change(screen.getByLabelText("日付"), {
      target: { value: entry.date },
    });
  }
  if (entry.payee !== undefined) {
    fireEvent.change(screen.getByLabelText("支払先"), {
      target: { value: entry.payee },
    });
  }
  if (entry.narration !== undefined) {
    fireEvent.change(screen.getByLabelText("摘要"), {
      target: { value: entry.narration },
    });
  }
  if (entry.tags !== undefined) {
    fireEvent.change(screen.getByLabelText("タグ"), {
      target: { value: entry.tags },
    });
  }
  entry.postings.forEach((posting, index) => {
    fireEvent.change(screen.getByLabelText(`勘定科目 ${index + 1}`), {
      target: { value: posting.account },
    });
    fireEvent.change(screen.getByLabelText(`金額 ${index + 1}`), {
      target: { value: posting.amount ?? "" },
    });
    fireEvent.change(screen.getByLabelText(`通貨 ${index + 1}`), {
      target: { value: posting.currency ?? "" },
    });
  });
}

function saveEntry() {
  fireEvent.click(screen.getByRole("button", { name: "保存" }));
}

/** エディタで、そのファイルのテキストをそのまま読む。 */
async function readInEditor(path: string): Promise<string> {
  fireEvent.click(screen.getByRole("link", { name: "エディタ" }));
  fireEvent.click(await screen.findByRole("button", { name: new RegExp(path) }));
  const editor = document.querySelector(".cm-content");
  return editor?.textContent ?? "";
}

describe("一件書いて台帳に入れる", () => {
  it("打ち込んだ記入が、日付の順のところに仕訳帳へ出る", async () => {
    await openForm();

    fill({
      date: "2025-01-27",
      payee: "大家",
      narration: "2月分家賃",
      postings: [
        { account: "Expenses:Rent", amount: "85000", currency: "JPY" },
        { account: "Assets:Bank:Yucho" },
      ],
    });
    saveEntry();

    expect(
      await screen.findByText("main.beancount に保存しました。"),
    ).toBeTruthy();

    fireEvent.click(screen.getByRole("link", { name: "仕訳帳" }));
    const dates = screen
      .getAllByText(/^2025-\d{2}-\d{2}$/)
      .map((cell) => cell.textContent);
    // 仕訳帳は新しい順。書いた 1/27 が、元からある二件の間に入る
    expect(dates.slice(0, 3)).toEqual([
      "2025-01-28",
      "2025-01-27",
      "2025-01-25",
    ]);
  });

  it("金額を片方だけ書けば、残りは beancount が埋める", async () => {
    await openForm();

    fill({
      date: "2025-02-05",
      payee: "コンビニ",
      narration: "昼食",
      postings: [
        { account: "Expenses:Food", amount: "780", currency: "JPY" },
        { account: "Assets:Bank:Yucho" },
      ],
    });
    saveEntry();
    await screen.findByText("main.beancount に保存しました。");

    const text = await readInEditor("main.beancount");
    expect(text).toContain('2025-02-05 * "コンビニ" "昼食"');
    expect(text).toContain("Expenses:Food");
    // 空けた金額はテキストにも書かない (帳尻は台帳が合わせる)
    expect(text).not.toContain("-780");
  });

  it("保存しても画面は閉じず、続けて記入できる", async () => {
    await openForm();

    fill({
      date: "2025-02-05",
      payee: "コンビニ",
      narration: "昼食",
      postings: [
        { account: "Expenses:Food", amount: "780", currency: "JPY" },
        { account: "Assets:Bank:Yucho" },
      ],
    });
    saveEntry();
    await screen.findByText("main.beancount に保存しました。");

    // 摘要と金額は空き、日付は残る (同じ日の記入を続けて打てる)
    expect(screen.getByLabelText("摘要")).toHaveProperty("value", "");
    expect(screen.getByLabelText("金額 1")).toHaveProperty("value", "");
    expect(screen.getByLabelText("日付")).toHaveProperty("value", "2025-02-05");
  });
});

describe("書き損じたとき", () => {
  it("勘定科目の綴りが違えば、その欄に直し方が出て保存されない", async () => {
    await openForm();

    fill({
      date: "2025-02-05",
      narration: "昼食",
      postings: [
        { account: "食費", amount: "780", currency: "JPY" },
        { account: "Assets:Bank:Yucho" },
      ],
    });
    saveEntry();

    expect(screen.getByText(/Assets・Liabilities/)).toBeTruthy();
    expect(screen.queryByText(/保存しました/)).toBeNull();
  });

  it("日本語のタグは書けないと分かる (台帳が受け付けないため)", async () => {
    await openForm();

    fill({
      date: "2025-02-05",
      narration: "昼食",
      tags: "日用品",
      postings: [
        { account: "Expenses:Food", amount: "780", currency: "JPY" },
        { account: "Assets:Bank:Yucho" },
      ],
    });
    saveEntry();

    expect(screen.getByText("英数字と - _ / . だけ使えます。")).toBeTruthy();
    expect(screen.queryByText(/保存しました/)).toBeNull();
  });

  it("open していない勘定科目でも記録は残せる (誤りは台帳の側に出る)", async () => {
    await openForm();

    fill({
      date: "2025-02-05",
      narration: "医者",
      postings: [
        { account: "Expenses:Medical", amount: "1200", currency: "JPY" },
        { account: "Assets:Bank:Yucho" },
      ],
    });
    saveEntry();

    expect(await screen.findByText(/保存しました/)).toBeTruthy();
    expect(
      screen.getByRole("link", { name: /誤り/ }).textContent,
    ).toContain("1");
  });
});

describe("台帳のテキストが壊れているとき", () => {
  it("書かずに、先にエディタで直すよう伝える", async () => {
    await openForm({
      ...LEDGER,
      "main.beancount": `${LEDGER["main.beancount"]}\n2025-03-01 ??? 壊れた行\n`,
    });

    fill({
      date: "2025-03-05",
      narration: "昼食",
      postings: [
        { account: "Expenses:Food", amount: "780", currency: "JPY" },
        { account: "Assets:Bank:Yucho" },
      ],
    });
    saveEntry();

    expect(
      await screen.findByText(/先にエディタで直してください/),
    ).toBeTruthy();
    expect(screen.queryByText(/保存しました/)).toBeNull();
  });
});
