import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

import { App } from "../App";
import { LedgerProvider } from "../ledger/LedgerProvider";
import type { FileMap } from "../ledger/rustledger";
import { openTestLedger } from "../test/ledgerHarness";
import { MESSAGES } from "../ui/messages";

/**
 * 損益計算書。「今月いくら入って、いくら使ったか」を見にくる場面をなぞる。
 *
 * 数字はその期間の増減で、収入は計算書の作法に合わせて正で並ぶ。
 */

const LEDGER: FileMap = {
  "main.beancount": `option "title" "家計簿"
option "operating_currency" "JPY"

1999-01-01 custom "boki-option" "language" "ja"

2024-12-01 open Assets:Bank:Yucho JPY
2024-12-01 open Assets:Cash JPY
2024-12-01 open Income:Salary JPY
2024-12-01 open Expenses:Food JPY
2024-12-01 open Expenses:Food:Groceries JPY
2024-12-01 open Expenses:Rent JPY

2024-12-20 * "スーパー" "去年の買い物"
  Expenses:Food:Groceries  3000 JPY
  Assets:Cash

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

const JANUARY = "/income-statement?from=2025-01-01&to=2025-01-31";

async function openIncomeStatement(
  route = JANUARY,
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
  await screen.findByRole("link", { name: "仕訳帳" });
}

/** 並んでいる行を「口座名 メイン通貨の金額」で読み取る。 */
async function listedRows(): Promise<string[]> {
  const rows = await screen.findAllByRole("listitem");
  return rows
    .filter((row) => row.classList.contains("tree-row"))
    .map((row) => {
      const account = row.querySelector(".cell-main")?.textContent ?? "";
      const number = row.querySelector(".cell-number")?.textContent ?? "";
      return `${account} ${number}`;
    });
}

/** 科目の区切りに置かれた、桁の名前の行を上から順に。 */
function columnHeads(): { main: string; other: string }[] {
  return [...document.querySelectorAll(".statement-head")].map((head) => ({
    main: head.querySelector(".cell-number")?.textContent ?? "",
    other: head.querySelector(".cell-other")?.textContent ?? "",
  }));
}

/** 予測を含めたときの、その口座の行を「実績 / 予測」で読み取る。 */
function forecastOf(account: string): { actual: string; forecast: string } {
  const row = [...document.querySelectorAll(".tree-row")].find(
    (each) => each.querySelector(".cell-main")?.textContent === account,
  );
  if (row === undefined) throw new Error(`${account} の行が無い`);
  return {
    actual: row.querySelector(".cell-actual")?.textContent ?? "",
    forecast: row.querySelector(".cell-forecast")?.textContent ?? "",
  };
}

/** その口座の行を「メイン通貨の金額 / その他の通貨」で読み取る。 */
function amountsOf(account: string): { main: string; other: string } {
  const row = [...document.querySelectorAll(".tree-row")].find(
    (each) => each.querySelector(".cell-main")?.textContent === account,
  );
  if (row === undefined) throw new Error(`${account} の行が無い`);
  return {
    main: row.querySelector(".cell-number")?.textContent ?? "",
    other: row.querySelector(".cell-other")?.textContent ?? "",
  };
}

/** 二月に出ていく予定の家賃を、予測 (`#`) として書いてある台帳。 */
const WITH_FORECAST: FileMap = {
  "main.beancount": `${LEDGER["main.beancount"]}
2025-02-01 # "大家" "2月分家賃"
  Expenses:Rent       85000 JPY
  Assets:Bank:Yucho
`,
};

const FEBRUARY = "/income-statement?from=2025-02-01&to=2025-02-28";

/** 二月の食費に 3 万の枠を置き、そのうち 1 万を使った台帳。 */
const WITH_BUDGET: FileMap = {
  "main.beancount": `${LEDGER["main.beancount"]}
2025-02-01 # "2月の食費"
  until: 2025-02-28
  Expenses:Food     30000 JPY
  Assets:Bank:Yucho

2025-02-05 * "スーパー" "食料品"
  Expenses:Food     10000 JPY
  Assets:Cash
`,
};

describe("これから出ていくもの (予測)", () => {
  /** 今日を決めて開く。まだ来ていない見込みだけが予測に立つ。 */
  const openOn = async (today: string, route: string, files: FileMap) => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(`${today}T00:00:00`));
    await openIncomeStatement(route, files);
  };

  const includeForecast = () =>
    fireEvent.click(
      screen.getByRole("button", {
        name: MESSAGES.ja.statement.includeForecast,
      }),
    );

  it("既定では、その月の費用に入らない", async () => {
    await openOn("2025-01-15", FEBRUARY, WITH_FORECAST);

    // 二月はまだ何も起きていない
    expect(await screen.findByText(MESSAGES.ja.statement.empty)).toBeTruthy();
  });

  it("含めると、その月に出ていく予定が費用として並ぶ", async () => {
    await openOn("2025-01-15", FEBRUARY, WITH_FORECAST);
    await screen.findByText(MESSAGES.ja.statement.empty);

    includeForecast();

    // 実績はまだ無いので、予測はまるごとこれから出ていく分
    await waitFor(() =>
      expect(forecastOf("Rent")).toEqual({ actual: "", forecast: "85000" }),
    );
    // メイン通貨の桁が、実績と予測の二つに分かれる
    const head = document.querySelector(".statement-head");
    expect(head?.querySelector(".cell-actual")?.textContent).toBe("実績 JPY");
    expect(head?.querySelector(".cell-forecast")?.textContent).toBe("予測 JPY");
  });

  it("枠を使った分は、予測に二重に立たない", async () => {
    // 3 万の枠のうち 1 万を使っている。予測は 4 万ではなく 3 万
    await openOn("2025-02-10", FEBRUARY, WITH_BUDGET);

    expect(await listedRows()).toContain("Food 10000");

    includeForecast();

    // 実績 1 万に、使い残しの 2 万を足して 3 万 (4 万にはならない)
    await waitFor(() =>
      expect(forecastOf("Food")).toEqual({ actual: "10000", forecast: "30000" }),
    );
  });

  it("見込みの日の外の実績は、見込みを食わない", async () => {
    // 2/24 に 1 万の雑収入を見込んでいるところへ、2/3 に別口の 3,000 が入った
    const files: FileMap = {
      "main.beancount": `${LEDGER["main.beancount"]}
2024-12-01 open Income:Misc JPY

2025-02-03 * "フリマ" "不用品の売上"
  Assets:Cash   3000 JPY
  Income:Misc

2025-02-24 # "謝礼"
  Assets:Bank:Yucho   10000 JPY
  Income:Misc
`,
    };
    await openOn("2025-02-05", FEBRUARY, files);

    expect(await listedRows()).toContain("Misc 3000");

    includeForecast();

    // 3,000 は 1 万の見込みとは別口なので、予測は両方を足した 13,000
    await waitFor(() =>
      expect(forecastOf("Misc")).toEqual({ actual: "3000", forecast: "13000" }),
    );
  });

  it("締めの一行も、実績と予測を並べる", async () => {
    await openOn("2025-02-10", FEBRUARY, WITH_BUDGET);
    await listedRows();

    includeForecast();

    // 収入は無いので、計は費用の分だけ負になる
    const net = document.querySelector(".statement-net");
    await waitFor(() =>
      expect(net?.querySelector(".cell-forecast")?.textContent).toBe("-30000"),
    );
    expect(net?.querySelector(".cell-actual")?.textContent).toBe("-10000");
  });

  it("過ぎた見込みは予測に立たない", async () => {
    // 二月を過ぎてから見ると、出ていく予定はもう出ていったか、消えたか
    await openOn("2025-03-01", FEBRUARY, WITH_FORECAST);
    await screen.findByText(MESSAGES.ja.statement.empty);

    includeForecast();

    // 数字が変わらないことを見るので、少し待ってから確かめる
    await new Promise((done) => setTimeout(done, 0));
    expect(screen.getByText(MESSAGES.ja.statement.empty)).toBeTruthy();
  });
});

describe("その月の損益計算書を見る", () => {
  it("収入と費用が、計算書の符号で並ぶ", async () => {
    await openIncomeStatement();

    expect(await listedRows()).toEqual([
      // 台帳では貸方の負だが、計算書では正で出す
      "Income 320000",
      "Salary 320000",
      "Expenses 89980",
      // 食費そのものの 780 と、子の食料品 4200
      "Food 4980",
      "Groceries 4200",
      "Rent 85000",
    ]);
  });

  it("期間の外の記録は入らない", async () => {
    await openIncomeStatement();

    // 去年の買い物 3000 は食料品に入らない
    const rows = await listedRows();
    expect(rows).toContain("Groceries 4200");
  });

  it("締めの一行は、収入から費用を引いた当期純利益", async () => {
    await openIncomeStatement();
    await listedRows();

    const net = document.querySelector(".statement-net");
    expect(net?.querySelector(".cell-main")?.textContent).toBe("計");
    // 320000 - 89980
    expect(net?.querySelector(".cell-number")?.textContent).toBe("230020");
  });

  it("期間を変えると、その期間の数字になる", async () => {
    await openIncomeStatement();

    fireEvent.change(screen.getByLabelText("開始"), {
      target: { value: "2025-01-29" },
    });

    // 29日以降に使ったのは昼食の 780 だけで、給与も入らない
    await screen.findAllByText("780");
    const rows = await listedRows();
    expect(rows).toContain("Expenses 780");
    expect(rows.some((row) => row.startsWith("Income"))).toBe(false);
  });

  it("期間を入れずに開くと、台帳の全部が入る", async () => {
    await openIncomeStatement("/income-statement");

    expect(screen.getByLabelText<HTMLInputElement>("開始").value).toBe("");
    expect(screen.getByLabelText<HTMLInputElement>("終了").value).toBe("");
    // 去年の買い物 3000 も食料品に入る
    expect(await listedRows()).toContain("Groceries 7200");
  });

  it("その期間に何も無ければ、その旨が出る", async () => {
    await openIncomeStatement("/income-statement?from=2020-01-01&to=2020-12-31");

    expect(await screen.findByText(MESSAGES.ja.statement.empty)).toBeTruthy();
  });
});

describe("科目ごとに区切って読む", () => {
  it("収入と費用が、桁の名前の行で区切られる", async () => {
    await openIncomeStatement();
    const rows = await listedRows();

    expect(columnHeads()).toEqual([
      { main: "JPY", other: "その他" },
      { main: "JPY", other: "その他" },
    ]);
    // 科目の名前と合計は、区切りの下の根の行が持つ
    expect(rows).toContain("Income 320000");
  });

  it("メイン通貨は数字だけ並び、通貨は桁の名前が持つ", async () => {
    await openIncomeStatement();
    await listedRows();

    expect(amountsOf("Rent")).toEqual({ main: "85000", other: "" });
  });
});

describe("集計から明細へ降りる", () => {
  it("口座の行から、その口座と期間で絞った仕訳帳へ飛べる", async () => {
    await openIncomeStatement();

    fireEvent.click(await screen.findByRole("link", { name: "Rent" }));

    expect(screen.getByLabelText<HTMLInputElement>("口座").value).toBe(
      "Expenses:Rent",
    );
    expect(screen.getByLabelText<HTMLInputElement>("開始").value).toBe(
      "2025-01-01",
    );
    expect(screen.getByText("1月分家賃")).toBeTruthy();
  });
});

describe("台帳の書き方に沿う", () => {
  it("根の名前を変えた台帳では、その名前の根が並ぶ", async () => {
    const renamed: FileMap = {
      "main.beancount": `option "operating_currency" "JPY"
option "name_income" "収入"
option "name_expenses" "費用"

1999-01-01 custom "boki-option" "language" "ja"

2024-12-01 open Assets:Bank JPY
2024-12-01 open 収入:給与 JPY
2024-12-01 open 費用:食費 JPY

2025-01-25 * "勤務先" "1月分給与"
  Assets:Bank  320000 JPY
  収入:給与

2025-01-28 * "スーパー" "食料品"
  費用:食費   4200 JPY
  Assets:Bank
`,
    };

    await openIncomeStatement(JANUARY, renamed);

    expect(await listedRows()).toEqual([
      "収入 320000",
      "給与 320000",
      "費用 4200",
      "食費 4200",
    ]);
  });
});

describe("よく見る期間を、ボタンで入れる", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  /** 一月の半ばに、その月の損益を見にきたところ。台帳を開いたあとで時計を止める */
  const atMidJanuary = () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date(2025, 0, 15, 10, 0));
  };

  it("今月を押すと、開始・終了に今月の初日と末日が入る", async () => {
    await openIncomeStatement("/income-statement");
    atMidJanuary();

    fireEvent.click(
      screen.getByRole("button", { name: MESSAGES.ja.statement.thisMonth }),
    );

    expect(screen.getByLabelText<HTMLInputElement>("開始").value).toBe(
      "2025-01-01",
    );
    expect(screen.getByLabelText<HTMLInputElement>("終了").value).toBe(
      "2025-01-31",
    );
    await waitFor(async () => {
      // 十二月の買い物は入らず、一月の記録だけが並ぶ
      expect(await listedRows()).toEqual([
        "Income 320000",
        "Salary 320000",
        "Expenses 89980",
        "Food 4980",
        "Groceries 4200",
        "Rent 85000",
      ]);
    });
  });

  it("クリアを押すと、開始・終了が空になり、台帳の全部が出る", async () => {
    await openIncomeStatement();

    fireEvent.click(
      screen.getByRole("button", { name: MESSAGES.ja.statement.clear }),
    );

    expect(screen.getByLabelText<HTMLInputElement>("開始").value).toBe("");
    expect(screen.getByLabelText<HTMLInputElement>("終了").value).toBe("");
    await waitFor(async () => {
      // 十二月の買い物も一月の記録も、まとめて並ぶ
      expect(await listedRows()).toContain("Groceries 7200");
    });
  });

  it("先月を押すと、前の月の期間になる", async () => {
    await openIncomeStatement("/income-statement");
    atMidJanuary();

    fireEvent.click(
      screen.getByRole("button", { name: MESSAGES.ja.statement.lastMonth }),
    );

    expect(screen.getByLabelText<HTMLInputElement>("開始").value).toBe(
      "2024-12-01",
    );
    expect(screen.getByLabelText<HTMLInputElement>("終了").value).toBe(
      "2024-12-31",
    );
    await waitFor(async () => {
      expect(await listedRows()).toEqual([
        "Expenses 3000",
        "Food 3000",
        "Groceries 3000",
      ]);
    });
  });
});

describe("前回の期間を覚えている", () => {
  it("他の画面へ寄って戻ってきても、同じ期間の損益計算書が出る", async () => {
    await openIncomeStatement("/income-statement");

    fireEvent.change(screen.getByLabelText("開始"), {
      target: { value: "2025-01-01" },
    });
    fireEvent.change(screen.getByLabelText("終了"), {
      target: { value: "2025-01-31" },
    });
    await waitFor(async () => {
      expect(await listedRows()).toContain("Salary 320000");
    });

    // ナビの行き先には期間が付いていないが、開くと前回の期間で出る
    fireEvent.click(screen.getByRole("link", { name: "貸借対照表" }));
    fireEvent.click(screen.getByRole("link", { name: "損益計算書" }));

    await waitFor(() => {
      expect(screen.getByLabelText<HTMLInputElement>("開始").value).toBe(
        "2025-01-01",
      );
      expect(screen.getByLabelText<HTMLInputElement>("終了").value).toBe(
        "2025-01-31",
      );
    });
    // 十二月の買い物は入らないまま
    expect(await listedRows()).not.toContain("Groceries 7200");
  });

  it("期間つきの URL で開いたときは、覚えているものより URL が勝つ", async () => {
    localStorage.setItem(
      "boki.incomeStatement.period",
      "from=2025-01-01&to=2025-01-31",
    );

    await openIncomeStatement("/income-statement?from=2024-12-01&to=2024-12-31");

    expect(await listedRows()).toEqual([
      "Expenses 3000",
      "Food 3000",
      "Groceries 3000",
    ]);
  });
});
