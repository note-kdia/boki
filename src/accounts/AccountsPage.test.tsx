import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it } from "vitest";

import { App } from "../App";
import { LedgerProvider } from "../ledger/LedgerProvider";
import type { FileMap } from "../ledger/rustledger";
import { openTestLedger } from "../test/ledgerHarness";
import { narrowScreen, wideScreen } from "../test/viewport";
import { MESSAGES } from "../ui/messages";

const LEDGER: FileMap = {
  "main.beancount": `option "title" "家計簿"
option "operating_currency" "JPY"

1999-01-01 custom "boki-option" "language" "ja"
include "accounts.beancount"

2025-01-25 * "勤務先" "給与"
  Assets:Bank:Yucho  320000 JPY
  Income:Salary

2025-01-27 * "大家" "家賃"
  Expenses:Rent       85000 JPY
  Assets:Bank:Yucho

2025-01-28 * "スーパー" "食料品"
  Expenses:Food        4200 JPY
  Assets:Cash
`,
  "accounts.beancount": `2024-01-01 open Assets:Bank:Yucho JPY
2024-01-01 open Assets:Cash JPY
2024-01-01 open Assets:Savings JPY
2024-01-01 open Income:Salary JPY
2024-01-01 open Expenses:Food JPY
2024-01-01 open Expenses:Rent JPY
2024-01-01 open Expenses:Travel JPY
2024-01-01 open Expenses:Old JPY
2024-12-31 close Expenses:Old
`,
};

async function openAccounts(route = "/accounts", files: FileMap = LEDGER) {
  render(
    <MemoryRouter initialEntries={[route]}>
      <LedgerProvider
        open={() => openTestLedger({ files, entryPoint: "main.beancount" })}
      >
        <App />
      </LedgerProvider>
    </MemoryRouter>,
  );
  await screen.findByRole("link", { name: "勘定科目" });
  await screen.findByText("Yucho");
}

function listedAccountNames(sectionTitle: string): string[] {
  const section = [...document.querySelectorAll(".accounts-section")].find(
    (el) => el.querySelector(".accounts-section-title")?.textContent === sectionTitle,
  );
  if (section === undefined) return [];
  return [...section.querySelectorAll(".account-row")].map(
    (row) =>
      row.querySelector(".tree-link-name, .account-group-name")?.textContent ?? "",
  );
}

afterEach(() => {
  cleanup();
  wideScreen();
});

describe("勘定科目の一覧と絞り込み", () => {
  it("未使用・閉鎖済みを含め5科目ごとに表示し、状態や検索語で絞り込める", async () => {
    await openAccounts();

    expect(listedAccountNames("Assets")).toEqual([
      "Bank",
      "Yucho",
      "Cash",
      "Savings",
    ]);
    expect(listedAccountNames("Expenses")).toEqual([
      "Food",
      "Old",
      "Rent",
      "Travel",
    ]);

    // 未使用フィルタでは取引の無い open 科目だけが残る
    fireEvent.click(
      screen.getByRole("button", { name: MESSAGES.ja.accounts.filters.unused }),
    );
    expect(listedAccountNames("Assets")).toEqual(["Savings"]);
    expect(listedAccountNames("Expenses")).toEqual(["Travel"]);

    // 閉鎖済みフィルタでは close 済みだけが残る
    fireEvent.click(
      screen.getByRole("button", { name: MESSAGES.ja.accounts.filters.closed }),
    );
    expect(listedAccountNames("Expenses")).toEqual(["Old"]);
    expect(listedAccountNames("Assets")).toEqual([]);

    // すべてに戻して検索する
    fireEvent.click(
      screen.getByRole("button", { name: MESSAGES.ja.accounts.filters.all }),
    );
    fireEvent.change(
      screen.getByPlaceholderText(MESSAGES.ja.accounts.searchPlaceholder),
      { target: { value: "yucho" } },
    );
    expect(listedAccountNames("Assets")).toEqual(["Bank", "Yucho"]);
    expect(listedAccountNames("Expenses")).toEqual([]);
  });
});

describe("勘定科目の追加・閉鎖・定義編集", () => {
  it("新しい勘定科目を追加でき、既存の open が集まるファイルへ書かれる", async () => {
    await openAccounts();

    fireEvent.click(
      screen.getByRole("button", {
        name: MESSAGES.ja.accounts.addChild("Expenses"),
      }),
    );

    const nameInput = screen.getByLabelText<HTMLInputElement>(
      MESSAGES.ja.accounts.accountName,
    );
    expect(nameInput.value).toBe("Expenses:");
    fireEvent.change(nameInput, { target: { value: "Expenses:Books" } });
    fireEvent.click(
      screen.getByRole("button", { name: MESSAGES.ja.accounts.save }),
    );

    await waitFor(() => {
      expect(listedAccountNames("Expenses")).toContain("Books");
    });

    // 編集ボタンから開くと accounts.beancount 内の定義行が開く
    fireEvent.click(
      screen.getByRole("button", {
        name: MESSAGES.ja.accounts.editAccount("Expenses:Books"),
      }),
    );
    const dialog = await screen.findByRole("dialog");
    expect(dialog.getAttribute("aria-label")).toMatch(/^accounts\.beancount:/);
  });

  it("有効な勘定科目を閉鎖できる", async () => {
    await openAccounts();

    fireEvent.click(
      screen.getByRole("button", {
        name: MESSAGES.ja.accounts.closeAccount("Expenses:Travel"),
      }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: MESSAGES.ja.accounts.close }),
    );

    await waitFor(() => {
      fireEvent.click(
        screen.getByRole("button", { name: MESSAGES.ja.accounts.filters.closed }),
      );
      expect(listedAccountNames("Expenses")).toEqual(["Old", "Travel"]);
    });
  });
});

describe("勘定科目の並び替えと他画面への反映", () => {
  it("並び替えた順序がサジェスト・貸借対照表・モバイル簡易入力に反映され、リセットできる", async () => {
    await openAccounts();

    // Expenses の並び: Food, Old, Rent, Travel -> Rent を一番上まで上げる
    fireEvent.click(
      screen.getByRole("button", {
        name: MESSAGES.ja.accounts.moveUp("Expenses:Rent"),
      }),
    );
    await waitFor(() => {
      expect(listedAccountNames("Expenses")).toEqual([
        "Food",
        "Rent",
        "Old",
        "Travel",
      ]);
    });

    fireEvent.click(
      screen.getByRole("button", {
        name: MESSAGES.ja.accounts.moveUp("Expenses:Rent"),
      }),
    );
    await waitFor(() => {
      expect(listedAccountNames("Expenses")).toEqual([
        "Rent",
        "Food",
        "Old",
        "Travel",
      ]);
    });

    // Assets の並び: Bank, Cash, Savings -> Cash を Bank より上にする
    fireEvent.click(
      screen.getByRole("button", {
        name: MESSAGES.ja.accounts.moveUp("Assets:Cash"),
      }),
    );
    await waitFor(() => {
      expect(listedAccountNames("Assets")).toEqual([
        "Cash",
        "Bank",
        "Yucho",
        "Savings",
      ]);
    });

    // 1. 仕訳帳の口座フィルタ（サジェスト）に反映される
    fireEvent.click(screen.getByRole("link", { name: "仕訳帳" }));
    const accountFilter = await screen.findByLabelText("勘定科目");
    fireEvent.focus(accountFilter);
    fireEvent.change(accountFilter, { target: { value: "Expenses:" } });
    const options = screen
      .getAllByRole("option")
      .map((el) => el.textContent ?? "");
    expect(options.indexOf("Expenses:Rent")).toBeLessThan(
      options.indexOf("Expenses:Food"),
    );

    // 2. 貸借対照表のツリー順に反映される
    fireEvent.click(screen.getByRole("link", { name: "貸借対照表" }));
    await screen.findByText("Yucho");
    const bsNames = [...document.querySelectorAll(".tree-row .cell-main")].map(
      (el) => el.textContent ?? "",
    );
    expect(bsNames.indexOf("Cash")).toBeLessThan(bsNames.indexOf("Bank"));

    // 3. モバイル簡易入力の科目選択（すべて）に反映される
    narrowScreen();
    fireEvent.click(document.querySelector<HTMLButtonElement>(".action-fab")!);
    // 金額の段から「次へ」で詳細へ進み、勘定科目選択を開く
    fireEvent.click(await screen.findByRole("button", { name: "1" }));
    fireEvent.click(screen.getByRole("button", { name: "次へ" }));
    fireEvent.click(
      await screen.findByRole("button", { name: /勘定科目/ }),
    );
    const allSection = await screen.findByRole("region", {
      name: MESSAGES.ja.entry.simple.all,
    });
    const pickerButtons = [...allSection.querySelectorAll("button")].map(
      (el) => el.textContent ?? "",
    );
    expect(pickerButtons.indexOf("Rent")).toBeLessThan(
      pickerButtons.indexOf("Food"),
    );

    // 4. 勘定科目画面に戻ってリセットすると元の名前順に戻る
    wideScreen();
    fireEvent.click(screen.getByRole("link", { name: "勘定科目" }));
    fireEvent.click(
      await screen.findByRole("button", {
        name: MESSAGES.ja.accounts.resetOrder,
      }),
    );
    await waitFor(() => {
      expect(listedAccountNames("Expenses")).toEqual([
        "Food",
        "Old",
        "Rent",
        "Travel",
      ]);
    });
  });
});
