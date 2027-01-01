import {
  cleanup,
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
import { openLedgerRegistry } from "../storage/ledgers";
import { openTestLedger } from "../test/ledgerHarness";
import { MESSAGES } from "../ui/messages";

/**
 * 設定の一覧。書いた設定が効いているのか、無視されているのかを、
 * 台帳を書き換えずに確かめられることを仕様とする。
 */

const BASE = `option "title" "家計簿"
option "operating_currency" "JPY"

2025-01-01 open Assets:Bank JPY
`;

async function openOptions(main: string) {
  const files: FileMap = { "main.beancount": main };
  render(
    <MemoryRouter initialEntries={["/options"]}>
      <LedgerProvider
        open={() => openTestLedger({ files, entryPoint: "main.beancount" })}
      >
        <App />
      </LedgerProvider>
    </MemoryRouter>,
  );
  await waitFor(() => {
    expect(screen.queryByText("Loading…")).toBeNull();
  });
}

/** 設定一覧の、そのキーの行。 */
const row = (key: string) =>
  screen.getByText(key).closest("tr")!;

describe("設定の一覧を見る", () => {
  it("台帳に書いた設定は、その値と「台帳」という出どころで並ぶ", async () => {
    await openOptions(
      `${BASE}\n2026-09-01 custom "boki-option" "commodity_format" "1,000"\n`,
    );

    const commodityFormat = row("commodity_format");
    expect(within(commodityFormat).getByText("1,000")).toBeTruthy();
    expect(within(commodityFormat).getByText("File")).toBeTruthy();
  });

  it("書いていない設定は、既定の値と分かる形で並ぶ", async () => {
    await openOptions(BASE);

    const commodityFormat = row("commodity_format");
    expect(within(commodityFormat).getByText("1000")).toBeTruthy();
    expect(within(commodityFormat).getByText("Default")).toBeTruthy();
  });

  it("読めない値は無視されたことと、その直し方が分かる", async () => {
    await openOptions(
      `${BASE}\n2026-09-01 custom "boki-option" "commodity_format" "カンマ"\n`,
    );

    const commodityFormat = row("commodity_format");
    expect(within(commodityFormat).getByText("Ignored")).toBeTruthy();
    expect(
      within(commodityFormat).getByText(MESSAGES.en.options.formatSample),
    ).toBeTruthy();
  });

  it("boki が知らない設定も、無視したものとして見える", async () => {
    await openOptions(
      `${BASE}\n2026-09-01 custom "boki-option" "sidebar_width" "20rem"\n`,
    );

    const unknown = row("sidebar_width");
    expect(within(unknown).getByText("20rem")).toBeTruthy();
    expect(
      within(unknown).getByText(MESSAGES.en.options.unknownKey),
    ).toBeTruthy();
  });

  it("台帳自身の設定も、同じ画面で確かめられる", async () => {
    await openOptions(BASE);

    expect(within(row("title")).getByText("家計簿")).toBeTruthy();
    expect(within(row("operating_currency")).getByText("JPY")).toBeTruthy();
    expect(within(row("Entry point")).getByText("main.beancount")).toBeTruthy();
  });
});

describe("表示の言語", () => {
  it("既定では英語で、台帳に language を書くと日本語になる", async () => {
    await openOptions(BASE);
    expect(screen.getByRole("link", { name: "Journal" })).toBeTruthy();
    expect(within(row("language")).getByText("en")).toBeTruthy();

    cleanup();
    await openOptions(
      `${BASE}\n2026-09-01 custom "boki-option" "language" "ja"\n`,
    );

    expect(screen.getByRole("link", { name: "仕訳帳" })).toBeTruthy();
    expect(within(row("language")).getByText("ファイル")).toBeTruthy();
  });
});

describe("台帳の始末", () => {
  it("使わなくなった台帳は消せる。開いている台帳は消せない", async () => {
    const registry = await openLedgerRegistry();
    const old = await registry.add("古い台帳");
    registry.close();

    await openOptions(BASE);

    const ledgers = screen.getByText("Ledgers").closest("section")!;
    // 開いている台帳には消すボタンが無い
    const open = within(ledgers).getByText("家計簿").closest("li")!;
    expect(within(open).queryByRole("button")).toBeNull();
    expect(within(open).getByText("Open")).toBeTruthy();

    const target = within(ledgers).getByText(old.name).closest("li")!;
    fireEvent.click(within(target).getByRole("button", { name: "Remove" }));
    const confirm = screen.getByRole("dialog");
    fireEvent.click(within(confirm).getByRole("button", { name: "Remove" }));

    await waitFor(() => {
      expect(within(ledgers).queryByText(old.name)).toBeNull();
    });
  });
});
