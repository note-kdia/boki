import { fireEvent, render, screen, within } from "@testing-library/react";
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
 * 重なりは一覧に混ぜて出す。どちらの組でも人がすることは「片方を消す」で、
 * どちらを消すかは記号を見れば分かる。実績どうしなら二度書いたかもしれない
 * ので確かめて消し、片方が見込み (`#`) なら見込みの側を消す。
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

/** その見出しの節に並んでいる記入を、日付・記号・摘要で読み取る (場所は除く)。 */
function listedUnder(title: string): string[] {
  const heading = screen.getByRole("heading", { name: title });
  const section = heading.closest("section");
  if (section === null) throw new Error(`${title} の節が無い`);
  return within(section)
    .getAllByRole("listitem")
    .flatMap((item) =>
      [...item.querySelectorAll(".message")].map((line) => {
        const copy = line.cloneNode(true) as HTMLElement;
        copy.querySelector(".where")?.remove();
        return (copy.textContent ?? "").trim();
      }),
    );
}

describe("重なっている記入", () => {
  it("二度書いた実績も、見込みと実績の組も、同じ一覧に並ぶ", async () => {
    await openErrors();

    expect(await screen.findByText(m.errors.duplicatesHint)).toBeTruthy();
    const listed = listedUnder(m.errors.duplicates).join("\n");

    expect(listed).toContain("スーパー 食料品");
    expect(listed).toContain("大家 3月分家賃");
  });

  it("台帳に書いてある記号が添えてあり、どちらを消すか分かる", async () => {
    await openErrors();
    await screen.findByText(m.errors.duplicatesHint);

    const listed = listedUnder(m.errors.duplicates);
    const rent = listed.filter((line) => line.includes("3月分家賃"));

    // 片方が見込み (#)。実績になったので、消すのはこちらと決まる
    expect(rent).toEqual([
      "2026-03-01 # 大家 3月分家賃",
      "2026-03-01 * 大家 3月分家賃",
    ]);
  });

  it("重複候補の位置からその場で編集ダイアログを開ける", async () => {
    await openErrors();
    await screen.findByText(m.errors.duplicatesHint);

    fireEvent.click(screen.getAllByRole("button", { name: /2026-03-01/ })[0]);
    expect(screen.getByRole("dialog")).toBeTruthy();
  });
});

describe("エラーからエディタへ飛ぶ", () => {
  it("エラー位置を押すと、エディタの該当ファイル・該当行へ移る", async () => {
    const broken: FileMap = {
      "main.beancount": `${LEDGER["main.beancount"]}
2026-04-01 * "未登録科目"
  Expenses:Unknown   1000 JPY
  Assets:Bank:Yucho
`,
    };
    render(
      <MemoryRouter initialEntries={["/errors"]}>
        <LedgerProvider
          open={() =>
            openTestLedger({ files: broken, entryPoint: "main.beancount" })
          }
        >
          <App />
        </LedgerProvider>
      </MemoryRouter>,
    );
    await screen.findByRole("link", { name: "仕訳帳" });

    const jump = await screen.findByRole("link", {
      name: /main\.beancount:.*をエディタで開く/,
    });
    expect(jump.getAttribute("href")).toMatch(/^\/editor\?file=main\.beancount/);
    fireEvent.click(jump);

    expect(
      await screen.findByRole("heading", { level: 2, name: m.nav.editor }),
    ).toBeTruthy();
  });
});
