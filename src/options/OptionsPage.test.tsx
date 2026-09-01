import { render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";

import { App } from "../App";
import { LedgerProvider } from "../ledger/LedgerProvider";
import type { FileMap } from "../ledger/rustledger";
import { openTestLedger } from "../test/ledgerHarness";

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
    expect(screen.queryByText("読み込み中…")).toBeNull();
  });
}

/** 設定一覧の、そのキーの行。 */
const row = (key: string) =>
  screen.getByText(key).closest("tr")!;

describe("設定の一覧を見る", () => {
  it("台帳に書いた設定は、その値と「台帳」という出どころで並ぶ", async () => {
    await openOptions(
      `${BASE}\n2026-09-01 custom "ray-option" "commodity_format" "1,000"\n`,
    );

    const commodityFormat = row("commodity_format");
    expect(within(commodityFormat).getByText("1,000")).toBeTruthy();
    expect(within(commodityFormat).getByText("Ledger")).toBeTruthy();
  });

  it("書いていない設定は、既定の値と分かる形で並ぶ", async () => {
    await openOptions(BASE);

    const commodityFormat = row("commodity_format");
    expect(within(commodityFormat).getByText("1000")).toBeTruthy();
    expect(within(commodityFormat).getByText("既定")).toBeTruthy();
  });

  it("読めない値は無視されたことと、その直し方が分かる", async () => {
    await openOptions(
      `${BASE}\n2026-09-01 custom "ray-option" "commodity_format" "カンマ"\n`,
    );

    const commodityFormat = row("commodity_format");
    expect(within(commodityFormat).getByText("無視")).toBeTruthy();
    expect(
      within(commodityFormat).getByText(/千の位を含む見本/),
    ).toBeTruthy();
  });

  it("ray が知らない設定も、無視したものとして見える", async () => {
    await openOptions(
      `${BASE}\n2026-09-01 custom "ray-option" "language" "ja"\n`,
    );

    const language = row("language");
    expect(within(language).getByText("ja")).toBeTruthy();
    expect(within(language).getByText(/ray が知らない設定/)).toBeTruthy();
  });

  it("台帳自身の設定も、同じ画面で確かめられる", async () => {
    await openOptions(BASE);

    expect(within(row("title")).getByText("家計簿")).toBeTruthy();
    expect(within(row("operating_currency")).getByText("JPY")).toBeTruthy();
    expect(within(row("入口ファイル")).getByText("main.beancount")).toBeTruthy();
  });
});
