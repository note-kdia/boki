import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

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

/**
 * 今日をその日にする。止めるのは日付だけで、タイマーは本物のまま動かす
 * (タイマーまで止めると台帳の読み込みが進まない)。
 */
function today(date: Date) {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(date);
}

afterEach(() => {
  vi.useRealTimers();
});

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

/** これから出ていく家賃を、予測 (`#`) として書いてある台帳。 */
const WITH_FORECAST: FileMap = {
  "main.beancount": `${LEDGER["main.beancount"]}
2025-02-01 # "大家" "2月分家賃"
  Expenses:Rent       85000 JPY
  Assets:Bank:Yucho
`,
};

describe("これから出ていくもの (予測)", () => {
  it("既定では数字に入らない", async () => {
    await openBalanceSheet("/balance-sheet", WITH_FORECAST);

    // 実績だけの残高。2 月の家賃はまだ出ていっていない
    expect(await listedRows()).toContain("Yucho 635000");
  });

  it("含めると、先の予定まで見た数字になる", async () => {
    await openBalanceSheet("/balance-sheet", WITH_FORECAST);
    await listedRows();

    fireEvent.click(
      screen.getByRole("button", { name: MESSAGES.ja.statement.includeForecast }),
    );

    await waitFor(() => expect(amountsOf("Yucho").main).toBe("550000"));
  });
});

describe("その日の貸借対照表を見る", () => {
  it("資産・負債・純資産が、計算書の符号で並ぶ", async () => {
    await openBalanceSheet();

    expect(await listedRows()).toEqual([
      // 400000 + 320000 - 85000 の預金と、使っていない現金
      "Assets 635000",
      "Bank 635000",
      "Yucho 635000",
      // 台帳では負の額だが、計算書では正で出す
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

  it("締めの一行は、資産から負債を引いた計", async () => {
    await openBalanceSheet();
    await listedRows();

    const net = document.querySelector(".statement-net");
    expect(net?.querySelector(".cell-main")?.textContent).toBe("計");
    // 635000 - 4200
    expect(net?.querySelector(".cell-number")?.textContent).toBe("630800");
  });

  it("時点を戻すと、その日までの残高になる", async () => {
    await openBalanceSheet();

    fireEvent.change(screen.getByLabelText("基準日"), {
      target: { value: "2025-01-26" },
    });

    // 家賃もカード払いもまだ無い
    await screen.findAllByText("720000");
    const rows = await listedRows();
    expect(rows).toContain("Yucho 720000");
    expect(rows.some((row) => row.startsWith("Liabilities"))).toBe(false);
  });

  it("時点を入れずに開くと、今日の時点の残高が出る", async () => {
    today(new Date(2025, 0, 26, 9, 0));
    await openBalanceSheet("/balance-sheet");

    expect(screen.getByLabelText<HTMLInputElement>("基準日").value).toBe("2025-01-26");
    // 家賃もカード払いもまだ無い
    expect(await listedRows()).toContain("Yucho 720000");
  });

  it("何も記録が無ければ、その旨が出る", async () => {
    await openBalanceSheet("/balance-sheet?to=2020-12-31");

    expect(await screen.findByText(MESSAGES.ja.statement.empty)).toBeTruthy();
  });
});

describe("科目ごとに区切って読む", () => {
  it("資産・負債・純資産のそれぞれが、桁の名前の行で区切られる", async () => {
    await openBalanceSheet();
    const rows = await listedRows();

    // 三つの科目それぞれの先頭に一つずつ
    expect(columnHeads()).toEqual([
      { main: "JPY", other: "その他" },
      { main: "JPY", other: "その他" },
      { main: "JPY", other: "その他" },
    ]);
    // 科目の名前と合計は、区切りの下の根の行が持つ
    expect(rows).toContain("Liabilities 4200");
  });

  it("メイン通貨は数字だけ並び、通貨は桁の名前が持つ", async () => {
    await openBalanceSheet();
    await listedRows();

    expect(amountsOf("Yucho")).toEqual({ main: "635000", other: "" });
  });

  it("メイン通貨以外は、通貨単位を添えて右端の桁に出る", async () => {
    const withDollars: FileMap = {
      "main.beancount": `option "title" "家計簿"
option "operating_currency" "JPY"

1999-01-01 custom "boki-option" "language" "ja"

2024-12-01 open Assets:Bank:Yucho JPY
2024-12-01 open Assets:Bank:Citi USD
2024-12-01 open Equity:Opening JPY

2024-12-01 * "開始残高"
  Assets:Bank:Yucho  400000 JPY
  Equity:Opening

2025-01-20 * "両替" "ドル建ての口座へ"
  Assets:Bank:Citi       120 USD @ 150 JPY
  Assets:Bank:Yucho   -18000 JPY
`,
    };

    await openBalanceSheet("/balance-sheet?to=2025-01-31", withDollars);
    await listedRows();

    // ドルしか無い口座は、メイン通貨の桁が空いたままになる
    expect(amountsOf("Citi")).toEqual({ main: "", other: "120 USD" });
    // 通貨をまたいで足さないので、まとめた行では二つの通貨が並ぶ
    expect(amountsOf("Bank")).toEqual({ main: "382000", other: "120 USD" });
  });
});

describe("集計から明細へ降りる", () => {
  it("口座の行から、その口座で絞った仕訳帳へ飛べる", async () => {
    await openBalanceSheet();

    fireEvent.click(await screen.findByRole("link", { name: "Card" }));

    expect(screen.getByLabelText<HTMLInputElement>("勘定科目").value).toBe(
      "Liabilities:Card",
    );
    // 残高は累計なので、明細も期間で切らない
    expect(screen.getByLabelText<HTMLInputElement>("開始").value).toBe("");
    expect(screen.getByText("食料品 (カード払い)")).toBeTruthy();
  });
});

describe("時点をボタンで入れる", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("今日を押すと、時点が今日になる", async () => {
    await openBalanceSheet("/balance-sheet");
    // 台帳を開いたあとで時計を止める (開く前に止めると読み込みが進まない)
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date(2025, 1, 3, 9, 0));

    fireEvent.click(
      screen.getByRole("button", { name: MESSAGES.ja.statement.today }),
    );

    expect(screen.getByLabelText<HTMLInputElement>("基準日").value).toBe(
      "2025-02-03",
    );
    await waitFor(async () => {
      // 二月に入ってからの記録は無いので、一月末までの残高がそのまま出る
      expect(await listedRows()).toContain("Yucho 635000");
    });
  });
});

describe("前回の時点を覚えている", () => {
  it("他の画面へ寄って戻ってきても、同じ時点の貸借対照表が出る", async () => {
    await openBalanceSheet("/balance-sheet");

    fireEvent.change(screen.getByLabelText("基準日"), {
      target: { value: "2024-12-31" },
    });
    await waitFor(async () => {
      // 十二月末は、開始残高だけの時点
      expect(await listedRows()).toContain("Yucho 400000");
    });

    // ナビの行き先には時点が付いていないが、開くと前回の時点で出る
    fireEvent.click(screen.getByRole("link", { name: "損益計算書" }));
    fireEvent.click(screen.getByRole("link", { name: "貸借対照表" }));

    await waitFor(() => {
      expect(screen.getByLabelText<HTMLInputElement>("基準日").value).toBe(
        "2024-12-31",
      );
    });
    expect(await listedRows()).toContain("Yucho 400000");
  });

  it("今日を選んで閉じ、翌日に開くと、その日の時点で出る", async () => {
    today(new Date(2025, 0, 26, 21, 0));
    await openBalanceSheet("/balance-sheet");

    // 決めた日付から、今日に戻して閉じる
    fireEvent.change(screen.getByLabelText("基準日"), {
      target: { value: "2024-12-31" },
    });
    fireEvent.click(screen.getByRole("button", { name: MESSAGES.ja.statement.today }));
    expect(screen.getByLabelText<HTMLInputElement>("基準日").value).toBe("2025-01-26");
    cleanup();

    // 翌日に開き直す。前の日の日付ではなく、その日が時点になる
    today(new Date(2025, 0, 27, 9, 0));
    await openBalanceSheet("/balance-sheet");

    expect(screen.getByLabelText<HTMLInputElement>("基準日").value).toBe("2025-01-27");
    // 27 日の家賃が引かれている
    expect(await listedRows()).toContain("Yucho 635000");
  });

  it("時点つきの URL で開いたときは、覚えているものより URL が勝つ", async () => {
    localStorage.setItem("boki.balanceSheet.asOf", "to=2024-12-31");

    await openBalanceSheet("/balance-sheet?to=2025-01-31");

    expect(await listedRows()).toContain("Yucho 635000");
  });
});
