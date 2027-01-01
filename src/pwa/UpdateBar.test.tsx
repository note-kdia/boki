import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

import { EditorView } from "@codemirror/view";

import { App } from "../App";
import { LedgerProvider } from "../ledger/LedgerProvider";
import type { FileMap } from "../ledger/rustledger";
import { openRepository } from "../storage/repository";
import { openTestLedger, type TestLedgerOptions } from "../test/ledgerHarness";
import { narrowScreen, wideScreen } from "../test/viewport";
import { MESSAGES } from "../ui/messages";
import { announceUpdate } from "./appUpdate";

/**
 * 記帳している最中に、アプリの新しい版が届く。
 *
 * 更新はリロードを伴うので、打ちかけの記入があるあいだは始められない。一方で、
 * フォームを開いただけの人まで止めてはいけない。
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

async function openApp(path: string, options: TestLedgerOptions = {}) {
  render(
    <MemoryRouter initialEntries={[path]}>
      <LedgerProvider
        open={() =>
          openTestLedger({ files: LEDGER, entryPoint: "main.beancount", ...options })
        }
      >
        <App />
      </LedgerProvider>
    </MemoryRouter>,
  );
  await screen.findByRole("link", { name: m.nav.journal });
}

/** 新しい版が届く。返すのは、更新が始まったかを見るための関数。 */
function newVersionArrives() {
  const apply = vi.fn();
  act(() => announceUpdate(apply));
  return apply;
}

const updateButton = () =>
  screen.queryByRole<HTMLButtonElement>("button", { name: m.update.apply });

/** タブを閉じようとしたときに、ブラウザが引き止めるか。 */
function closingIsStopped(): boolean {
  const event = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
}

const type = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });

/** 仕訳帳の中に、記入フォームを開く。 */
async function openInlineForm() {
  fireEvent.click(screen.getByRole("button", { name: `+ ${m.journal.add}` }));
  await screen.findByLabelText(m.entry.payee);
}

/** 仕訳帳の記入フォームは開いたままを覚えるので、次のテストの前に閉じる。 */
function closeInlineForm() {
  const toggle = screen.queryByRole("button", { name: `+ ${m.journal.add}` });
  if (toggle?.getAttribute("aria-pressed") === "true") fireEvent.click(toggle);
}

afterEach(() => {
  closeInlineForm();
  act(() => announceUpdate(undefined));
  wideScreen();
  vi.restoreAllMocks();
});

describe("新しい版の知らせ", () => {
  it("画面の見出しの上に出て、押すまで更新は始まらない", async () => {
    await openApp("/journal");
    const apply = newVersionArrives();

    const notice = screen.getByText(m.update.available);
    const heading = screen.getByRole("heading", { level: 2, name: m.nav.journal });
    expect(notice.closest("main")).not.toBeNull();
    expect(
      notice.compareDocumentPosition(heading) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(apply).not.toHaveBeenCalled();

    fireEvent.click(updateButton()!);
    expect(apply).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: m.update.applying })).toBeTruthy();
  });

  it("閉じれば引っ込み、さらに新しい版が届けばまた出る", async () => {
    await openApp("/journal");
    newVersionArrives();

    fireEvent.click(screen.getByRole("button", { name: m.update.dismiss }));
    expect(updateButton()).toBeNull();

    newVersionArrives();
    expect(updateButton()).not.toBeNull();
  });

  it("スマホの簡易入力ではテンキーを動かさず、仕訳帳に戻ってから出る", async () => {
    narrowScreen();
    await openApp("/new");
    await screen.findByRole("button", { name: "7" });
    newVersionArrives();
    expect(updateButton()).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: m.entry.close }));
    await waitFor(() => expect(updateButton()).not.toBeNull());
  });

  it("リモートと同期しているあいだは、終わるまで押せない", async () => {
    let finish = () => {};
    const pulling = new Promise<void>((resolve) => (finish = resolve));
    await openApp("/journal", {
      openHistory: (fs) => ({
        ...openRepository(fs),
        getRemote: () => Promise.resolve("https://ledger.example/boki.git"),
        pull: () => pulling.then(() => ({ status: "up-to-date" as const })),
        push: () => Promise.resolve({ status: "pushed" as const, oid: "0123456" }),
      }),
    });
    await screen.findByRole("button", { name: m.git.syncing });
    newVersionArrives();
    expect(updateButton()?.disabled).toBe(true);

    await act(async () => finish());
    await waitFor(() => expect(updateButton()?.disabled).toBe(false));
  });
});

describe("仕訳の記入中", () => {
  it("フォームを開いただけなら、更新もタブを閉じるのも妨げない", async () => {
    await openApp("/journal");
    await openInlineForm();
    // 日付と通貨は初めから入っている。日付を選び直しても、失うものは無い
    type(m.entry.date, "2026-01-10");
    newVersionArrives();

    expect(updateButton()?.disabled).toBe(false);
    expect(closingIsStopped()).toBe(false);
  });

  it("打ちかけのあいだは知らせを出さず、保存すると出る", async () => {
    await openApp("/journal");
    await openInlineForm();
    type(m.entry.payee, "スーパー");
    type(`${m.entry.account} 1`, "Expenses:Food");
    type(`${m.entry.amount} 1`, "1200");
    type(`${m.entry.account} 2`, "Assets:Cash");
    newVersionArrives();

    expect(updateButton()).toBeNull();
    expect(closingIsStopped()).toBe(true);
    expect(screen.getByLabelText<HTMLInputElement>(m.entry.payee).value).toBe(
      "スーパー",
    );

    fireEvent.click(screen.getByRole("button", { name: m.entry.save }));
    await waitFor(() => expect(updateButton()?.disabled).toBe(false));
    expect(closingIsStopped()).toBe(false);
  });

  it("知らせが出たあとに打ち始めると押せなくなり、消せばまた押せる", async () => {
    await openApp("/journal");
    await openInlineForm();
    const apply = newVersionArrives();

    type(m.entry.narration, "昼食");
    expect(screen.getByText(m.update.blocked)).toBeTruthy();
    fireEvent.click(updateButton()!);
    expect(apply).not.toHaveBeenCalled();

    type(m.entry.narration, "");
    expect(screen.getByText(m.update.available)).toBeTruthy();
    expect(updateButton()?.disabled).toBe(false);
  });

  it("知らせを閉じてから打ち始めたら、次の版が届いても打ち終わるまで出さない", async () => {
    await openApp("/journal");
    await openInlineForm();
    newVersionArrives();
    fireEvent.click(screen.getByRole("button", { name: m.update.dismiss }));

    type(m.entry.narration, "昼食");
    newVersionArrives();
    expect(screen.queryByText(m.update.blocked)).toBeNull();
    expect(updateButton()).toBeNull();

    type(m.entry.narration, "");
    expect(screen.getByText(m.update.available)).toBeTruthy();
    expect(updateButton()?.disabled).toBe(false);
  });

  it("連続入力では保存した中身が欄に残るが、保存済みなので妨げない", async () => {
    await openApp("/journal");
    await openInlineForm();
    fireEvent.click(screen.getByRole("button", { name: m.entry.keep }));
    type(`${m.entry.account} 1`, "Expenses:Food");
    type(`${m.entry.amount} 1`, "1200");
    type(`${m.entry.account} 2`, "Assets:Cash");
    expect(closingIsStopped()).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: m.entry.save }));
    await screen.findByText(m.entry.savedTo("main.beancount"));
    await waitFor(() => expect(closingIsStopped()).toBe(false));

    // 保存を取り消すと台帳から消えるので、欄に残った中身は未保存に戻る
    fireEvent.click(screen.getByRole("button", { name: m.entry.cancelSaved }));
    await waitFor(() =>
      expect(screen.queryByText(m.entry.savedTo("main.beancount"))).toBeNull(),
    );
    expect(closingIsStopped()).toBe(true);
  });
});

describe("スマホの簡易入力", () => {
  it("開いただけなら妨げず、金額を打つと引き止め、詳細へ移っても覚えている", async () => {
    narrowScreen();
    await openApp("/new");
    const seven = await screen.findByRole("button", { name: "7" });
    expect(closingIsStopped()).toBe(false);

    fireEvent.click(seven);
    expect(closingIsStopped()).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: m.entry.simple.detailed }));
    await screen.findByRole("tab", { name: m.entry.kinds.open });
    expect(closingIsStopped()).toBe(true);
  });

  it("何も打たずに詳細へ移っても、打ちかけとは数えない", async () => {
    narrowScreen();
    await openApp("/new");
    fireEvent.click(
      await screen.findByRole("button", { name: m.entry.simple.detailed }),
    );
    await screen.findByRole("tab", { name: m.entry.kinds.open });
    expect(closingIsStopped()).toBe(false);
  });
});

it("エディタの書きかけも、保存するまで更新を止める", async () => {
  await openApp("/editor");
  await waitFor(() => expect(document.querySelector(".cm-editor")).toBeTruthy());
  newVersionArrives();
  const view = EditorView.findFromDOM(
    document.querySelector<HTMLElement>(".cm-editor")!,
  )!;

  act(() => view.dispatch({ changes: { from: 0, insert: "; メモ\n" } }));
  expect(updateButton()?.disabled).toBe(true);

  fireEvent.click(screen.getByRole("button", { name: m.editor.save }));
  await waitFor(() => expect(updateButton()?.disabled).toBe(false));
});

it("オフラインで開いても同期の失敗は出ず、そのまま記帳できる", async () => {
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
  const pull = vi.fn(() => Promise.reject(new TypeError("Failed to fetch")));
  await openApp("/journal", {
    openHistory: (fs) => ({
      ...openRepository(fs),
      getRemote: () => Promise.resolve("https://ledger.example/boki.git"),
      pull,
    }),
  });
  await openInlineForm();
  type(`${m.entry.account} 1`, "Expenses:Food");
  type(`${m.entry.amount} 1`, "1200");
  type(`${m.entry.account} 2`, "Assets:Cash");
  fireEvent.click(screen.getByRole("button", { name: m.entry.save }));

  expect(await screen.findByText(m.entry.savedTo("main.beancount"))).toBeTruthy();
  expect(pull).not.toHaveBeenCalled();
  expect(document.querySelector(".sync-result")).toBeNull();
});
