import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";

import { App } from "../App";
import { LedgerProvider } from "../ledger/LedgerProvider";
import type { FileMap } from "../ledger/rustledger";
import { openTestLedger } from "../test/ledgerHarness";
import { MESSAGES } from "../ui/messages";

/**
 * 貸借対照表。「いま何をどれだけ持っていて、どれだけ借りているか」を見にくる
 * 場面をなぞる。
 *
 * 数字はその日までの累計で、負債と純資産は計算書の作法に合わせて正で並ぶ。
 */

const LEDGER: FileMap = {
  "main.beancount": `option "title" "家計簿"
option "operating_currency" "JPY"

1999-01-01 custom "boki-option" "language" "ja"

2024-12-01 open Assets:Bank:Yucho JPY
2024-12-01 open Assets:Cash JPY
2024-12-01 open Liabilities:Card JPY
2024-12-01 open Equity:Opening JPY
2024-12-01 open Income:Salary JPY
2024-12-01 open Expenses:Food JPY
2024-12-01 open Expenses:Rent JPY

2024-12-01 * "開始残高"
  Assets:Bank:Yucho  400000 JPY
  Equity:Opening

2025-01-25 * "勤務先" "1月分給与"
  Assets:Bank:Yucho  320000 JPY
  Income:Salary

2025-01-27 * "大家" "1月分家賃"
  Expenses:Rent       85000 JPY
  Assets:Bank:Yucho

2025-01-28 * "スーパー" "食料品 (カード払い)"
  Expenses:Food     4200 JPY
  Liabilities:Card
`,
};

async function openBalanceSheet(
  route = "/balance-sheet?to=2025-01-31",
  files: FileMap = LEDGER,
) {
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

describe("その日の貸借対照表を見る", () => {
  it("資産・負債・純資産が、計算書の符号で並ぶ", async () => {
    await openBalanceSheet();

    expect(await listedRows()).toEqual([
      // 400000 + 320000 - 85000 の預金と、使っていない現金
      "Assets 635000",
      "Bank 635000",
      "Yucho 635000",
      // 台帳では負で立つが、計算書では正で出す
      "Liabilities 4200",
      "Card 4200",
      "Equity 400000",
      "Opening 400000",
    ]);
  });

  it("収入と費用は載らない (そちらは損益計算書の役目)", async () => {
    await openBalanceSheet();

    const rows = await listedRows();
    expect(rows.some((row) => row.startsWith("Income"))).toBe(false);
    expect(rows.some((row) => row.startsWith("Expenses"))).toBe(false);
  });

  it("締めの一行は、資産から負債を引いた Net", async () => {
    await openBalanceSheet();
    await listedRows();

    const net = document.querySelector(".statement-net");
    expect(net?.querySelector(".cell-main")?.textContent).toBe("Net");
    // 635000 - 4200
    expect(net?.querySelector(".cell-number")?.textContent).toBe("630800");
  });

  it("時点を戻すと、その日までの残高になる", async () => {
    await openBalanceSheet();

    fireEvent.change(screen.getByLabelText("時点"), {
      target: { value: "2025-01-26" },
    });

    // 家賃もカード払いもまだ無い
    await screen.findAllByText("720000");
    const rows = await listedRows();
    expect(rows).toContain("Yucho 720000");
    expect(rows.some((row) => row.startsWith("Liabilities"))).toBe(false);
  });

  it("時点を入れずに開くと、台帳の全部を足した今の残高が出る", async () => {
    await openBalanceSheet("/balance-sheet");

    expect(screen.getByLabelText<HTMLInputElement>("時点").value).toBe("");
    expect(await listedRows()).toContain("Yucho 635000");
  });

  it("何も記録が無ければ、その旨が出る", async () => {
    await openBalanceSheet("/balance-sheet?to=2020-12-31");

    expect(await screen.findByText(MESSAGES.ja.statement.empty)).toBeTruthy();
  });
});

describe("集計から明細へ降りる", () => {
  it("口座の行から、その口座で絞った仕訳帳へ飛べる", async () => {
    await openBalanceSheet();

    fireEvent.click(await screen.findByRole("link", { name: "Card" }));

    expect(screen.getByLabelText<HTMLInputElement>("口座").value).toBe(
      "Liabilities:Card",
    );
    // 残高は累計なので、明細も期間で切らない
    expect(screen.getByLabelText<HTMLInputElement>("開始").value).toBe("");
    expect(screen.getByText("食料品 (カード払い)")).toBeTruthy();
  });
});
