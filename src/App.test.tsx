import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { expect, it } from "vitest";

import { App } from "./App";
import { LedgerProvider } from "./ledger/LedgerProvider";
import type { FileMap } from "./ledger/rustledger";
import { openTestLedger } from "./test/ledgerHarness";
import { MESSAGES } from "./ui/messages";

/**
 * スマホのように柱を置けない画面では、行き先はメニューから開く。
 *
 * 画面の広さは CSS が決めるので、ここで確かめるのは出し入れの振る舞いだけ。
 * 開けば行き先が読み上げに出て、押した先へ移り、柱は退く。
 */

const m = MESSAGES.ja;

const LEDGER: FileMap = {
  "main.beancount": `option "title" "家計簿"
option "operating_currency" "JPY"

1999-01-01 custom "boki-option" "language" "ja"

2026-01-01 open Assets:Cash JPY
2026-01-01 open Expenses:Food JPY

2026-01-05 * "食堂" "昼食"
  Expenses:Food   800 JPY
  Assets:Cash
`,
};

async function openApp() {
  render(
    <MemoryRouter initialEntries={["/journal"]}>
      <LedgerProvider
        open={() =>
          openTestLedger({ files: LEDGER, entryPoint: "main.beancount" })
        }
      >
        <App />
      </LedgerProvider>
    </MemoryRouter>,
  );
  await screen.findByRole("link", { name: m.nav.journal });
}

/** 柱を引き出しているか。`data-open` がそのまま出し入れを表す。 */
function drawerOpen(): boolean {
  return screen.getByRole("navigation").getAttribute("data-open") === "true";
}

it("メニューを押すと行き先が出て、行き先を押すとその画面に移って閉じる", async () => {
  await openApp();
  expect(drawerOpen()).toBe(false);

  fireEvent.click(screen.getByRole("button", { name: m.nav.menu }));
  expect(drawerOpen()).toBe(true);

  fireEvent.click(screen.getByRole("link", { name: m.nav.balanceSheet }));

  // 貸借対照表が出ている (この画面にしかない、予測を含める切り替えで見る)
  expect(
    await screen.findByRole("button", { name: m.statement.includeForecast }),
  ).toBeTruthy();
  expect(drawerOpen()).toBe(false);
});

it("行き先を選ばずにやめるときは、後ろを押すか Escape で閉じる", async () => {
  await openApp();
  const toggle = screen.getByRole("button", { name: m.nav.menu });

  fireEvent.click(toggle);
  fireEvent.click(screen.getByRole("button", { name: m.nav.closeMenu }));
  expect(drawerOpen()).toBe(false);

  fireEvent.click(toggle);
  fireEvent.keyDown(document, { key: "Escape" });
  expect(drawerOpen()).toBe(false);
});

it("各ページに現在の画面名が見出しとして表示される", async () => {
  await openApp();

  expect(screen.getByRole("heading", { level: 2, name: m.nav.journal })).toBeTruthy();

  fireEvent.click(screen.getByRole("link", { name: m.nav.balanceSheet }));
  expect(
    await screen.findByRole("heading", { level: 2, name: m.nav.balanceSheet }),
  ).toBeTruthy();
});

it("右下の追加ボタン (ActionFab) で新規入力画面へ移り、入力画面上では隠れる", async () => {
  await openApp();

  const fab = document.querySelector<HTMLButtonElement>(".action-fab");
  expect(fab).not.toBeNull();
  fireEvent.click(fab!);

  expect(await screen.findByLabelText(m.entry.date)).toBeTruthy();
  expect(document.querySelector(".action-fab")).toBeNull();
});

it("左サイドバーをアイコンレールへ格納・展開でき、状態が保持される", async () => {
  localStorage.removeItem("boki.nav.collapsed");
  await openApp();

  const nav = screen.getByRole("navigation");
  expect(nav.getAttribute("data-collapsed")).toBe("false");

  const collapse = screen.getByRole("button", { name: m.nav.collapseNav });
  fireEvent.click(collapse);

  expect(nav.getAttribute("data-collapsed")).toBe("true");
  expect(localStorage.getItem("boki.nav.collapsed")).toBe("on");
  // 格納中でもアイコンリンクのアクセシブル名とツールチップは維持される
  const bsLink = screen.getByRole("link", { name: m.nav.balanceSheet });
  expect(bsLink.getAttribute("title")).toBe(m.nav.balanceSheet);

  const expand = screen.getByRole("button", { name: m.nav.expandNav });
  fireEvent.click(expand);

  expect(nav.getAttribute("data-collapsed")).toBe("false");
  expect(localStorage.getItem("boki.nav.collapsed")).toBeNull();
});

