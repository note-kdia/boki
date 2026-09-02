import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";

import { App } from "../App";
import { LedgerProvider } from "../ledger/LedgerProvider";
import type { FileMap } from "../ledger/rustledger";
import { openTestLedger } from "../test/ledgerHarness";

/**
 * 残高の画面。家計簿を付ける人が「今月いくら使ったか」「いくら残っているか」を
 * 見にくる場面をなぞる。
 *
 * 資産はその日までの残高、費用はその期間に使った分、という読み分けが中心。
 */

const LEDGER: FileMap = {
  "main.beancount": `option "title" "家計簿"
option "operating_currency" "JPY"

1999-01-01 custom "ray-option" "language" "ja"

2024-12-01 open Assets:Bank:Yucho JPY
2024-12-01 open Assets:Cash JPY
2024-12-01 open Income:Salary JPY
2024-12-01 open Expenses:Food JPY
2024-12-01 open Expenses:Food:Groceries JPY
2024-12-01 open Expenses:Rent JPY
2024-12-01 open Equity:Opening JPY

2024-12-01 * "開始残高"
  Assets:Bank:Yucho  100000 JPY
  Equity:Opening

2025-01-25 * "勤務先" "1月分給与"
  Assets:Bank:Yucho  320000 JPY
  Income:Salary

2025-01-27 * "大家" "1月分家賃"
  Expenses:Rent       85000 JPY
  Assets:Bank:Yucho

2025-01-28 * "スーパー" "食料品"
  Expenses:Food:Groceries  4200 JPY
  Assets:Cash

2025-01-30 * "コンビニ" "昼食"
  Expenses:Food        780 JPY
  Assets:Cash
`,
};

const JANUARY = "/balances?from=2025-01-01&to=2025-01-31";

async function openBalances(route = JANUARY, files: FileMap = LEDGER) {
  render(
    <MemoryRouter initialEntries={[route]}>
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

/** 並んでいる行を「口座名 金額」で読み取る。 */
async function listedRows(): Promise<string[]> {
  const list = await screen.findByRole("list");
  return within(list)
    .getAllByRole("listitem")
    .map((row) => {
      const account = row.querySelector(".cell-main")?.textContent ?? "";
      const number = row.querySelector(".cell-number")?.textContent ?? "";
      return `${account} ${number}`;
    });
}

describe("その月の残高を見る", () => {
  it("資産は残高、費用はその月に使った分として並ぶ", async () => {
    await openBalances();

    expect(await listedRows()).toEqual([
      "Assets 330020",
      "Bank 335000",
      "Yucho 335000",
      "Cash -4980",
      "Equity -100000",
      "Opening -100000",
      "Income -320000",
      "Salary -320000",
      "Expenses 89980",
      "Food 4980",
      "Groceries 4200",
      "Rent 85000",
    ]);
  });

  it("親の行には子の合計が出る", async () => {
    await openBalances();

    const rows = await listedRows();
    // 食費 780 と食料品 4200 を合わせた 4980 が Food の行に出る
    expect(rows).toContain("Food 4980");
    expect(rows).toContain("Groceries 4200");
  });

  it("期間を変えると、その期間の数字になる", async () => {
    await openBalances();

    fireEvent.change(screen.getByLabelText("開始"), {
      target: { value: "2025-01-29" },
    });

    // 29日以降に使ったのは昼食の 780 だけ。資産は残高なのでそのまま
    await screen.findAllByText("780");
    const rows = await listedRows();
    expect(rows).toContain("Expenses 780");
    expect(rows).toContain("Yucho 335000");
  });

  it("その期間に何も無ければ、その旨が出る", async () => {
    await openBalances("/balances?from=2020-01-01&to=2020-12-31");

    expect(await screen.findByText("この期間の記録はありません。")).toBeTruthy();
  });
});

describe("集計から明細へ降りる", () => {
  it("口座の行から、その口座と期間で絞った仕訳帳へ飛べる", async () => {
    await openBalances();

    fireEvent.click(await screen.findByRole("link", { name: "Rent" }));

    // 仕訳帳が、その口座とその期間で絞られた状態で開く
    expect(
      screen.getByLabelText<HTMLInputElement>("口座").value,
    ).toBe("Expenses:Rent");
    expect(screen.getByLabelText<HTMLInputElement>("開始").value).toBe(
      "2025-01-01",
    );
    expect(screen.getByText(/2月分家賃|1月分家賃/)).toBeTruthy();
  });
});

describe("台帳の書き方に沿う", () => {
  it("根の名前を変えた台帳では、その名前の根が並ぶ", async () => {
    const renamed: FileMap = {
      "main.beancount": `option "operating_currency" "JPY"
option "name_assets" "資産"
option "name_expenses" "費用"

1999-01-01 custom "ray-option" "language" "ja"

2024-12-01 open 資産:銀行 JPY
2024-12-01 open 費用:食費 JPY

2025-01-28 * "スーパー" "食料品"
  費用:食費   4200 JPY
  資産:銀行
`,
    };

    await openBalances(JANUARY, renamed);

    expect(await listedRows()).toEqual([
      "資産 -4200",
      "銀行 -4200",
      "費用 4200",
      "食費 4200",
    ]);
  });
});
