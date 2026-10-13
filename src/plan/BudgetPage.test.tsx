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
 * 台帳には予算枠を `until:` 付きの見込みとして書く。実績をその予算枠から
 * 差し引き、使い残しを実績に足したものが予測になる。今日は 9/20 に固定する
 * (経過割合が動くと読めないため)。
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

/**
 * 並んでいる予算枠を「勘定科目 | 月 | 週 | 日」で読み取る。各桁は上段の
 * 「消化額 / 予算額」で、予算枠の範囲に重ならない桁は「–」。
 */
async function listedFrames(): Promise<string[]> {
  // 見出しの「月」「日」は他にも出るので、一覧の頭で待つ
  await screen.findByText(
    (_, element) =>
      element?.parentElement?.classList.contains("budget-head") === true &&
      element.textContent === MESSAGES.ja.budget.columns.month,
  );
  return [...document.querySelectorAll(".budget-row")].map((row) =>
    [
      row.querySelector(".cell-main a")?.textContent,
      ...[...row.querySelectorAll(".budget-unit")].map(
        (cell) => cell.querySelector(".budget-amounts")?.textContent ?? "–",
      ),
    ].join(" | "),
  );
}

/** その予算枠の、月・週・日の桁。 */
function unitsOf(account: string): Element[] {
  const row = [...document.querySelectorAll(".budget-row")].find(
    (each) => each.querySelector(".cell-main a")?.textContent === account,
  );
  if (row === undefined) throw new Error(`${account} の行が無い`);
  return [...row.querySelectorAll(".budget-unit")];
}

describe("予算", () => {
  it("一つの予算枠が一行に、月・週・日の消化額と予算額で並ぶ", async () => {
    await openBudget();

    // 今日は 9/20 (日曜)。食費は 9/19 までに 36,000 使い、残り 24,000
    //   月: 月の頭の時点では使っていないので、予算枠そのもの
    //   週: 週の頭 (9/14) の時点の残り 24,000 を 17 日で割り、7 日分
    //   日: 24,000 を今日から月末までの 11 日で割る
    // 9/25 からの旅行は、今日にも今週にも重ならない
    expect(await listedFrames()).toEqual([
      "Expenses:Food | 36000 / 60000 | 0 / 9882 | 0 / 2181",
      "Expenses:Trip | 0 / 30000 | – | –",
      "Expenses:Trip:Transport | 0 / 20000 | – | –",
    ]);

    // 期間は専用の桁を設けず、勘定科目の下に添える
    expect(document.querySelector(".budget-period")?.textContent).toBe(
      "2026-09-01 – 2026-09-30",
    );
  });

  it("日付の決まった見込みは並ばない", async () => {
    await openBudget();
    const frames = await listedFrames();

    // 10/01 の家賃は期間を持たないので、配り直す日数がない
    expect(frames.some((frame) => frame.includes("Expenses:Rent"))).toBe(false);
  });

  it("負の額のものは予算枠として並ばない", async () => {
    const moved: FileMap = {
      "main.beancount": `${LEDGER["main.beancount"]}
2026-09-25 # "箱根 追加の交通費"
  until: 2026-09-27
  Expenses:Trip:Transport    5000 JPY
  Expenses:Trip             -5000 JPY
`,
    };
    await openBudget(moved);

    // 金の出どころ (銀行・プラグ勘定) も、付け替えで減った親も予算枠ではない
    const frames = await listedFrames();
    expect(frames.join()).not.toContain("Assets:Bank:Yucho");
    expect(frames.join()).not.toContain("Equity:Budget");
    // 旅行の親は 30,000 から 25,000 に減っただけで、予算枠としては残る
    expect(frames).toContain("Expenses:Trip | 0 / 25000 | – | –");
  });

  it("週と月は、経過より使っていれば超えそうだと分かる", async () => {
    const spentMore: FileMap = {
      "main.beancount": `${LEDGER["main.beancount"]}
2026-09-15 * "スーパー" "食料品"
  Expenses:Food       9000 JPY
  Assets:Bank:Yucho
`,
    };
    await openBudget(spentMore);
    await listedFrames();

    const [month, week, day] = unitsOf("Expenses:Food");
    // 月は 2/3 が経ったところで 3/4 を使っている。超えてはいないが、超えそう
    expect(month.getAttribute("data-pace")).toBe("over_pace");
    expect(month.querySelector(".budget-bar")?.getAttribute("aria-label")).toBe(
      MESSAGES.ja.budget.unitPaceElapsed("45000", "60000", "67%"),
    );
    // 週は今日で終わる。9,882 のうち 9,000 なら収まっている
    expect(week.getAttribute("data-pace")).toBe("under");
    // 日は経過を比べないので、縦の線が無い
    expect(day.querySelector(".budget-elapsed")).toBeNull();
    expect(month.querySelector(".budget-elapsed")).not.toBeNull();
  });

  it("今日使っても今日の予算額は縮まず、超えたら超えたと分かる", async () => {
    const spentToday: FileMap = {
      "main.beancount": `${LEDGER["main.beancount"]}
2026-09-20 * "レストラン" "夕食"
  Expenses:Food       3000 JPY
  Assets:Bank:Yucho
`,
    };
    await openBudget(spentToday);

    // 今日の予算額は、昨日までの残りで決まる。今日の 3,000 で縮まない
    expect((await listedFrames())[0]).toBe(
      "Expenses:Food | 39000 / 60000 | 3000 / 9882 | 3000 / 2181",
    );
    const day = unitsOf("Expenses:Food")[2];
    expect(day.getAttribute("data-pace")).toBe("over");
    expect(day.querySelector(".budget-over")).not.toBeNull();
    expect(day.querySelector(".budget-bar")?.getAttribute("aria-label")).toBe(
      MESSAGES.ja.budget.unitPace("3000", "2181"),
    );
  });

  it("終わった予算枠は、押したときだけ並ぶ", async () => {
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

    const before = await listedFrames();
    expect(before).toHaveLength(3);

    fireEvent.click(screen.getByRole("button", { name: "完了した予算を含める" }));

    // 終わった予算枠は今日にも今週にも今月にも重ならないので、桁は空く
    const after = await listedFrames();
    expect(after[0]).toBe("Expenses:Trip | – | – | –");
    expect(after).toHaveLength(4);
  });

  it("予算枠が一件も無ければ、書き方の見本を出す", async () => {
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
