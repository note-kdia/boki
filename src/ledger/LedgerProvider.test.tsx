import { render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { openTestLedger } from "../test/ledgerHarness";
import { SAMPLE_ENTRY_POINT, SAMPLE_LEDGER } from "../storage/sampleLedger";
import { LedgerProvider } from "./LedgerProvider";
import { useLedger } from "./ledgerContext";
import type { LedgerResources } from "./ledgerResources";

/**
 * 起動から編集までの一本道を、画面側から見た振る舞いとして確かめる。
 */

/** 台帳の状態と、保存の口をそのまま画面に出す確認用の部品。 */
function LedgerReadout({ edit }: { edit?: { path: string; content: string } }) {
  const { state, save } = useLedger();

  if (state.status === "loading") return <p>読み込み中</p>;
  if (state.status === "failed") return <p>失敗: {state.message}</p>;

  const { snapshot } = state;
  return (
    <div>
      <p>入口: {snapshot.entryPoint}</p>
      <p>題名: {snapshot.options.title}</p>
      <p>
        仕訳:{" "}
        {snapshot.directives.filter((d) => d.type === "transaction").length}
      </p>
      <p>誤り: {snapshot.errors.length}</p>
      <p>由来: {snapshot.source}</p>
      {edit && (
        <button onClick={() => void save(edit.path, edit.content)}>
          保存する
        </button>
      )}
    </div>
  );
}

describe("台帳を画面に配る", () => {
  it("初回起動では、サンプル家計簿が投入されて仕訳帳を描ける状態になる", async () => {
    render(
      <LedgerProvider open={() => openTestLedger()}>
        <LedgerReadout />
      </LedgerProvider>,
    );

    expect(screen.getByText("読み込み中")).toBeTruthy();

    await waitFor(() => {
      expect(screen.getByText("題名: 家計簿")).toBeTruthy();
    });
    expect(screen.getByText(`入口: ${SAMPLE_ENTRY_POINT}`)).toBeTruthy();
    expect(screen.getByText("仕訳: 3")).toBeTruthy();
    expect(screen.getByText("誤り: 0")).toBeTruthy();
  });

  it("中身のある台帳には、サンプルを入れない", async () => {
    // 作った台帳や clone した台帳は、開く前から中身がある
    render(
      <LedgerProvider
        open={() =>
          openTestLedger({
            files: { "main.beancount": 'option "title" "屋号の帳簿"\n' },
            entryPoint: "main.beancount",
          })
        }
      >
        <LedgerReadout />
      </LedgerProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText("題名: 屋号の帳簿")).toBeTruthy();
    });
    expect(screen.getByText("仕訳: 0")).toBeTruthy();
  });

  it("二度目の起動では、テキストが変わっていないのでパースを省いて開く", async () => {
    // 同じ保存領域を、閉じてから開き直す (アプリを開き直したのと同じ状態)。
    // サンプル家計簿は boki の設定 (custom directive) を含んでいて、rustledger
    // 0.22.0 ではそれを含む台帳をキャッシュから復元できないので、ここでは
    // 設定の無い台帳で確かめる。
    const open = () =>
      openTestLedger({
        name: "boki-test-reopen",
        files: {
          "main.beancount": `option "title" "家計簿"

2025-01-01 open Assets:Bank:Yucho JPY
`,
        },
        entryPoint: "main.beancount",
      });

    const first = render(
      <LedgerProvider open={open}>
        <LedgerReadout />
      </LedgerProvider>,
    );
    await waitFor(() => {
      expect(screen.getByText("由来: parsed")).toBeTruthy();
    });
    first.unmount();

    render(
      <LedgerProvider open={open}>
        <LedgerReadout />
      </LedgerProvider>,
    );
    await waitFor(() => {
      expect(screen.getByText("由来: cache")).toBeTruthy();
    });
  });

  it("編集を保存すると、組み直された台帳が画面に反映される", async () => {
    render(
      <LedgerProvider open={() => openTestLedger()}>
        <LedgerReadout
          edit={{
            path: SAMPLE_ENTRY_POINT,
            content: `${SAMPLE_LEDGER[SAMPLE_ENTRY_POINT]}
2025-02-05 * "書店" "参考書"
  Expenses:Food         2400 JPY
  Assets:Bank:Yucho
`,
          }}
        />
      </LedgerProvider>,
    );
    await waitFor(() => {
      expect(screen.getByText("仕訳: 3")).toBeTruthy();
    });

    screen.getByRole("button", { name: "保存する" }).click();

    await waitFor(() => {
      expect(screen.getByText("仕訳: 4")).toBeTruthy();
    });
  });

  it("編集で台帳が壊れても、仕訳帳は描けたまま誤りが伝わる", async () => {
    render(
      <LedgerProvider open={() => openTestLedger()}>
        <LedgerReadout
          edit={{
            path: SAMPLE_ENTRY_POINT,
            // 残高の確認と合わなくなる金額に書き換える
            content: SAMPLE_LEDGER[SAMPLE_ENTRY_POINT].replace(
              "4200 JPY",
              "5300 JPY",
            ),
          }}
        />
      </LedgerProvider>,
    );
    await waitFor(() => {
      expect(screen.getByText("誤り: 0")).toBeTruthy();
    });

    screen.getByRole("button", { name: "保存する" }).click();

    await waitFor(() => {
      expect(screen.getByText("誤り: 1")).toBeTruthy();
    });
    // 誤りがあっても仕訳は取り出せている
    expect(screen.getByText("仕訳: 3")).toBeTruthy();
  });

  it("台帳を読めなかったときは、理由が画面に出る", async () => {
    const broken = async (): Promise<LedgerResources> => {
      const opened = await openTestLedger();
      // 入口ファイルが決まっていない状態を作る (サンプル投入も起きない)
      await opened.files.write("main.beancount", 'option "title" "手元の帳簿"\n');
      return opened;
    };

    render(
      <LedgerProvider open={broken}>
        <LedgerReadout />
      </LedgerProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText(/No entry point is set/)).toBeTruthy();
    });
  });
});
