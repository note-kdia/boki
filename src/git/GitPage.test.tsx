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
import type { FileStoreOptions } from "../storage/fileStore";
import { openRepository } from "../storage/repository";
import { openTestLedger } from "../test/ledgerHarness";

/**
 * git の画面。書き間違えて保存してしまった台帳を、前のコミットに restore する
 * 場面をなぞる。
 *
 * ログにはコミットが並び、選べばその状態に戻る。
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

async function openGitPage(
  openHistory?: FileStoreOptions["openHistory"],
): Promise<LedgerResources> {
  const resources = await openTestLedger({
    files: { "main.beancount": WITH_LUNCH },
    entryPoint: "main.beancount",
    openHistory,
  });
  // 誤って消したものを保存してしまう
  await resources.files.write("main.beancount", WITHOUT_LUNCH);

  render(
    <MemoryRouter initialEntries={["/git"]}>
      <LedgerProvider open={() => Promise.resolve(resources)}>
        <App />
      </LedgerProvider>
    </MemoryRouter>,
  );
  await screen.findByRole("link", { name: "仕訳帳" });
  return resources;
}

describe("前のコミットに restore する", () => {
  it("誤って消してしまった記録を、前のコミットに戻して取り返せる", async () => {
    await openGitPage();
    vi.stubGlobal("confirm", () => true);

    // 保存のたびにコミットが積まれ、新しいものが上に来る。先頭は HEAD なので
    // Restore のボタンが無く、その次が「消してしまう前」にあたる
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

  it("restore する前に確かめ、断れば台帳は変わらない", async () => {
    await openGitPage();
    vi.stubGlobal("confirm", () => false);

    const items = await screen.findAllByRole("listitem");
    fireEvent.click(within(items[1]).getByRole("button"));

    fireEvent.click(screen.getByRole("link", { name: "仕訳帳" }));
    await screen.findByRole("link", { name: "Git" });
    expect(screen.queryByText("昼食")).toBeNull();
  });
});

describe("リモートリポジトリに push する", () => {
  const REMOTE = "https://ledger.example/ray.git";

  /** 入力欄に URL を書いて登録する。 */
  const register = (url: string) => {
    fireEvent.change(screen.getByLabelText("リモートリポジトリ"), {
      target: { value: url },
    });
    fireEvent.click(screen.getByRole("button", { name: "登録" }));
  };

  const pushButton = () =>
    screen.getByRole("button", { name: "Push" }) as HTMLButtonElement;

  it("リモートリポジトリを登録してはじめて push できる", async () => {
    await openGitPage((fs) => ({
      ...openRepository(fs),
      push: () => Promise.resolve({ status: "pushed", oid: "0123456" }),
    }));

    // まだリモートが無いので、Push は押せない
    await screen.findByText(
      "リモートリポジトリを登録すると、他のデバイスと同期できます。",
    );
    expect(pushButton().disabled).toBe(true);

    register(REMOTE);
    await waitFor(() => expect(pushButton().disabled).toBe(false));

    fireEvent.click(pushButton());
    expect(
      await screen.findByText("リモートリポジトリに push しました。"),
    ).toBeTruthy();
  });

  it("Pull で競合したら、直す場所が分かる形で知らせる", async () => {
    await openGitPage((fs) => ({
      ...openRepository(fs),
      pull: () =>
        Promise.resolve({ status: "conflicted", paths: ["main.beancount"] }),
    }));

    register(REMOTE);
    const pull = () =>
      screen.getByRole("button", { name: "Pull" }) as HTMLButtonElement;
    await waitFor(() => expect(pull().disabled).toBe(false));
    fireEvent.click(pull());

    expect(
      await screen.findByText(
        "main.beancount が競合しました。エディタでマーカーを直して保存してください。",
      ),
    ).toBeTruthy();
  });

  it("リモートに届かないときは、そう知らせるだけで台帳はそのまま", async () => {
    // ネットワークが切れているとき、fetch は TypeError を投げる
    const offline = () =>
      Promise.resolve({
        request: () => Promise.reject(new TypeError("Failed to fetch")),
      });
    await openGitPage((fs) => openRepository(fs, "/", { openHttp: offline }));

    register(REMOTE);
    await waitFor(() => expect(pushButton().disabled).toBe(false));
    fireEvent.click(pushButton());

    expect(
      await screen.findByText(/リモートリポジトリに接続できませんでした。/),
    ).toBeTruthy();
    // 送れなくても、手元に保存したものはそのまま残っている
    const items = await screen.findAllByRole("listitem");
    expect(items[0].textContent).toContain("modify main.beancount");
  });
});
