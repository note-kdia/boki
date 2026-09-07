import { render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";

import { App } from "../App";
import { LedgerProvider } from "../ledger/LedgerProvider";
import type { FileMap } from "../ledger/rustledger";
import { openTestLedger } from "../test/ledgerHarness";
import { MESSAGES } from "../ui/messages";

/**
 * 誤り一覧。台帳の誤りのほかに、重なっている記入の候補もここに出る。
 *
 * 重なりは二種類あり、人がすることが違う。実績どうしなら二度書いたかもしれない
 * ので、どちらかを消す。片方が見込み (`#`) なら、見込みが実績になったという
 * ことなので、消すのは見込みの側と決まっている。
 */

const m = MESSAGES.ja;

const LEDGER: FileMap = {
  "main.beancount": `option "title" "家計簿"
option "operating_currency" "JPY"

1999-01-01 custom "boki-option" "language" "ja"

2026-01-01 open Assets:Bank:Yucho JPY
2026-01-01 open Expenses:Food JPY
2026-01-01 open Expenses:Rent JPY

2026-02-01 * "スーパー" "食料品"
  Expenses:Food         4200 JPY
  Assets:Bank:Yucho

2026-02-01 * "スーパー" "食料品"
  Expenses:Food         4200 JPY
  Assets:Bank:Yucho

2026-03-01 # "大家" "3月分家賃"
  Expenses:Rent        85000 JPY
  Assets:Bank:Yucho

2026-03-01 * "大家" "3月分家賃"
  Expenses:Rent        85000 JPY
  Assets:Bank:Yucho
`,
};

async function openErrors() {
  render(
    <MemoryRouter initialEntries={["/errors"]}>
      <LedgerProvider open={() => openTestLedger({ files: LEDGER, entryPoint: "main.beancount" })}>
        <App />
      </LedgerProvider>
    </MemoryRouter>,
  );
  await screen.findByRole("link", { name: "仕訳帳" });
}

/** その見出しの節に並んでいる記入を、日付と摘要で読み取る。 */
function listedUnder(title: string): string[] {
  const heading = screen.getByRole("heading", { name: title });
  const section = heading.closest("section");
  if (section === null) throw new Error(`${title} の節が無い`);
  return within(section)
    .getAllByRole("listitem")
    .flatMap((item) =>
      [...item.querySelectorAll(".message")].map((line) => line.textContent ?? ""),
    );
}

describe("重なっている記入", () => {
  it("二度書いた実績は、二度書いていないか確かめるものとして並ぶ", async () => {
    await openErrors();

    expect(await screen.findByText(m.errors.duplicatesHint)).toBeTruthy();
    expect(listedUnder(m.errors.duplicates).join("\n")).toContain("スーパー 食料品");
  });

  it("見込みと実績の組は、別の節に分かれる", async () => {
    await openErrors();

    await screen.findByText(m.errors.duplicatesHint);
    const happened = listedUnder(m.errors.forecastDuplicates);

    // 消すのは見込みの側と決まっているので、二度書いたものとは混ぜない
    expect(happened.join("\n")).toContain("大家 3月分家賃");
    expect(happened.join("\n")).not.toContain("スーパー");
    expect(screen.getByText(m.errors.forecastDuplicatesHint)).toBeTruthy();
  });
});
