import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  currentCompletions,
  acceptCompletion,
  startCompletion,
} from "@codemirror/autocomplete";
import { forEachDiagnostic } from "@codemirror/lint";
import { EditorView } from "@codemirror/view";

import { App } from "../App";
import { LedgerProvider } from "../ledger/LedgerProvider";
import { useLedger } from "../ledger/ledgerContext";
import { openTestLedger } from "../test/ledgerHarness";

/**
 * 台帳のテキストを書き換えて、仕訳帳に反映されるまでの一本道。
 *
 * boki の保存は押したときだけで、書いている途中の文字は台帳ではない。
 * 一方で誤りの下線は、保存を待たずに今の文字に対して出る。この 2 つの
 * 使い分けが、この画面のいちばんの決めごとになる。
 */

/** 台帳が今どう見えているか。エディタと同じ context を覗いて確かめる。 */
function SnapshotReadout() {
  const { state } = useLedger();
  if (state.status !== "ready") return null;
  const { snapshot } = state;
  return (
    <p>
      台帳の仕訳:{" "}
      {snapshot.directives.filter((d) => d.type === "transaction").length}
    </p>
  );
}

function renderApp(open: typeof openTestLedger, name?: string) {
  const opener = () => (name === undefined ? open() : open({ name }));
  return render(
    <LedgerProvider open={opener}>
      <MemoryRouter initialEntries={["/editor"]}>
        <App />
      </MemoryRouter>
      <SnapshotReadout />
    </LedgerProvider>,
  );
}

/** 開いているエディタ。テキストの読み書きはここを通す。 */
function editor(): EditorView {
  const host = document.querySelector<HTMLElement>(".cm-editor");
  if (host === null) throw new Error("エディタがまだ開いていません");
  const view = EditorView.findFromDOM(host);
  if (view === null) throw new Error("エディタの中身を取り出せません");
  return view;
}

/** 人が打ち込むのと同じように、テキスト全体を書き換える。 */
function type(text: string): void {
  const view = editor();
  act(() => {
    view.dispatch({
      changes: { from: 0, to: view.state.doc.length, insert: text },
    });
  });
}

/** 誤りの下線が、どの行からどの行までに引かれているか。 */
function diagnostics(): { line: number; endLine: number; message: string }[] {
  const view = editor();
  const found: { line: number; endLine: number; message: string }[] = [];
  forEachDiagnostic(view.state, (diagnostic, from, to) => {
    found.push({
      line: view.state.doc.lineAt(from).number,
      endLine: view.state.doc.lineAt(to).number,
      message: diagnostic.message,
    });
  });
  return found;
}

/** 保存ボタン。押せるかどうかが、書きかけかどうかの表れになる。 */
function saveButton(): HTMLButtonElement {
  return screen.getByRole("button", { name: "保存" }) as HTMLButtonElement;
}

async function waitForEditor(): Promise<void> {
  await waitFor(() => {
    expect(document.querySelector(".cm-editor")).toBeTruthy();
  });
}

const GROCERIES = `2025-02-05 * "書店" "参考書"
  Expenses:Food         2400 JPY
  Assets:Bank:Yucho
`;

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("金額を揃える桁の目印", () => {
  /** 目印の桁。線そのものは CSS が引くので、桁だけを見る。 */
  const ruler = () =>
    document
      .querySelector<HTMLElement>(".editor-host")
      ?.style.getPropertyValue("--currency-column");

  it("台帳に書いた currency_column の桁に目印が出る", async () => {
    renderApp((options) =>
      openTestLedger({
        ...options,
        files: {
          "main.beancount": `1999-01-01 custom "boki-option" "currency_column" "40"

${GROCERIES}`,
        },
      }),
    );
    await waitForEditor();

    expect(ruler()).toBe("40");
  });

  it("書いていなければ、記入と同じ 38 桁目に出る", async () => {
    renderApp(openTestLedger);
    await waitForEditor();

    expect(ruler()).toBe("38");
  });
});

describe("台帳のテキストを書く", () => {
  it("保存すると、書いた取引が仕訳帳に出る", async () => {
    renderApp(openTestLedger);
    await waitForEditor();
    expect(screen.getByText("台帳の仕訳: 3")).toBeTruthy();

    type(`${editor().state.doc.toString()}\n${GROCERIES}`);
    // 保存するまでは、書いた分は台帳に入らない
    expect(screen.getByText("台帳の仕訳: 3")).toBeTruthy();
    expect(saveButton().disabled).toBe(false);

    saveButton().click();

    await waitFor(() => {
      expect(screen.getByText("台帳の仕訳: 4")).toBeTruthy();
    });
    // 保存し終えれば、押すものが無くなる
    await waitFor(() => {
      expect(saveButton().disabled).toBe(true);
    });

    // 仕訳帳に切り替えると、書いた取引がそのまま並んでいる
    screen.getByRole("link", { name: "仕訳帳" }).click();
    await waitFor(() => {
      expect(screen.getByText("参考書")).toBeTruthy();
    });
  });

  it("保存した内容は、開き直しても残っている", async () => {
    const first = renderApp(openTestLedger, "boki-test-editor-reopen");
    await waitForEditor();

    type(`${editor().state.doc.toString()}\n${GROCERIES}`);
    saveButton().click();
    await waitFor(() => {
      expect(screen.getByText("台帳の仕訳: 4")).toBeTruthy();
    });
    first.unmount();

    renderApp(openTestLedger, "boki-test-editor-reopen");
    await waitForEditor();
    await waitFor(() => {
      expect(editor().state.doc.toString()).toContain("参考書");
    });
  });

  it("誤りは保存を待たずに、書いている行に出る", async () => {
    renderApp(openTestLedger);
    await waitForEditor();

    const original = editor().state.doc.toString();
    // 残高の表明と合わない金額に書き換える (台帳としては壊れる)
    type(original.replace("4200 JPY", "5300 JPY"));

    await waitFor(() => {
      expect(diagnostics()).toHaveLength(1);
    });
    const [problem] = diagnostics();
    expect(
      editor().state.doc.line(problem.line).text.includes("balance"),
    ).toBe(true);
    // 誤りが出ても、台帳そのものは保存していないので変わらない
    expect(screen.getByText("台帳の仕訳: 3")).toBeTruthy();

    // 書き戻せば、これも保存を待たずに消える
    type(original);
    await waitFor(() => {
      expect(diagnostics()).toEqual([]);
    });
  });

  it("posting に誤りがある取引は、見出しから明細までまとめて下線を引く", async () => {
    renderApp(openTestLedger);
    await waitForEditor();

    // open していない勘定科目に書き換える。rustledger が返す位置は取引の
    // 見出しの行だけなので、どの posting が悪いかは分からない。
    type(editor().state.doc.toString().replace("Income:Salary", "Income:Bonus"));

    await waitFor(() => {
      expect(diagnostics()).toHaveLength(1);
    });
    const [problem] = diagnostics();
    const doc = editor().state.doc;
    expect(problem.message).toContain("Income:Bonus");
    // 見出しの行から始まり、posting の最後の行で終わる
    expect(doc.line(problem.line).text).toContain("1月分給与");
    expect(doc.line(problem.endLine).text).toContain("Income:Bonus");
  });

  it("posting の勘定科目は、別のファイルで open したものまで候補に出る", async () => {
    renderApp(openTestLedger);
    await waitForEditor();

    // 入口ファイルに書きかけの取引を足す。勘定科目は accounts.beancount で
    // open してあるもので、この main.beancount には現れない。
    type(`${editor().state.doc.toString()}\n2025-02-05 * "大家" "3月分家賃"\n  Ex`);
    const view = editor();
    act(() => {
      view.dispatch({ selection: { anchor: view.state.doc.length } });
      startCompletion(view);
    });

    await waitFor(() => {
      expect(currentCompletions(editor().state).map((c) => c.label)).toContain(
        "Expenses:Rent",
      );
    });

    // 区分まで書いてから選ぶと、続きだけが入って勘定科目が積み上がらない
    type(`${editor().state.doc.toString().replace(/ {2}Ex$/, "  Expenses:R")}`);
    const written = editor();
    act(() => {
      written.dispatch({ selection: { anchor: written.state.doc.length } });
      startCompletion(written);
    });
    await waitFor(() => {
      expect(currentCompletions(editor().state).map((c) => c.label)).toContain(
        "Rent",
      );
    });

    // CodeMirror は候補が出た直後の確定を弾く (誤って選ばないための間合い)
    await new Promise((wake) => setTimeout(wake, 100));
    act(() => {
      acceptCompletion(editor());
    });
    expect(editor().state.doc.toString()).toMatch(/\n {2}Expenses:Rent$/);
  });

  it("未保存のままファイルを切り替えるときは、捨ててよいか尋ねる", async () => {
    renderApp(openTestLedger);
    await waitForEditor();

    const original = editor().state.doc.toString();
    type(`${original}\n${GROCERIES}`);

    // 断れば、書きかけのテキストを開いたまま留まる
    fireEvent.click(screen.getByRole("button", { name: /accounts.beancount/ }));
    const cancelDialog = screen.getByRole("dialog");
    fireEvent.click(
      cancelDialog.querySelector("button:first-child") as HTMLButtonElement,
    );
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(editor().state.doc.toString()).toContain("参考書");

    // 承知すれば、切り替えて書きかけは捨てる
    fireEvent.click(screen.getByRole("button", { name: /accounts.beancount/ }));
    const discardDialog = screen.getByRole("dialog");
    fireEvent.click(
      discardDialog.querySelector("button.danger-solid") as HTMLButtonElement,
    );
    await waitFor(() => {
      expect(editor().state.doc.toString()).toContain("open Assets:Bank:Yucho");
    });
    expect(editor().state.doc.toString()).not.toContain("参考書");
  });
});
