import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

import { App } from "../App";
import { LedgerProvider } from "../ledger/LedgerProvider";
import type { FileMap } from "../ledger/rustledger";
import { openTestLedger } from "../test/ledgerHarness";
import { MESSAGES } from "../ui/messages";

/**
 * 予算の画面。「今月の食費はあとどれだけ使えるか」「旅行の予算に収まりそうか」を
 * 見にくる場面をなぞる。
 *
 * 台帳には枠を `until:` 付きの見込みとして書く。実績はその枠を食い、食い残しが
 * 予測になる。今日は 9/20 に固定する (経過割合が動くと読めないため)。
 */

const LEDGER: FileMap = {
  "main.beancount": `option "title" "家計簿"
option "operating_currency" "JPY"

1999-01-01 custom "boki-option" "language" "ja"

2026-09-01 open Assets:Bank:Yucho JPY
2026-09-01 open Equity:Budget JPY
2026-09-01 open Expenses:Food JPY
2026-09-01 open Expenses:Trip JPY
2026-09-01 open Expenses:Trip:Transport JPY
2026-09-01 open Expenses:Rent JPY

2026-09-01 # "9月の食費"
  until: 2026-09-30
  Expenses:Food     60000 JPY
  Equity:Budget

2026-09-25 # "箱根の旅行"
  until: 2026-09-27
  Expenses:Trip:Transport   20000 JPY
  Expenses:Trip             30000 JPY
  Assets:Bank:Yucho

2026-10-01 # "家賃"
  Expenses:Rent      85000 JPY
  Assets:Bank:Yucho

2026-09-05 * "スーパー" "食料品"
  Expenses:Food      36000 JPY
  Assets:Bank:Yucho
`,
};

async function openBudget(files: FileMap = LEDGER, route = "/budget") {
  // 日付だけを止める。台帳の読み込みは実際のタイマーの上で走らせる
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 8, 20, 10, 0));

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

afterEach(() => vi.useRealTimers());

/** 並んでいる枠を「勘定科目 実績 予算」(上の段、期間ぜんぶ) で読み取る。 */
async function listedFrames(): Promise<string[]> {
  // 見出しの「予算」はナビゲーションにも同じ文言があるので、一覧の頭で待つ
  await screen.findByText(
    (_, element) =>
      element?.parentElement?.classList.contains("budget-head") === true &&
      element.textContent === MESSAGES.ja.budget.columns.budget,
  );
  return [...document.querySelectorAll(".budget-row")].map((row) =>
    [
      row.querySelector(".cell-main a")?.textContent,
      ...[...row.querySelectorAll(".cell-number")].map(
        (cell) => cell.firstElementChild?.textContent,
      ),
    ].join(" "),
  );
}

describe("予算", () => {
  it("実績と、枠を使い切る前提の予算が並ぶ", async () => {
    await openBudget();

    // 食費は 60,000 のうち 36,000。旅行はまだ来ていないので実績が無い
    expect(await listedFrames()).toEqual([
      "Expenses:Food 36000 60000",
      "Expenses:Trip 0 30000",
      "Expenses:Trip:Transport 0 20000",
    ]);

    // 期間は桁を立てず、勘定科目の下に添える
    expect(document.querySelector(".budget-period")?.textContent).toBe(
      "2026-09-01 – 2026-09-30",
    );
  });

  it("日付の決まった見込みは並ばない", async () => {
    await openBudget();
    const frames = await listedFrames();

    // 10/01 の家賃は期間を持たないので、経過割合に意味がない
    expect(frames.some((frame) => frame.includes("Expenses:Rent"))).toBe(false);
  });

  it("負で立つものは枠として並ばない", async () => {
    const moved: FileMap = {
      "main.beancount": `${LEDGER["main.beancount"]}
2026-09-25 # "箱根 追加の交通費"
  until: 2026-09-27
  Expenses:Trip:Transport    5000 JPY
  Expenses:Trip             -5000 JPY
`,
    };
    await openBudget(moved);

    // 金の出どころ (銀行・プラグ勘定) も、付け替えで減った親も枠ではない
    const frames = await listedFrames();
    expect(frames.join()).not.toContain("Assets:Bank:Yucho");
    expect(frames.join()).not.toContain("Equity:Budget");
    // 旅行の親は 30,000 から 25,000 に減っただけで、枠としては残る
    expect(frames).toContain("Expenses:Trip 0 25000");
  });

  it("経過より使っていれば、超えそうだと分かる", async () => {
    await openBudget();
    await listedFrames();

    // 9/20 の時点で 2/3 が経ち、6 割を使っている食費は間に合っている
    const food = document.querySelector(".budget-row");
    expect(food?.getAttribute("data-pace")).toBe("under");
    expect(food?.querySelector(".budget-bar")?.getAttribute("aria-label")).toBe(
      MESSAGES.ja.budget.pace("60%", "67%"),
    );
  });

  it("終わった枠は、押したときだけ並ぶ", async () => {
    const past: FileMap = {
      "main.beancount": `${LEDGER["main.beancount"]}
2026-08-10 # "夏の旅行"
  until: 2026-08-12
  Expenses:Trip      40000 JPY
  Assets:Bank:Yucho

2026-08-11 * "旅館" "宿"
  Expenses:Trip      42000 JPY
  Assets:Bank:Yucho
`,
    };
    await openBudget(past);

    expect((await listedFrames()).join()).not.toContain("40000");

    fireEvent.click(screen.getByRole("button", { name: "完了した予算を含める" }));

    // 終わった枠の予算は、使った分そのもの
    expect((await listedFrames())[0]).toBe("Expenses:Trip 42000 42000");
  });

  it("今日を含む枠には、日割りの額と今日の使いぶんが出る", async () => {
    const spentToday: FileMap = {
      "main.beancount": `${LEDGER["main.beancount"]}
2026-09-20 * "コンビニ" "昼食"
  Expenses:Food       2000 JPY
  Assets:Bank:Yucho
`,
    };
    await openBudget(spentToday);
    await listedFrames();

    // 9/20 までに 38,000 を使い、残りは 22,000。今日を含めて 11 日あるので
    // 今日使えるのは 2,000。今日はもうその 2,000 を使っている
    const food = document.querySelector(".budget-row");
    // 桁は増やさず、実績・予算の下の段に今日のぶんが並ぶ
    expect(
      [...(food?.querySelectorAll(".budget-today-number") ?? [])].map(
        (cell) => cell.textContent,
      ),
    ).toEqual(["2000", "2000"]);
    expect(
      food?.querySelector(".budget-bar-today")?.getAttribute("aria-label"),
    ).toBe("今日は 2000 のうち 2000 を使用");
  });

  it("今日が期間の外にある枠には、今日のバーを出さない", async () => {
    await openBudget();
    await listedFrames();

    // 9/25 からの旅行はまだ来ていない。今日使える額は無い
    const trip = [...document.querySelectorAll(".budget-row")].find((row) =>
      row.textContent?.includes("Expenses:Trip"),
    );
    expect(trip?.querySelector(".budget-bar-today")).toBeNull();
    expect(trip?.querySelector(".budget-today-number")).toBeNull();
  });

  it("枠が一件も無ければ、書き方の見本を出す", async () => {
    const plain: FileMap = {
      "main.beancount": `option "operating_currency" "JPY"

1999-01-01 custom "boki-option" "language" "ja"

2026-09-01 open Expenses:Food JPY
`,
    };
    await openBudget(plain);

    expect(await screen.findByText(MESSAGES.ja.budget.empty)).toBeTruthy();
  });
});
