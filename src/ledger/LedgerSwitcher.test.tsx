import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { expect, it } from "vitest";

import { App } from "../App";
import { openLedgerRegistry } from "../storage/ledgers";
import { openRepository } from "../storage/repository";
import { openTestLedger } from "../test/ledgerHarness";
import { MESSAGES } from "../ui/messages";
import { LedgerProvider } from "./LedgerProvider";
import type { FileMap } from "./rustledger";

/**
 * 台帳の切り替え。家計簿と屋号の帳簿を、見出しから行き来する。
 *
 * 台帳ごとに保存領域が分かれているので、切り替えると仕訳帳の中身も題名も
 * 入れ替わる。
 */

const HOUSEHOLD = `option "title" "家計簿"
option "operating_currency" "JPY"

1999-01-01 custom "boki-option" "language" "ja"

2025-01-01 open Assets:Cash JPY
2025-01-01 open Expenses:Food JPY

2025-01-05 * "食堂" "昼食"
  Expenses:Food   800 JPY
  Assets:Cash
`;

const BUSINESS = `option "title" "屋号の帳簿"
option "operating_currency" "JPY"

1999-01-01 custom "boki-option" "language" "ja"

2025-01-01 open Assets:Bank JPY
2025-01-01 open Income:Work JPY

2025-02-01 * "取引先" "報酬"
  Assets:Bank    50000 JPY
  Income:Work
`;

it("見出しから、もう一つの台帳に切り替えられる", async () => {
  // 二つ目の台帳を持っている端末
  const registry = await openLedgerRegistry();
  const [household] = await registry.list();
  await registry.select(household.id);
  const business = await registry.add("屋号の帳簿");
  registry.close();

  const files: Record<string, FileMap> = {
    [household.id]: { "main.beancount": HOUSEHOLD },
    [business.id]: { "main.beancount": BUSINESS },
  };

  render(
    <MemoryRouter initialEntries={["/journal"]}>
      <LedgerProvider
        open={(id) =>
          openTestLedger({
            name: `switch-${id}`,
            files: files[id],
            entryPoint: "main.beancount",
          })
        }
      >
        <App />
      </LedgerProvider>
    </MemoryRouter>,
  );

  // 開いているのは家計簿。見出しに題名が出て、仕訳帳にその取引がある
  fireEvent.click(await screen.findByRole("button", { name: "家計簿" }));
  expect(await screen.findByText("昼食")).toBeTruthy();

  const menu = screen.getByRole("list", { name: "台帳を切り替える" });
  fireEvent.click(within(menu).getByRole("button", { name: "屋号の帳簿" }));

  // 題名も仕訳帳も、もう一つの台帳のものに入れ替わる
  expect(await screen.findByText("報酬")).toBeTruthy();
  expect(screen.getByRole("button", { name: "屋号の帳簿" })).toBeTruthy();
  expect(screen.queryByText("昼食")).toBeNull();
});

it("新しい台帳を作ると、その名前の空の台帳が開く", async () => {
  const registry = await openLedgerRegistry();
  const [household] = await registry.list();
  await registry.select(household.id);
  registry.close();

  const files: Record<string, FileMap> = {
    [household.id]: { "main.beancount": HOUSEHOLD },
  };

  render(
    <MemoryRouter initialEntries={["/journal"]}>
      <LedgerProvider
        open={(id) =>
          openTestLedger({
            name: `new-${id}`,
            files: files[id],
            entryPoint: files[id] === undefined ? undefined : "main.beancount",
          })
        }
      >
        <App />
      </LedgerProvider>
    </MemoryRouter>,
  );

  fireEvent.click(await screen.findByRole("button", { name: "家計簿" }));
  fireEvent.click(screen.getByRole("button", { name: "新しい台帳" }));

  // 既定は「ここに作る」。名前を訊かれる
  fireEvent.change(screen.getByLabelText("台帳の名前"), {
    target: { value: "屋号の帳簿" },
  });
  fireEvent.click(screen.getByRole("button", { name: "作る" }));

  // 見出しが新しい台帳の題名になり、仕訳帳は空
  expect(
    await screen.findByRole("button", { name: "屋号の帳簿" }),
  ).toBeTruthy();
  expect(screen.queryByText("昼食")).toBeNull();

  // 新しい台帳には language の指定が無いので、画面の言葉は既定の英語に戻る
  fireEvent.click(screen.getByRole("button", { name: "屋号の帳簿" }));
  const menu = screen.getByRole("list", { name: "Switch ledger" });
  // 切り替えの一覧には、前の台帳も並んでいる
  expect(within(menu).getByRole("button", { name: "家計簿" })).toBeTruthy();
});

it("リモートから clone すると、その台帳が増えて開く", async () => {
  const registry = await openLedgerRegistry();
  const [household] = await registry.list();
  await registry.select(household.id);
  registry.close();

  const CLONED = `option "title" "取り込んだ帳簿"
option "operating_currency" "JPY"

1999-01-01 custom "boki-option" "language" "ja"

2025-01-01 open Assets:Bank JPY
2025-01-01 open Income:Work JPY

2025-03-01 * "取引先" "三月分"
  Assets:Bank    30000 JPY
  Income:Work
`;

  const files: Record<string, FileMap> = {
    [household.id]: { "main.beancount": HOUSEHOLD },
  };

  render(
    <MemoryRouter initialEntries={["/journal"]}>
      <LedgerProvider
        open={(id) =>
          openTestLedger({
            name: `clone-${id}`,
            files: files[id],
            entryPoint: files[id] === undefined ? undefined : "main.beancount",
            // 引いてくるところは本物の git に任せる。ここでは、リモートから
            // テキストが届いたところまでを作る
            openHistory:
              files[id] === undefined
                ? (fs) => ({
                    ...openRepository(fs),
                    clone: async () => {
                      await fs.promises.writeFile(
                        "/main.beancount",
                        CLONED,
                        "utf8",
                      );
                      return { status: "cloned" };
                    },
                  })
                : undefined,
          })
        }
      >
        <App />
      </LedgerProvider>
    </MemoryRouter>,
  );

  fireEvent.click(await screen.findByRole("button", { name: "家計簿" }));
  fireEvent.click(screen.getByRole("button", { name: "新しい台帳" }));
  fireEvent.click(screen.getByRole("button", { name: "リモートから clone" }));
  fireEvent.click(screen.getByRole("button", { name: "URL を指定" }));

  fireEvent.change(screen.getByLabelText("リモートの URL"), {
    target: { value: "http://git.example/test-ledger.git" },
  });
  fireEvent.click(screen.getByRole("button", { name: "clone" }));

  // 引いてきた台帳が開く。入口ファイルは boki.json が無くても決まる
  expect(await screen.findByText("三月分")).toBeTruthy();
  expect(
    screen.getByRole("button", { name: "取り込んだ帳簿" }),
  ).toBeTruthy();

  // 元の台帳も残っている
  fireEvent.click(screen.getByRole("button", { name: "取り込んだ帳簿" }));
  const menu = screen.getByRole("list", { name: "台帳を切り替える" });
  expect(within(menu).getByRole("button", { name: "家計簿" })).toBeTruthy();
});

it("clone に失敗したら、窓は開いたままで理由が出る", async () => {
  const registry = await openLedgerRegistry();
  const [household] = await registry.list();
  await registry.select(household.id);
  registry.close();

  const files: Record<string, FileMap> = {
    [household.id]: { "main.beancount": HOUSEHOLD },
  };

  render(
    <MemoryRouter initialEntries={["/journal"]}>
      <LedgerProvider
        open={(id) =>
          openTestLedger({
            name: `fail-${id}`,
            files: files[id],
            entryPoint: files[id] === undefined ? undefined : "main.beancount",
            openHistory:
              files[id] === undefined
                ? (fs) => ({
                    ...openRepository(fs),
                    clone: () =>
                      Promise.resolve({
                        status: "unreachable",
                        reason: "Failed to fetch",
                      }),
                  })
                : undefined,
          })
        }
      >
        <App />
      </LedgerProvider>
    </MemoryRouter>,
  );

  fireEvent.click(await screen.findByRole("button", { name: "家計簿" }));
  fireEvent.click(screen.getByRole("button", { name: "新しい台帳" }));
  fireEvent.click(screen.getByRole("button", { name: "リモートから clone" }));
  fireEvent.click(screen.getByRole("button", { name: "URL を指定" }));
  fireEvent.change(screen.getByLabelText("リモートの URL"), {
    target: { value: "http://git.example/nowhere.git" },
  });
  fireEvent.click(screen.getByRole("button", { name: "clone" }));

  expect(
    await screen.findByText(MESSAGES.ja.git.unreachable("Failed to fetch")),
  ).toBeTruthy();
  // 窓は開いたまま。URL を直してやり直せる
  expect(screen.getByLabelText("リモートの URL")).toBeTruthy();

  // 開いている台帳は家計簿のまま。作りかけは残らない
  expect(screen.getByRole("button", { name: "家計簿" })).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "キャンセル" }));
  fireEvent.click(screen.getByRole("button", { name: "家計簿" }));
  const menu = screen.getByRole("list", { name: "台帳を切り替える" });
  // URL から採った仮の名前 (nowhere) の台帳は、登録簿に残っていない
  expect(within(menu).queryByRole("button", { name: "nowhere" })).toBeNull();
});
