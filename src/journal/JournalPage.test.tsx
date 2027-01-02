import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

import { forEachDiagnostic } from "@codemirror/lint";
import { EditorView } from "@codemirror/view";

import { App } from "../App";
import { LedgerProvider } from "../ledger/LedgerProvider";
import type { FileMap } from "../ledger/rustledger";
import { openTestLedger } from "../test/ledgerHarness";
import { narrowScreen, wideScreen } from "../test/viewport";
import { MESSAGES } from "../ui/messages";

/**
 * 仕訳帳の画面。台帳を開いてから、絞り込み・展開・誤りの確認までを
 * 利用者の操作としてなぞる。
 */

const LEDGER: FileMap = {
  "main.beancount": `option "title" "家計簿"
option "operating_currency" "JPY"

include "accounts.beancount"

2025-01-25 * "勤務先" "1月分給与"
  Assets:Bank:Yucho   320000 JPY
  Income:Salary

2025-01-27 * "大家" "2月分家賃"
  Expenses:Rent        85000 JPY
  Assets:Bank:Yucho

2025-01-28 * "スーパー" "食料品" #groceries
  Expenses:Food         4200 JPY
  Assets:Bank:Yucho

2025-02-03 ! "コンビニ" "昼食"
  Expenses:Food          780 JPY
  Assets:Bank:Yucho

2025-02-10 balance Assets:Bank:Yucho   230020 JPY
`,
  "accounts.beancount": `2025-01-01 open Assets:Bank:Yucho   JPY
2025-01-01 open Income:Salary       JPY
2025-01-01 open Expenses:Food       JPY
2025-01-01 open Expenses:Rent       JPY
`,
};

/** 勘定科目の根の名前を日本語にした台帳。IME で打つ場面を試すのに使う。 */
const JAPANESE_LEDGER: FileMap = {
  "main.beancount": `option "title" "家計簿"
option "operating_currency" "JPY"
option "name_assets" "資産"
option "name_income" "収入"
option "name_expenses" "費用"

2025-01-01 open 資産:ゆうちょ   JPY
2025-01-01 open 収入:給与       JPY
2025-01-01 open 費用:食費       JPY

2025-01-25 * "勤務先" "1月分給与"
  資産:ゆうちょ   320000 JPY
  収入:給与

2025-01-28 * "スーパー" "食料品"
  費用:食費         4200 JPY
  資産:ゆうちょ
`,
};

/** 台帳を開いた直後の仕訳帳を描く。`route` で絞り込み条件つきの入口も試せる。 */
async function openJournal(files: FileMap = LEDGER, route = "/journal") {
  render(
    <MemoryRouter initialEntries={[route]}>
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

/**
 * 一覧に並んでいる仕訳の見出しを、表示順に取り出す。
 *
 * 取引の支払先と摘要のあいだの中黒は CSS が描くので文字列には現れない。
 * 読みやすさのため、ここで «—» を補って組み立てる。
 */
function listedTitles(): string[] {
  return screen
    .getAllByRole("listitem")
    .filter((item) => item.classList.contains("entry"))
    .map((item) => {
      const payee = item.querySelector(".payee")?.textContent;
      const narration = item.querySelector(".narration")?.textContent;
      if (payee !== undefined || narration !== undefined) {
        return [payee, narration].filter((part) => part).join(" — ");
      }
      return item.querySelector(".title")?.textContent ?? "";
    });
}

describe("仕訳帳を見る", () => {
  it("台帳を開くと、取引も口座を開いた記録も新しい順に並ぶ", async () => {
    await openJournal();

    expect(listedTitles()).toEqual([
      "Assets:Bank:Yucho",
      "コンビニ — 昼食",
      "スーパー — 食料品",
      "大家 — 2月分家賃",
      "勤務先 — 1月分給与",
      // 同じ日付のものは台帳に書いた順の逆
      "Expenses:Rent (JPY)",
      "Expenses:Food (JPY)",
      "Income:Salary (JPY)",
      "Assets:Bank:Yucho (JPY)",
    ]);
    expect(screen.getByText(MESSAGES.en.journal.count(9, 9))).toBeTruthy();
  });

  it("取引を開くと、その仕訳の posting が金額つきで見える", async () => {
    await openJournal();

    fireEvent.click(screen.getByRole("button", { name: /1月分給与/ }));

    const entry = screen
      .getByRole("button", { name: /1月分給与/ })
      .closest("li")!;
    expect(
      within(entry)
        .getAllByRole("listitem")
        .map((row) => row.textContent),
    ).toEqual(["320000JPYAssets:Bank:Yucho", "-320000JPYIncome:Salary"]);
  });

  it("取引の行には、その取引の支出と収入の合計が出る", async () => {
    await openJournal();

    // 給与は流入なので負。展開しなくても、その取引で動いた損益が分かる
    const salary = screen.getByRole("button", { name: /1月分給与/ });
    expect(salary.querySelector(".cell-number")?.textContent).toBe("-320000");
    expect(salary.querySelector(".cell-currency")?.textContent).toBe("JPY");
  });

  it("取引行は畳んだ状態では右端にシェブロンのみ、展開すると編集アイコンが出る", async () => {
    await openJournal();

    const salary = screen.getByRole("button", { name: /1月分給与/ });
    expect(salary.getAttribute("title")).toBe("2 postings");
    const entry = salary.closest("li.entry")!;
    expect(entry.querySelector(".cell-actions .row-chevron")).toBeTruthy();
    expect(entry.querySelector(".open-entry")).toBeNull();

    fireEvent.click(salary);
    expect(entry.querySelector(".postings-actions .open-entry")).toBeTruthy();
  });

  it("残高の確認は増減ではないため金額列を空にし、摘要側に = 付きで出す", async () => {
    await openJournal();

    const balance = document.querySelector<HTMLElement>(
      'li.entry[data-kind="balance"]',
    )!;

    expect(balance.querySelector(".cell-number")?.textContent).toBe("");
    expect(balance.querySelector(".cell-currency")?.textContent).toBe("");
    expect(balance.querySelector(".cell-main")?.textContent).toBe(
      "balanceAssets:Bank:Yucho= 230020 JPY",
    );
  });

  it("台帳の題名が見出しになる", async () => {
    await openJournal();
    expect(screen.getByRole("heading", { name: "家計簿" })).toBeTruthy();
  });
});

/** 開いている窓のエディタ。テキストの読み書きはここを通す。 */
function entryEditor(): EditorView {
  const host = document.querySelector<HTMLElement>(
    ".entry-source-editor .cm-editor",
  );
  if (host === null) throw new Error("記入の窓が開いていません");
  const view = EditorView.findFromDOM(host);
  if (view === null) throw new Error("窓の中身を取り出せません");
  return view;
}

/** 人が打ち込むのと同じように、窓のテキストを書き換える。 */
function type(text: string): void {
  const view = entryEditor();
  act(() => {
    view.dispatch({
      changes: { from: 0, to: view.state.doc.length, insert: text },
    });
  });
}

/** 窓の編集モードを、フォームとテキストのあいだで切り替える。 */
function switchTo(mode: "formMode" | "textMode"): void {
  fireEvent.click(
    within(screen.getByRole("dialog")).getByRole("button", {
      name: MESSAGES.en.journal[mode],
    }),
  );
}

/** 記入の編集アイコンを押してソース窓を開く。取引行は展開してから押す。 */
function openEntry(date: string, nth = 0): void {
  const label = MESSAGES.en.journal.openEntry(date);
  let buttons = screen.queryAllByRole("button", { name: label });
  if (buttons[nth] === undefined) {
    const entries = screen
      .getAllByRole("listitem")
      .filter((item) => item.classList.contains("entry"));
    const matching = entries.filter((item) => {
      const time = item.querySelector(".cell-date")?.textContent;
      const day = item.closest(".day")?.querySelector(".day-head .cell-date")?.textContent;
      return (time ?? day) === date;
    });
    const target = matching[nth];
    const expander = target?.querySelector<HTMLButtonElement>("button.row-body");
    if (expander && expander.getAttribute("aria-expanded") !== "true") {
      fireEvent.click(expander);
    }
    buttons = screen.getAllByRole("button", { name: label });
    const inTarget = target?.querySelector<HTMLButtonElement>(".open-entry");
    if (inTarget) {
      fireEvent.click(inTarget);
      return;
    }
  }
  fireEvent.click(buttons[nth]);
}

afterEach(() => {
  wideScreen();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("予算枠を仕訳帳で見る", () => {
  /** 期間を持つ予算枠と、日付だけの見込みを書いた台帳。 */
  const WITH_FRAME: FileMap = {
    ...LEDGER,
    "main.beancount": `${LEDGER["main.beancount"]}
2026-09-12 # "箱根の旅行"
  until: 2026-09-14
  Expenses:Trip        50000 JPY
  Assets:Bank:Yucho

2026-10-01 # "家賃"
  Expenses:Rent      85000 JPY
  Assets:Bank:Yucho

2024-12-01 open Expenses:Trip JPY
`,
  };

  /** その見出しの行に添えられた、期間の終わり。 */
  const untilOf = (title: string) => {
    const row = screen
      .getAllByRole("listitem")
      .find((item) => item.querySelector(".narration")?.textContent === title);
    if (row === undefined) throw new Error(`${title} の行が無い`);
    return row.querySelector(".until")?.textContent;
  };

  it("until を書いた予算枠は、摘要の右に期間の終わりが出る", async () => {
    await openJournal(WITH_FRAME);

    expect(untilOf("箱根の旅行")).toBe("until: 2026-09-14");
  });

  it("until の無い見込みには何も添わない", async () => {
    await openJournal(WITH_FRAME);

    expect(untilOf("家賃")).toBeUndefined();
  });
});

describe("記入が台帳のどこに書いてあるかを見る", () => {
  it("日付を押すと、その記入のテキストが出る", async () => {
    await openJournal();

    openEntry("2025-01-27");
    switchTo("textMode");

    // 出るのはその取引の行だけ。前後の仕訳は入らない
    expect(entryEditor().state.doc.toString()).toBe(
      `2025-01-27 * "大家" "2月分家賃"
  Expenses:Rent        85000 JPY
  Assets:Bank:Yucho`,
    );
    // どのファイルの何行目を開いているかも添える
    const dialog = screen.getByRole("dialog", { name: "main.beancount:10-12" });
    expect(within(dialog).getByText("main.beancount:10-12")).toBeTruthy();
  });

  it("include したファイルに書いた記入は、そのファイルから出る", async () => {
    await openJournal();

    openEntry("2025-01-01");
    switchTo("textMode");

    expect(entryEditor().state.doc.toString()).toContain("open Expenses:Rent");
    expect(
      screen.getByRole("dialog", { name: "accounts.beancount:4" }),
    ).toBeTruthy();
  });

  it("直して保存すると、仕訳帳の金額が変わる", async () => {
    await openJournal();

    openEntry("2025-01-27");
    switchTo("textMode");
    type(`2025-01-27 * "大家" "2月分家賃"
  Expenses:Rent        90000 JPY
  Assets:Bank:Yucho`);
    fireEvent.click(
      within(screen.getByRole("dialog")).getByRole("button", {
        name: MESSAGES.en.editor.save,
      }),
    );

    // 保存できたら窓は閉じ、組み直した台帳が仕訳帳に出る
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect((await screen.findAllByText("90000")).length).toBeGreaterThan(0);
    // 直したのはその記入だけ。前後の仕訳はそのまま (給与は流入なので負)
    expect(screen.getAllByText("-320000").length).toBeGreaterThan(0);
  });

  it("書きかけの誤りは、窓の中の行に下線が出る", async () => {
    await openJournal();

    openEntry("2025-01-27");
    switchTo("textMode");
    // 貸借が合わない金額に直す。保存しなくても誤りは見える
    type(`2025-01-27 * "大家" "2月分家賃"
  Expenses:Rent        85000 JPY
  Assets:Bank:Yucho   -80000 JPY`);

    await waitFor(() => {
      const found: { line: number; message: string }[] = [];
      forEachDiagnostic(entryEditor().state, (diagnostic, from) => {
        found.push({
          line: entryEditor().state.doc.lineAt(from).number,
          message: diagnostic.message,
        });
      });
      // ファイルの 10 行目ではなく、窓の 1 行目に引く
      expect(found).toMatchObject([
        { line: 1, message: expect.stringContaining("5000 JPY") },
      ]);
    });
  });

  it("消すと、その記入だけが台帳から無くなる", async () => {
    await openJournal();

    openEntry("2025-01-27");
    fireEvent.click(
      within(screen.getByRole("dialog")).getByRole("button", {
        name: MESSAGES.en.journal.remove,
      }),
    );
    const dialogs = screen.getAllByRole("dialog");
    fireEvent.click(
      within(dialogs[dialogs.length - 1]).getByRole("button", {
        name: MESSAGES.en.journal.remove,
      }),
    );

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    // 家賃の仕訳は消え、前後の仕訳は残る
    await waitFor(() => expect(screen.queryByText("2月分家賃")).toBeNull());
    expect(screen.getByText("1月分給与")).toBeTruthy();
    expect(screen.getByText("食料品")).toBeTruthy();
  });

  it("確認を断ると、記入はそのまま残る", async () => {
    await openJournal();

    openEntry("2025-01-27");
    fireEvent.click(
      within(screen.getByRole("dialog")).getByRole("button", {
        name: MESSAGES.en.journal.remove,
      }),
    );
    const dialogs = screen.getAllByRole("dialog");
    fireEvent.click(
      within(dialogs[dialogs.length - 1]).getByRole("button", {
        name: MESSAGES.en.confirm.cancel,
      }),
    );

    // 窓は開いたまま、台帳も変わらない
    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(screen.getByText("2月分家賃")).toBeTruthy();
  });

  it("複製を押すと、同じ内容の入った記入フォームに移る", async () => {
    await openJournal();

    openEntry("2025-01-27");
    fireEvent.click(
      within(screen.getByRole("dialog")).getByRole("button", {
        name: MESSAGES.en.journal.duplicate,
      }),
    );

    // 窓は閉じ、フォームに同じ中身が入っている。日付も写したまま
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByLabelText<HTMLInputElement>("Date").value).toBe(
      "2025-01-27",
    );
    expect(screen.getByLabelText<HTMLInputElement>("Payee").value).toBe("大家");
    expect(screen.getByLabelText<HTMLInputElement>("Narration").value).toBe(
      "2月分家賃",
    );
    // 明細は写したものが並び、その下に打ち足せる空行が一つ
    expect(screen.getByLabelText<HTMLInputElement>("Account 1").value).toBe(
      "Expenses:Rent",
    );
    expect(screen.getByLabelText<HTMLInputElement>("Amount 1").value).toBe(
      "85000",
    );
    expect(screen.getByLabelText<HTMLInputElement>("Account 2").value).toBe(
      "Assets:Bank:Yucho",
    );
    expect(screen.getByLabelText<HTMLInputElement>("Amount 3").value).toBe("");
  });

  it("閉じると窓は消え、仕訳帳に戻る", async () => {
    await openJournal();

    openEntry("2025-01-27");
    // 種別のトグルにも Close があるので、窓の中のものを押す
    fireEvent.click(
      within(screen.getByRole("dialog")).getByRole("button", {
        name: MESSAGES.en.journal.close,
      }),
    );

    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("台帳にある記入をフォームで編集する", () => {
  const TRIP = `2026-09-12 # "箱根の旅行" ; 予約済み
  ; 宿の領収書
  until: 2026-09-14
  Expenses:Trip        50000 JPY ; 宿
  Assets:Bank:Yucho ; 引き落とし`;

  /** コメントとメタデータのある取引と、フォームで編集できない取引を足した台帳。 */
  const DETAILED: FileMap = {
    ...LEDGER,
    "main.beancount": `${LEDGER["main.beancount"]}
2024-12-01 open Expenses:Trip JPY

${TRIP}

2026-10-01 * "両替"
  Assets:Bank:Yucho    100 USD @ 150 JPY
  Income:Salary

2026-10-02 * "株を買う"
  Assets:Bank:Yucho    1 ACME {100 JPY}
  Income:Salary
`,
  };

  const dialog = () => screen.getByRole("dialog");
  const field = (label: string) =>
    within(dialog()).getByLabelText<HTMLInputElement>(label);
  const button = (name: string) =>
    within(dialog()).getByRole<HTMLButtonElement>("button", { name });
  const fill = (label: string, value: string) =>
    fireEvent.change(field(label), { target: { value } });
  const editorText = () => entryEditor().state.doc.toString();
  const closed = () =>
    waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

  it("取引を開くとフォームに中身が入り、金額を省いた行は空欄のまま出る", async () => {
    await openJournal(DETAILED);

    openEntry("2026-09-12");

    expect(button("Form").getAttribute("aria-pressed")).toBe("true");
    expect(field("Date").value).toBe("2026-09-12");
    expect(field("Narration").value).toBe("箱根の旅行");
    expect(button(MESSAGES.en.entry.flagNames["#"]).textContent).toBe("#");
    expect(field("Account 1").value).toBe("Expenses:Trip");
    expect(field("Amount 1").value).toBe("50000");
    expect(field("Account 2").value).toBe("Assets:Bank:Yucho");
    expect(field("Amount 2").value).toBe("");
    expect(field("Currency 2").value).toBe("");
    // 種別は変えられない。まだ何も変えていないので保存も押せない
    expect(within(dialog()).queryByRole("tab")).toBeNull();
    expect(button("Save").disabled).toBe(true);
  });

  it("口座を開いた記録と残高の確認も、それぞれの欄で開く", async () => {
    await openJournal();

    openEntry("2025-01-01");
    expect(field("Account").value).toBe("Expenses:Rent");
    expect(field("Currencies").value).toBe("JPY");
    fireEvent.click(button("Close"));

    openEntry("2025-02-10");
    expect(field("Account").value).toBe("Assets:Bank:Yucho");
    expect(field("Amount").value).toBe("230020");
    expect(field("Currency").value).toBe("JPY");
  });

  it("金額を変えて保存すると、仕訳帳が変わり、コメントと until は台帳に残る", async () => {
    await openJournal(DETAILED);

    openEntry("2026-09-12");
    fill("Amount 1", "60000");
    fireEvent.click(button("Save"));

    await closed();
    expect((await screen.findAllByText("60000")).length).toBeGreaterThan(0);
    expect(screen.getByText("until: 2026-09-14")).toBeTruthy();

    openEntry("2026-09-12");
    switchTo("textMode");
    expect(editorText().replace(/ {2,}(?=60000)/, " ")).toBe(
      TRIP.replace(/ +50000/, " 60000"),
    );
  });

  it("Ctrl+Enter でも保存できる", async () => {
    await openJournal();

    openEntry("2025-01-27");
    fill("Amount 1", "90000");
    fireEvent.keyDown(field("Account 1"), { key: "Enter", ctrlKey: true });

    await closed();
    expect((await screen.findAllByText("90000")).length).toBeGreaterThan(0);
  });

  it("誤りのある欄を残して保存すると、その欄を指して保存しない", async () => {
    await openJournal();

    openEntry("2025-01-27");
    fill("Amount 1", "abc");
    fireEvent.click(button("Save"));

    expect(within(dialog()).getByRole("alert").textContent).toBe(
      MESSAGES.en.entry.problems.amount_number,
    );
    expect(document.activeElement).toBe(field("Amount 1"));
  });

  it("何も変えずにテキストへ切り替えると、台帳の書き方のまま出る", async () => {
    await openJournal(DETAILED);

    openEntry("2026-09-12");
    switchTo("textMode");

    expect(editorText()).toBe(TRIP);
    expect(button("Save").disabled).toBe(true);
  });

  it("フォームで変えた内容はテキストに引き継がれ、戻しても残る", async () => {
    await openJournal(DETAILED);

    openEntry("2026-09-12");
    fill("Narration", "箱根の温泉");
    switchTo("textMode");

    expect(editorText()).toContain(`2026-09-12 # "箱根の温泉" ; 予約済み
  ; 宿の領収書
  until: 2026-09-14
`);
    expect(editorText()).toContain("; 引き落とし");
    expect(button("Save").disabled).toBe(false);

    switchTo("formMode");
    expect(field("Narration").value).toBe("箱根の温泉");
    expect(button("Save").disabled).toBe(false);
  });

  it("テキストで変えた金額とコメントは、フォームを通して保存しても残る", async () => {
    await openJournal(DETAILED);

    openEntry("2026-09-12");
    switchTo("textMode");
    type(
      TRIP.replace("50000", "55000").replace("; 引き落とし", "; カード払い"),
    );
    switchTo("formMode");

    await waitFor(() => expect(field("Amount 1").value).toBe("55000"));
    fill("Narration", "箱根の温泉");
    fireEvent.click(button("Save"));
    await closed();

    await screen.findByText("箱根の温泉");
    openEntry("2026-09-12");
    switchTo("textMode");
    expect(editorText()).toContain("55000 JPY ; 宿");
    expect(editorText()).toContain("; カード払い");
    expect(editorText()).not.toContain("; 引き落とし");
  });

  it.each([
    [
      "構文の誤り",
      '2026-09-12 # "箱根の旅行',
      // 誤りの文言は rustledger が決めるので、前置きだけを見る
      MESSAGES.en.journal.formParseFailed(""),
    ],
    [
      "二件の記入",
      `${TRIP}\n\n2026-09-13 * "昼食"\n  Expenses:Food  800 JPY\n  Assets:Bank:Yucho`,
      MESSAGES.en.journal.formNotOneEntry,
    ],
    [
      "フォームに欄の無い価格",
      TRIP.replace("50000 JPY", "50000 JPY @ 1 USD"),
      MESSAGES.en.journal.formUnavailable,
    ],
  ])("%sがあるテキストは、理由を出してテキストのまま残す", async (_, text, reason) => {
    await openJournal(DETAILED);

    openEntry("2026-09-12");
    switchTo("textMode");
    type(text);
    switchTo("formMode");

    const alert = await within(dialog()).findByRole("alert");
    expect(alert.textContent).toContain(reason);
    expect(editorText()).toBe(text);
  });

  it.each([
    ["価格", "2026-10-01"],
    ["原価", "2026-10-02"],
  ])("%sを書いた取引はテキストで開き、フォームは選べない", async (_, date) => {
    await openJournal(DETAILED);

    openEntry(date);

    expect(editorText()).toContain(date);
    expect(button("Form").disabled).toBe(true);
  });

  it("変更を保存せずに閉じようとすると確かめ、断れば欄はそのまま残る", async () => {
    await openJournal();

    openEntry("2025-01-27");
    fill("Amount 1", "90000");
    fireEvent.click(button("Close"));

    const confirm = screen.getAllByRole("dialog").at(-1)!;
    expect(
      within(confirm).getByText(MESSAGES.en.journal.discard),
    ).toBeTruthy();
    fireEvent.click(within(confirm).getByRole("button", { name: "Cancel" }));
    expect(field("Amount 1").value).toBe("90000");

    fireEvent.click(button("Close"));
    fireEvent.click(
      within(screen.getAllByRole("dialog").at(-1)!).getByRole("button", {
        name: MESSAGES.en.confirm.discard,
      }),
    );
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByText("90000")).toBeNull();
  });
});

describe("仕訳帳を絞り込む", () => {
  it("口座を入れると、その口座に触れた記録だけが残る", async () => {
    await openJournal();

    fireEvent.change(screen.getByLabelText("Account"), { target: { value: "Expenses:Food" } });

    await waitFor(() => {
      expect(listedTitles()).toEqual([
        "コンビニ — 昼食",
        "スーパー — 食料品",
        "Expenses:Food (JPY)",
      ]);
    });
  });

  it("口座で絞ると、展開した明細のうち当たった行に印が付く", async () => {
    await openJournal();

    fireEvent.change(screen.getByLabelText("Account"), {
      target: { value: "Expenses" },
    });
    await waitFor(() => expect(listedTitles()).toContain("スーパー — 食料品"));

    fireEvent.click(screen.getByRole("button", { name: /食料品/ }));
    const postings = [
      ...screen
        .getByRole("button", { name: /食料品/ })
        .closest("li")!
        .querySelectorAll(".posting"),
    ].map((row) => [
      row.querySelector(".cell-main")?.textContent,
      row.classList.contains("posting-match"),
    ]);

    // 当たったのは Expenses:Food の側だけ。引き落とし先は印なし
    expect(postings).toEqual([
      ["Expenses:Food", true],
      ["Assets:Bank:Yucho", false],
    ]);
  });

  it("口座で絞っていなければ、明細に印は付かない", async () => {
    await openJournal();

    fireEvent.click(screen.getByRole("button", { name: /食料品/ }));

    expect(document.querySelectorAll(".posting-match")).toHaveLength(0);
  });

  it("口座は候補から選べる (記入の欄と同じ)", async () => {
    await openJournal();

    const account = screen.getByLabelText<HTMLInputElement>("Account");
    fireEvent.change(account, { target: { value: "food" } });

    // 途中の語でも引ける (記入の欄と同じ絞り方)
    expect(
      within(screen.getByRole("listbox"))
        .getAllByRole("option")
        .map((option) => option.textContent),
    ).toEqual(["Expenses:Food"]);

    fireEvent.keyDown(account, { key: "ArrowDown" });
    fireEvent.keyDown(account, { key: "Enter" });

    expect(account.value).toBe("Expenses:Food");
    await waitFor(() => {
      expect(listedTitles()).toEqual([
        "コンビニ — 昼食",
        "スーパー — 食料品",
        "Expenses:Food (JPY)",
      ]);
    });
  });

  it("口座も、日本語は変換が確まってから絞り込む", async () => {
    await openJournal(JAPANESE_LEDGER);

    const account = screen.getByLabelText<HTMLInputElement>("Account");
    fireEvent.compositionStart(account);
    fireEvent.change(account, { target: { value: "しさん" } });
    fireEvent.change(account, { target: { value: "資産" } });

    // 変換中は入力欄に出るだけ。一覧はまだ動かない
    expect(account.value).toBe("資産");
    // open が三件と取引が二件。まだどれも落ちていない
    expect(listedTitles()).toHaveLength(5);

    fireEvent.compositionEnd(account, { target: { value: "資産:ゆうちょ" } });

    await waitFor(() => {
      expect(listedTitles()).toEqual([
        "スーパー — 食料品",
        "勤務先 — 1月分給与",
        "資産:ゆうちょ (JPY)",
      ]);
    });
  });

  it("検索語は相手先にも摘要にもタグにも当たる", async () => {
    await openJournal();

    fireEvent.change(screen.getByLabelText("Search"), { target: { value: "groceries" } });

    await waitFor(() => {
      expect(listedTitles()).toEqual(["スーパー — 食料品"]);
    });
  });

  it("日本語は変換が確まってから絞り込む (変換中の字は入力欄にそのまま出る)", async () => {
    await openJournal();

    const search = screen.getByLabelText<HTMLInputElement>("Search");
    // かな入力の途中。「しょ」「しょくり」…と変わっていくあいだは絞り込まない
    fireEvent.compositionStart(search);
    fireEvent.change(search, { target: { value: "しょく" } });
    fireEvent.change(search, { target: { value: "食料" } });

    expect(search.value).toBe("食料");
    expect(listedTitles()).toHaveLength(9);

    // Enter で確まったところで、はじめて絞り込む
    fireEvent.compositionEnd(search, { target: { value: "食料品" } });

    await waitFor(() => {
      expect(listedTitles()).toEqual(["スーパー — 食料品"]);
    });
    expect(search.value).toBe("食料品");
  });

  it("絞り込みの条件は URL に残るので、その URL を開くと同じ見え方になる", async () => {
    await openJournal(LEDGER, "/journal?account=Expenses&from=2025-02-01");

    expect(listedTitles()).toEqual(["コンビニ — 昼食"]);
    // 条件は入力欄にも復元される
    expect(screen.getByLabelText<HTMLInputElement>("Account").value).toBe(
      "Expenses",
    );
    expect(screen.getByLabelText<HTMLInputElement>("From").value).toBe(
      "2025-02-01",
    );
  });

  it("条件を消すと、また全部が並ぶ", async () => {
    await openJournal(LEDGER, "/journal?q=昼食");
    expect(listedTitles()).toEqual(["コンビニ — 昼食"]);

    fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));

    await waitFor(() => {
      expect(listedTitles()).toHaveLength(9);
    });
  });

  it("どれにも当たらない条件では、その旨が出る", async () => {
    await openJournal(LEDGER, "/journal?q=旅行");

    expect(screen.getByText(MESSAGES.en.journal.empty)).toBeTruthy();
  });
});

describe("前回の絞り込みを覚えている", () => {
  it("他の画面へ寄って戻ってきても、絞り込んだままの仕訳帳が出る", async () => {
    await openJournal();

    fireEvent.change(screen.getByLabelText("Search"), {
      target: { value: "昼食" },
    });
    await waitFor(() => {
      expect(listedTitles()).toEqual(["コンビニ — 昼食"]);
    });

    // ナビの行き先には条件が付いていないが、開くと前回の条件で出る
    fireEvent.click(screen.getByRole("link", { name: "B/S" }));
    fireEvent.click(screen.getByRole("link", { name: "Journal" }));

    await waitFor(() => {
      expect(screen.getByLabelText<HTMLInputElement>("Search").value).toBe(
        "昼食",
      );
      expect(listedTitles()).toEqual(["コンビニ — 昼食"]);
    });
  });

  it("条件を消したあとは、戻ってきても全部が並ぶ", async () => {
    await openJournal(LEDGER, "/journal?q=昼食");

    fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
    fireEvent.click(screen.getByRole("link", { name: "B/S" }));
    fireEvent.click(screen.getByRole("link", { name: "Journal" }));

    await waitFor(() => {
      expect(listedTitles()).toHaveLength(9);
    });
  });

  it("条件つきの URL で開いたときは、覚えているものより URL が勝つ", async () => {
    localStorage.setItem("boki.journal.criteria", "q=昼食");

    await openJournal(LEDGER, "/journal?q=家賃");

    expect(listedTitles()).toEqual(["大家 — 2月分家賃"]);
  });
});

describe("台帳に書いた設定が仕訳帳に効く", () => {
  const WITH_FORMAT: FileMap = {
    ...LEDGER,
    "main.beancount": `2026-09-01 custom "boki-option" "commodity_format" "1,000"
${LEDGER["main.beancount"]}`,
  };

  it("桁区切りの設定を書くと、金額が区切られて出る", async () => {
    await openJournal(WITH_FORMAT);

    const salary = screen.getByRole("button", { name: /1月分給与/ });
    expect(salary.querySelector(".cell-number")?.textContent).toBe("-320,000");
  });

  it("設定を書いていなければ、台帳のテキストのままの数字が出る", async () => {
    await openJournal();

    const salary = screen.getByRole("button", { name: /1月分給与/ });
    expect(salary.querySelector(".cell-number")?.textContent).toBe("-320000");
  });

  const WITH_DATE_FORMAT: FileMap = {
    ...LEDGER,
    "main.beancount": `2026-09-01 custom "boki-option" "date_format" "1987/6/24"
2026-09-01 custom "boki-option" "date_format_this_year" "6/24"
${LEDGER["main.beancount"]}`,
  };

  /** 日付の桁の幅として渡している字数。 */
  const dateColumns = () =>
    document
      .querySelector<HTMLElement>(".journal-table")
      ?.style.getPropertyValue("--date-columns");

  /** 日付の桁に出ている字を、並んでいる順に読み取る。 */
  const shownDates = () =>
    Array.from(
      document.querySelectorAll(".entry .cell-date, .day-head .cell-date"),
    ).map((cell) => cell.textContent ?? "");

  /**
   * 今日を決めて仕訳帳を開く。年を省くかどうかは今年かどうかで決まる。
   * 止めるのは時計 (Date) だけ。タイマーまで止めると台帳の組み立てが進まない。
   */
  const openJournalOn = async (today: string, files: FileMap) => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(`${today}T00:00:00`));
    await openJournal(files);
  };

  it("日付の書き方を書くと、その書き方で日付が出る", async () => {
    await openJournalOn("2026-09-04", WITH_DATE_FORMAT);

    // 台帳のテキストは 2025-01-27 のまま。出るときだけ見本の書き方になる
    expect(shownDates()).toContain("2025/1/27");
  });

  it("曜日を書いた見本なら、日付に曜日が添う", async () => {
    const withWeekday: FileMap = {
      ...LEDGER,
      "main.beancount": `2026-09-01 custom "boki-option" "date_format" "1987-06-24 (水)"
${LEDGER["main.beancount"]}`,
    };

    await openJournalOn("2026-09-04", withWeekday);

    // 2025-01-27 は月曜
    expect(shownDates()).toContain("2025-01-27 (月)");
  });

  it("並んでいる日付が短いあいだは、日付の桁も詰まる", async () => {
    // 2024 年の記録が一つだけ混ざった台帳。年を省く書き方で開く
    const withOlder: FileMap = {
      ...WITH_DATE_FORMAT,
      "main.beancount": `${WITH_DATE_FORMAT["main.beancount"]}
2024-12-31 * "大家" "1月分家賃"
  Expenses:Rent        85000 JPY
  Assets:Bank:Yucho
`,
    };

    await openJournalOn("2025-06-15", withOlder);

    // 2024/12/31 が並んでいるあいだは、その長さに合わせる
    expect(dateColumns()).toBe("10");

    // 今年の記録だけに絞ると、年を省いた 1/27 の長さで足りる
    fireEvent.change(screen.getByLabelText("From"), {
      target: { value: "2025-01-01" },
    });

    await waitFor(() => {
      expect(dateColumns()).toBe("4");
    });
  });

  it("今年の日付は、年を省いた書き方で出る", async () => {
    await openJournalOn("2025-06-15", WITH_DATE_FORMAT);

    expect(shownDates()).toContain("1/27");
    expect(shownDates().join(" ")).not.toContain("2025");
  });

  it("設定を書いた行そのものは、仕訳帳には並ばない", async () => {
    await openJournal(WITH_FORMAT);

    // 台帳の記録ではなくアプリの設定なので、仕訳帳には出さない
    expect(listedTitles()).not.toContain("boki-option");
    expect(screen.queryByText(/commodity_format/)).toBeNull();
  });
});

describe("種別のトグルで絞り込む", () => {
  /** いま出ている行の種別 (取引は flag) を、フラグの桁から読み取る。 */
  const shownKinds = () =>
    screen
      .getAllByRole("listitem")
      .filter((item) => item.classList.contains("entry"))
      .map((item) => item.getAttribute("data-kind") ?? "");

  it("Txn を切ると取引が消え、もう一度押すと戻る", async () => {
    await openJournal();
    expect(shownKinds()).toContain("*");

    fireEvent.click(screen.getByRole("button", { name: "Txn" }));

    await waitFor(() => {
      expect(shownKinds()).not.toContain("*");
    });
    // 取引以外はそのまま残る
    expect(shownKinds()).toContain("open");

    fireEvent.click(screen.getByRole("button", { name: "Txn" }));

    await waitFor(() => {
      expect(shownKinds()).toContain("*");
    });
  });

  it("! だけを切ると、未確定の取引だけが消える", async () => {
    await openJournal();

    fireEvent.click(screen.getByRole("button", { name: "!" }));

    await waitFor(() => {
      expect(shownKinds()).not.toContain("!");
    });
    expect(shownKinds()).toContain("*");
  });

  it("切ってある種別は、URL に残るので開き直しても同じ見え方になる", async () => {
    await openJournal(LEDGER, "/journal?hide=open,balance");

    expect(shownKinds()).not.toContain("open");
    expect(shownKinds()).not.toContain("balance");
    expect(shownKinds()).toContain("*");
    // ボタン自身も切れた状態で出る
    expect(
      screen.getByRole("button", { name: "Open" }).getAttribute("aria-pressed"),
    ).toBe("false");
    expect(
      screen.getByRole("button", { name: "Txn" }).getAttribute("aria-pressed"),
    ).toBe("true");
  });

  it("条件を消しても、切ってある種別はそのまま", async () => {
    await openJournal(LEDGER, "/journal?hide=txn&from=2025-02-01");
    expect(shownKinds()).not.toContain("*");

    fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));

    // 日付の絞り込みは消えて 2 月より前も出るが、切ってある取引は出ないまま
    await waitFor(() => {
      expect(shownKinds()).toContain("open");
    });
    expect(shownKinds()).not.toContain("*");
    expect(
      screen.getByRole("button", { name: "Txn" }).getAttribute("aria-pressed"),
    ).toBe("false");
  });
});

describe("表示形式の切り替えと日付グループ", () => {
  /** 日付の見出しを、出ている順に「日付」と「その日の合計」で読み取る。 */
  const days = () =>
    Array.from(document.querySelectorAll(".day-head")).map((head) => [
      head.querySelector(".cell-date")?.textContent ?? "",
      head.querySelector(".cell-number")?.textContent ?? "",
      head.querySelector(".cell-currency")?.textContent ?? "",
    ]);

  /** 表示形式を選ぶ。 */
  const selectView = (value: string) =>
    fireEvent.change(screen.getByLabelText(MESSAGES.en.journal.view), {
      target: { value },
    });

  it("4つの表示形式をプルダウンから選べる（既定は摘要優先・日別）", async () => {
    await openJournal();

    const select = screen.getByLabelText<HTMLSelectElement>(
      MESSAGES.en.journal.view,
    );
    expect([...select.options].map((option) => option.text)).toEqual([
      MESSAGES.en.journal.views.description,
      MESSAGES.en.journal.views.descriptionByDay,
      MESSAGES.en.journal.views.amount,
      MESSAGES.en.journal.views.amountCompact,
    ]);
    expect(select.value).toBe("description-by-day");

    selectView("description");

    await waitFor(() => {
      expect(select.value).toBe("description");
    });
  });

  it("金額優先（日付省略）では、同じ日付の2件目以降の日付表示を省く", async () => {
    await openJournal();
    selectView("amount-compact");

    await waitFor(() => {
      const dates = Array.from(
        document.querySelectorAll(".entry > .row .cell-date"),
      ).map((cell) => cell.textContent ?? "");
      // 2025-01-01 の open 4件は先頭1件だけ日付が出る
      expect(dates).toEqual([
        "2025-02-10",
        "2025-02-03",
        "2025-01-28",
        "2025-01-27",
        "2025-01-25",
        "2025-01-01",
        "",
        "",
        "",
      ]);
    });
  });

  it("既定の摘要優先（日別）では日付ごとにまとまり、その日の取引の合計が見出しに出る", async () => {
    await openJournal();

    expect(days()).toEqual([
      // 残高の表明だけの日。取引が無いので合計は出ない
      ["2025-02-10", "", ""],
      ["2025-02-03", "780", "JPY"],
      ["2025-01-28", "4200", "JPY"],
      ["2025-01-27", "85000", "JPY"],
      ["2025-01-25", "-320000", "JPY"],
      ["2025-01-01", "", ""],
    ]);
    // 並ぶ仕訳そのものは、フラット表示と変わらない
    expect(listedTitles()).toHaveLength(9);

    selectView("description");
    await waitFor(() => {
      expect(days()).toEqual([]);
    });
  });

  it("まとめても、記入は編集ボタンから台帳で開ける", async () => {
    await openJournal();
    selectView("description-by-day");
    await waitFor(() => {
      expect(days()).not.toEqual([]);
    });

    openEntry("2025-01-27");
    switchTo("textMode");

    expect(entryEditor().state.doc.toString()).toBe(
      `2025-01-27 * "大家" "2月分家賃"
  Expenses:Rent        85000 JPY
  Assets:Bank:Yucho`,
    );
  });

  it("日付の見出しを押すと、その日を畳める", async () => {
    await openJournal();
    selectView("description-by-day");
    await waitFor(() => {
      expect(days()).not.toEqual([]);
    });

    // 口座を開いた四つの記録がまとまっている日を畳む
    fireEvent.click(screen.getByRole("button", { name: "2025-01-01" }));

    await waitFor(() => {
      expect(listedTitles()).toHaveLength(5);
    });
    // 見出しは残り、畳んでいることが摘要の桁の印で分かる
    expect(days()).toHaveLength(6);
    expect(
      screen.getByRole("button", { name: "2025-01-01 …" }).textContent,
    ).toContain("…");

    fireEvent.click(screen.getByRole("button", { name: "2025-01-01 …" }));

    await waitFor(() => {
      expect(listedTitles()).toHaveLength(9);
    });
  });

  it("表示形式は絞り込みではないので、条件を消しても残る（旧 group=day URL 互換）", async () => {
    await openJournal(LEDGER, "/journal?group=day&q=昼食");
    expect(days()).toEqual([["2025-02-03", "780", "JPY"]]);

    fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));

    await waitFor(() => {
      expect(listedTitles()).toHaveLength(9);
    });
    expect(days()).toHaveLength(6);
  });

  it("スマホ幅では既定で摘要優先（日別）になり、金額優先へ切り替えてフラット表示に戻せる", async () => {
    narrowScreen();
    await openJournal();

    expect(days()).toHaveLength(6);

    selectView("amount");

    await waitFor(() => {
      expect(days()).toEqual([]);
    });
    expect(listedTitles()).toHaveLength(9);
  });
});

describe("台帳の誤りを見る", () => {
  const BROKEN: FileMap = {
    "main.beancount": `2025-01-01 open Assets:Bank:Yucho JPY
2025-01-01 open Expenses:Food JPY

2025-01-28 * "スーパー" "食料品"
  Expenses:Food         4200 JPY
  Assets:Bank:Yucho    -4000 JPY
`,
  };

  it("誤りのある台帳でも仕訳帳は描け、件数が知らされる", async () => {
    await openJournal(BROKEN);

    expect(listedTitles()).toContain("スーパー — 食料品");

    fireEvent.click(screen.getByRole("link", { name: /Errors/ }));

    expect(screen.getByText(/main\.beancount:4/)).toBeTruthy();
    expect(screen.getAllByRole("listitem")).toHaveLength(1);
  });

  it("誤りがなければ、その旨が出る", async () => {
    await openJournal();

    fireEvent.click(screen.getByRole("link", { name: "Errors" }));

    expect(screen.getByText(MESSAGES.en.errors.none)).toBeTruthy();
  });

  it("同じ買い物を二度書いていたら、重複の候補として二件の場所が出る", async () => {
    await openJournal({
      ...LEDGER,
      "main.beancount": LEDGER["main.beancount"]
        .replace(
          "2025-02-10 balance",
          `2025-01-28 * "スーパー" "食料品を買った"
  Expenses:Food         4200 JPY
  Assets:Bank:Yucho

2025-02-10 balance`,
        )
        // 増えた 4200 の分だけ、残高の確認も合わせる (誤りは出さない)
        .replace("230020 JPY", "225820 JPY"),
    });

    fireEvent.click(screen.getByRole("link", { name: "Errors" }));

    // 台帳としては正しいので、誤りは無いまま
    expect(screen.getByText(MESSAGES.en.errors.none)).toBeTruthy();

    // 見比べられるよう、先に書いたほうと後から書いたほうの両方を出す
    const candidate = screen.getByRole("listitem");
    expect(within(candidate).getByText(/食料品$/)).toBeTruthy();
    expect(within(candidate).getByText(/食料品を買った/)).toBeTruthy();
    expect(within(candidate).getByText("main.beancount:14")).toBeTruthy();
    expect(within(candidate).getByText("main.beancount:22")).toBeTruthy();
  });
});
