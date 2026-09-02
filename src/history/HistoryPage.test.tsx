import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";

import { App } from "../App";
import { LedgerProvider } from "../ledger/LedgerProvider";
import type { LedgerResources } from "../ledger/ledgerResources";
import { openTestLedger } from "../test/ledgerHarness";

/**
 * 履歴。書き間違えて保存してしまった台帳を、前の時点に戻す場面をなぞる。
 *
 * 使う人は git を触らない。保存したものが並んでいて、選べば戻る。
 */

const HEADER = `option "operating_currency" "JPY"

1999-01-01 custom "ray-option" "language" "ja"

2025-01-01 open Assets:Cash JPY
2025-01-01 open Expenses:Food JPY
`;

const WITH_LUNCH = `${HEADER}
2025-01-05 * "食堂" "昼食"
  Expenses:Food   800 JPY
  Assets:Cash
`;

/** 昼食を消してしまった台帳。 */
const WITHOUT_LUNCH = HEADER;

async function openHistory(): Promise<LedgerResources> {
  const resources = await openTestLedger({
    files: { "main.beancount": WITH_LUNCH },
    entryPoint: "main.beancount",
  });
  // 誤って消したものを保存してしまう
  await resources.files.write("main.beancount", WITHOUT_LUNCH);

  render(
    <MemoryRouter initialEntries={["/history"]}>
      <LedgerProvider open={() => Promise.resolve(resources)}>
        <App />
      </LedgerProvider>
    </MemoryRouter>,
  );
  await screen.findByRole("link", { name: "仕訳帳" });
  return resources;
}

describe("保存した時点に戻る", () => {
  it("誤って消してしまった記録を、前の時点に戻して取り返せる", async () => {
    await openHistory();
    vi.stubGlobal("confirm", () => true);

    // 保存のたびに一こま積まれ、新しいものが上に来る。先頭はいまの状態なので
    // 戻すボタンが無く、その次が「消してしまう前」にあたる
    const items = await screen.findAllByRole("listitem");
    expect(items[0].textContent).toContain("modify main.beancount");
    expect(items[0].querySelector("button")).toBeNull();

    const before = items.length;
    fireEvent.click(within(items[1]).getByRole("button"));

    // 戻したこと自体も履歴に積まれる
    await waitFor(async () =>
      expect(await screen.findAllByRole("listitem")).toHaveLength(before + 1),
    );

    // 仕訳帳に昼食が戻っている
    fireEvent.click(screen.getByRole("link", { name: "仕訳帳" }));
    expect(await screen.findByText("昼食")).toBeTruthy();
  });

  it("戻す前に確かめ、断れば台帳は変わらない", async () => {
    await openHistory();
    vi.stubGlobal("confirm", () => false);

    const items = await screen.findAllByRole("listitem");
    fireEvent.click(within(items[1]).getByRole("button"));

    fireEvent.click(screen.getByRole("link", { name: "仕訳帳" }));
    await screen.findByRole("link", { name: "履歴" });
    expect(screen.queryByText("昼食")).toBeNull();
  });
});
