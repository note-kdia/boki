import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";

import { App } from "../App";
import { LedgerProvider } from "../ledger/LedgerProvider";
import type { FileMap } from "../ledger/rustledger";
import { openTestLedger } from "../test/ledgerHarness";

/**
 * 仕訳帳の画面。台帳を開いてから、絞り込み・展開・誤りの確認までを
 * 利用者の操作としてなぞる。
 */

const LEDGER: FileMap = {
  "main.beancount": `option "title" "家計簿"
option "operating_currency" "JPY"

include "accounts.beancount"

2025-01-25 * "勤務先" "1月分給与"
  Assets:Bank:Yucho   320000 JPY
  Income:Salary

2025-01-27 * "大家" "2月分家賃"
  Expenses:Rent        85000 JPY
  Assets:Bank:Yucho

2025-01-28 * "スーパー" "食料品" #groceries
  Expenses:Food         4200 JPY
  Assets:Bank:Yucho

2025-02-03 ! "コンビニ" "昼食"
  Expenses:Food          780 JPY
  Assets:Bank:Yucho
`,
  "accounts.beancount": `2025-01-01 open Assets:Bank:Yucho   JPY
2025-01-01 open Income:Salary       JPY
2025-01-01 open Expenses:Food       JPY
2025-01-01 open Expenses:Rent       JPY
`,
};

/** 台帳を開いた直後の仕訳帳を描く。`route` で絞り込み条件つきの入口も試せる。 */
async function openJournal(files: FileMap = LEDGER, route = "/journal") {
  render(
    <MemoryRouter initialEntries={[route]}>
      <LedgerProvider
        open={() => openTestLedger({ files, entryPoint: "main.beancount" })}
      >
        <App />
      </LedgerProvider>
    </MemoryRouter>,
  );
  await waitFor(() => {
    expect(screen.queryByText("読み込み中…")).toBeNull();
  });
}

/** 一覧に並んでいる行の見出しを、表示順に取り出す。 */
function listedTitles(): string[] {
  return screen
    .getAllByRole("listitem")
    .map((item) => item.querySelector(".title")?.textContent ?? "");
}

describe("仕訳帳を見る", () => {
  it("台帳を開くと、取引も口座を開いた記録も日付順に並ぶ", async () => {
    await openJournal();

    expect(listedTitles()).toEqual([
      // 同じ日付のものは台帳に書いた順のまま
      "Assets:Bank:Yucho (JPY)",
      "Income:Salary (JPY)",
      "Expenses:Food (JPY)",
      "Expenses:Rent (JPY)",
      "勤務先 — 1月分給与",
      "大家 — 2月分家賃",
      "スーパー — 食料品",
      "コンビニ — 昼食",
    ]);
    expect(screen.getByText("8 件 / 全 8 件")).toBeTruthy();
  });

  it("取引を開くと、その仕訳の posting が金額つきで見える", async () => {
    await openJournal();

    fireEvent.click(screen.getByRole("button", { name: /1月分給与/ }));

    const entry = screen.getByRole("button", { name: /1月分給与/ })
      .parentElement!;
    expect(
      within(entry)
        .getAllByRole("row")
        .map((row) => row.textContent),
    ).toEqual(["Assets:Bank:Yucho320000 JPY", "Income:Salary-320000 JPY"]);
  });

  it("台帳の題名が見出しになる", async () => {
    await openJournal();
    expect(screen.getByRole("heading", { name: "家計簿" })).toBeTruthy();
  });
});

describe("仕訳帳を絞り込む", () => {
  it("口座を入れると、その口座に触れた記録だけが残る", async () => {
    await openJournal();

    fireEvent.change(screen.getByLabelText("口座"), { target: { value: "Expenses:Food" } });

    await waitFor(() => {
      expect(listedTitles()).toEqual([
        "Expenses:Food (JPY)",
        "スーパー — 食料品",
        "コンビニ — 昼食",
      ]);
    });
  });

  it("検索語は相手先にも摘要にもタグにも当たる", async () => {
    await openJournal();

    fireEvent.change(screen.getByLabelText("検索"), { target: { value: "groceries" } });

    await waitFor(() => {
      expect(listedTitles()).toEqual(["スーパー — 食料品"]);
    });
  });

  it("絞り込みの条件は URL に残るので、その URL を開くと同じ見え方になる", async () => {
    await openJournal(LEDGER, "/journal?account=Expenses&from=2025-02-01");

    expect(listedTitles()).toEqual(["コンビニ — 昼食"]);
    // 条件は入力欄にも復元される
    expect(screen.getByLabelText<HTMLInputElement>("口座").value).toBe(
      "Expenses",
    );
    expect(screen.getByLabelText<HTMLInputElement>("開始").value).toBe(
      "2025-02-01",
    );
  });

  it("条件を消すと、また全部が並ぶ", async () => {
    await openJournal(LEDGER, "/journal?q=昼食");
    expect(listedTitles()).toEqual(["コンビニ — 昼食"]);

    fireEvent.click(screen.getByRole("button", { name: "条件を消す" }));

    await waitFor(() => {
      expect(listedTitles()).toHaveLength(8);
    });
  });

  it("どれにも当たらない条件では、その旨が出る", async () => {
    await openJournal(LEDGER, "/journal?q=旅行");

    expect(screen.getByText("条件に合う記録がありません。")).toBeTruthy();
  });
});

describe("台帳の誤りを見る", () => {
  const BROKEN: FileMap = {
    "main.beancount": `2025-01-01 open Assets:Bank:Yucho JPY
2025-01-01 open Expenses:Food JPY

2025-01-28 * "スーパー" "食料品"
  Expenses:Food         4200 JPY
  Assets:Bank:Yucho    -4000 JPY
`,
  };

  it("誤りのある台帳でも仕訳帳は描け、件数が知らされる", async () => {
    await openJournal(BROKEN);

    expect(listedTitles()).toContain("スーパー — 食料品");

    fireEvent.click(screen.getByRole("link", { name: /誤り/ }));

    expect(screen.getByText(/main\.beancount:4/)).toBeTruthy();
    expect(screen.getAllByRole("listitem")).toHaveLength(1);
  });

  it("誤りがなければ、その旨が出る", async () => {
    await openJournal();

    fireEvent.click(screen.getByRole("link", { name: "誤り" }));

    expect(screen.getByText("誤りはありません。")).toBeTruthy();
  });
});
