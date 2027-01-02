import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { describe, expect, it } from "vitest";

import { App } from "../App";
import { LedgerProvider } from "../ledger/LedgerProvider";
import type { FileMap } from "../ledger/rustledger";
import { openTestLedger } from "../test/ledgerHarness";
import { narrowScreen, wideScreen } from "../test/viewport";

/**
 * スマホの記入。金額を先に打ち、あとで勘定科目を選ぶ。
 *
 * 端末を片手で持って店先で打つときに分かっているのは金額なので、それを最初に、
 * テンキーで打つ。詳細のフォーム (PC と同じもの) にはいつでも移れて、打った
 * 金額はそのまま持っていく。
 */

const LEDGER: FileMap = {
  "main.beancount": `option "title" "家計簿"
option "operating_currency" "JPY"

1999-01-01 custom "boki-option" "language" "ja"

2026-01-01 open Assets:Cash JPY
2026-01-01 open Assets:Bank JPY
2026-01-01 open Liabilities:Card JPY
2026-01-01 open Expenses:Food JPY
2026-01-01 open Expenses:Food:Grocery JPY
2026-01-01 open Expenses:Fixed:Rent JPY
2026-01-01 open Income:Salary JPY

2026-01-05 * "食堂" "昼食"
  Expenses:Food   800 JPY
  Assets:Cash
`,
};

/** いまの URL。記入がどちらの方式で開いているかは、ここに出る。 */
function CurrentUrl() {
  const location = useLocation();
  return <p>{`${location.pathname}${location.search}`}</p>;
}

async function openEntry(
  entry: string | { pathname: string; state: unknown } = "/new",
  files: FileMap = LEDGER,
) {
  render(
    <MemoryRouter initialEntries={[entry]}>
      <LedgerProvider
        open={() => openTestLedger({ files, entryPoint: "main.beancount" })}
      >
        <App />
        <CurrentUrl />
      </LedgerProvider>
    </MemoryRouter>,
  );
  await screen.findByRole("link", { name: "仕訳帳" });
}

/** テンキーを順に押す。 */
function press(...keys: string[]) {
  for (const key of keys) {
    fireEvent.click(screen.getByRole("button", { name: key }));
  }
}

/** いま出ている金額。 */
function amount(): string {
  return screen.getByRole("status").textContent ?? "";
}

/** 勘定科目や口座を、その行を押して下半分の一覧から選ぶ。 */
function choose(label: string, account: string) {
  fireEvent.click(screen.getByRole("button", { name: new RegExp(`^${label}`) }));
  // 一覧は分類ごとに分かれていて、根は見出しに出ている
  fireEvent.click(inSection("一覧", withoutRoot(account)));
}

/** 一覧に出る名前。根は分類の見出しになっているので、その先だけ。 */
function withoutRoot(account: string): string {
  return account.split(":").slice(1).join(":");
}

/** 下半分の一覧の、その段に並んでいる勘定科目のボタン。 */
function inSection(section: string, account: string): HTMLElement {
  return within(screen.getByRole("region", { name: section })).getByRole(
    "button",
    { name: account },
  );
}

/** その段に並んでいる勘定科目を上から。 */
function listedIn(section: string): string[] {
  return within(screen.getByRole("region", { name: section }))
    .queryAllByRole("button")
    .map((button) => button.textContent ?? "");
}

/** その行がいま出している選択。まだなら「未選択」。 */
function chosen(label: string): string {
  const row = screen.getByRole("button", { name: new RegExp(`^${label}`) });
  return row.querySelector(".value")?.textContent ?? "";
}

/** 仕訳帳から右下の `+` ボタンで簡易入力を開き直す。 */
async function reopenNew() {
  const fab = document.querySelector<HTMLButtonElement>(".action-fab");
  expect(fab).not.toBeNull();
  fireEvent.click(fab!);
  await screen.findByRole("button", { name: "7" });
}

/** 支出の記入で選ぶ二つ。上から勘定科目、出金元。 */
function chooseExpense(account: string, funding: string) {
  choose("勘定科目", account);
  choose("出金元", funding);
}

/** エディタで、そのファイルのテキストをそのまま読む。 */
async function readInEditor(path: string): Promise<string> {
  fireEvent.click(screen.getByRole("link", { name: "エディタ" }));
  fireEvent.click(await screen.findByRole("button", { name: new RegExp(path) }));
  return document.querySelector(".cm-content")?.textContent ?? "";
}

/** 詳細のフォームが出ているか。簡易には無い種別で見分ける。 */
function detailedShown(): boolean {
  return screen.queryByRole("tab", { name: "開設" }) !== null;
}

describe("どちらの記入で始まるか", () => {
  it("スマホでは、金額のテンキーから始まる", async () => {
    narrowScreen();
    await openEntry();

    expect(await screen.findByRole("button", { name: "7" })).toBeTruthy();
    expect(detailedShown()).toBe(false);
  });

  it("広い画面では、今までどおり詳細のフォームが出る", async () => {
    wideScreen();
    await openEntry();

    expect(await screen.findByRole("tab", { name: "開設" })).toBeTruthy();
  });

  it("URL で指した方式が、画面の広さより勝つ", async () => {
    narrowScreen();
    await openEntry("/new?form=full");

    expect(await screen.findByRole("tab", { name: "開設" })).toBeTruthy();
  });

  it("取り込みから来た一行は、スマホでも詳細で開く (簡易では表せない)", async () => {
    narrowScreen();
    // 取り込み画面が明細一行を持たせて記入へ送るのと同じ道
    await openEntry({
      pathname: "/new",
      state: {
        draft: {
          type: "transaction",
          date: "2026-02-01",
          flag: "*",
          payee: "スーパー",
          narration: "食料品",
          tags: [],
          links: [],
          postings: [
            { account: "Expenses:Food", amount: "1200", currency: "JPY" },
            { account: "", amount: "", currency: "" },
          ],
        },
      },
    });

    expect(await screen.findByRole("tab", { name: "開設" })).toBeTruthy();
    expect(screen.getByLabelText("取引先")).toHaveProperty("value", "スーパー");
  });
});

describe("金額を打つ", () => {
  it("押した順に金額になる", async () => {
    narrowScreen();
    await openEntry();
    await screen.findByRole("button", { name: "7" });

    press("1", "2", "00");

    expect(amount()).toContain("1200");
    expect(amount()).toContain("JPY");
  });

  it("打ち直すときは、金額をまとめて消せる", async () => {
    narrowScreen();
    await openEntry();
    await screen.findByRole("button", { name: "7" });

    // 何も打っていないうちは、消すものが無いので出ない
    expect(screen.queryByRole("button", { name: "金額をクリア" })).toBeNull();

    press("1", "2", "00");
    fireEvent.click(screen.getByRole("button", { name: "金額をクリア" }));

    expect(amount()).toContain("0");
    expect(screen.getByRole("button", { name: "次へ" })).toHaveProperty(
      "disabled",
      true,
    );
  });

  it("打つまでは次に進めない", async () => {
    narrowScreen();
    await openEntry();
    await screen.findByRole("button", { name: "7" });

    expect(screen.getByRole("button", { name: "次へ" })).toHaveProperty(
      "disabled",
      true,
    );

    press("5", "0", "0");

    expect(screen.getByRole("button", { name: "次へ" })).toHaveProperty(
      "disabled",
      false,
    );
  });

  it("支出と収入を選べる。既定は支出", async () => {
    narrowScreen();
    await openEntry();
    await screen.findByRole("button", { name: "7" });

    expect(
      screen.getByRole("button", { name: "支出" }).getAttribute("aria-pressed"),
    ).toBe("true");

    fireEvent.click(screen.getByRole("button", { name: "収入" }));

    expect(
      screen.getByRole("button", { name: "収入" }).getAttribute("aria-pressed"),
    ).toBe("true");
  });
});

describe("詳細のフォームに移る", () => {
  it("打った金額を持ったまま移り、URL も詳細になる", async () => {
    narrowScreen();
    await openEntry();
    await screen.findByRole("button", { name: "7" });

    press("1", "2", "00");
    fireEvent.click(screen.getByRole("button", { name: "+ 詳細入力" }));

    expect(detailedShown()).toBe(true);
    expect(screen.getByLabelText("金額 1")).toHaveProperty("value", "1200");
    expect(screen.getByText("/new?form=full")).toBeTruthy();
  });
});

describe("スマホで一件書く", () => {
  it("金額を打ち、科目と出金元を選んで保存すると、台帳にその取引が入る", async () => {
    narrowScreen();
    await openEntry();
    await screen.findByRole("button", { name: "7" });

    press("1", "2", "00");
    fireEvent.click(screen.getByRole("button", { name: "次へ" }));

    expect(screen.getByText("/new?step=details")).toBeTruthy();
    chooseExpense("Expenses:Food", "Assets:Cash");
    fireEvent.click(screen.getByRole("button", { name: "保存" }));

    // 書けたら仕訳帳へ移り、どこに書いたかを知らせる
    await screen.findByText("main.beancountに保存しました。");
    expect(screen.getByText("/journal")).toBeTruthy();

    expect(await readInEditor("main.beancount")).toContain(
      "Expenses:Food                 1200 JPY",
    );
  });

  it("収入では、選んだ入金先に金額が入る", async () => {
    narrowScreen();
    await openEntry();
    await screen.findByRole("button", { name: "7" });

    fireEvent.click(screen.getByRole("button", { name: "収入" }));
    press("2", "5", "0", "0", "00");
    fireEvent.click(screen.getByRole("button", { name: "次へ" }));

    choose("勘定科目", "Income:Salary");
    choose("入金先", "Assets:Bank");
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    await screen.findByText("main.beancountに保存しました。");

    const text = await readInEditor("main.beancount");
    expect(text).toContain("Assets:Bank                 250000 JPY");
    expect(text).toContain("Income:Salary");
  });

  it("残高では、向きも出金元も訊かれない", async () => {
    narrowScreen();
    await openEntry();
    await screen.findByRole("button", { name: "7" });

    fireEvent.click(screen.getByRole("tab", { name: "残高" }));
    expect(screen.queryByRole("button", { name: "支出" })).toBeNull();

    press("6", "3", "5", "0", "00");
    fireEvent.click(screen.getByRole("button", { name: "次へ" }));

    // 選ぶのは口座だけ。出金元の行は無く、選択画面にも費用の科目は挙がらない
    expect(screen.queryByRole("button", { name: /^出金元/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /^勘定科目/ }));
    expect(listedIn("一覧")).not.toContain("Food");
    fireEvent.click(inSection("一覧", "Cash"));
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    await screen.findByText("main.beancountに保存しました。");

    expect(await readInEditor("main.beancount")).toContain(
      "balance Assets:Cash 635000 JPY",
    );
  });

  it("続けて打つとき、出金元は選び直さずに済む (金額と科目だけ空く)", async () => {
    narrowScreen();
    await openEntry();
    await screen.findByRole("button", { name: "7" });

    press("1", "2", "00");
    fireEvent.click(screen.getByRole("button", { name: "次へ" }));
    chooseExpense("Expenses:Food", "Assets:Cash");
    type("取引先", "食堂");
    type("摘要", "昼食");
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    await screen.findByText("main.beancountに保存しました。");

    // 二件目。仕訳帳から簡易入力を開き直しても、前回の出金元は残っており摘要は空
    await reopenNew();
    press("8", "0", "0");
    fireEvent.click(screen.getByRole("button", { name: "次へ" }));
    expect(chosen("出金元")).toBe("Assets:Cash");
    expect(chosen("勘定科目")).toBe("未選択");
    expect(screen.getByLabelText("取引先")).toHaveProperty("value", "");
    expect(screen.getByLabelText("摘要")).toHaveProperty("value", "");

    choose("勘定科目", "Expenses:Food");
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    await screen.findByText("main.beancountに保存しました。");

    expect(await readInEditor("main.beancount")).toContain(
      "Expenses:Food                  800 JPY",
    );
  });

  it("戻ると、打った金額はそのまま残っている", async () => {
    narrowScreen();
    await openEntry();
    await screen.findByRole("button", { name: "7" });

    press("1", "2", "00");
    fireEvent.click(screen.getByRole("button", { name: "次へ" }));
    fireEvent.click(screen.getByRole("button", { name: "戻る" }));

    expect(amount()).toContain("1200");
    expect(screen.getByText("/new")).toBeTruthy();
  });
});

/** 詳細のフォームで、取引の欄を埋める。 */
function fillDetailed(entry: {
  account: string;
  amount: string;
  funding: string;
  tags?: string;
}) {
  fireEvent.change(screen.getByLabelText("勘定科目 1"), {
    target: { value: entry.account },
  });
  fireEvent.change(screen.getByLabelText("金額 1"), {
    target: { value: entry.amount },
  });
  fireEvent.change(screen.getByLabelText("通貨 1"), { target: { value: "JPY" } });
  fireEvent.change(screen.getByLabelText("勘定科目 2"), {
    target: { value: entry.funding },
  });
  if (entry.tags !== undefined) {
    fireEvent.change(screen.getByLabelText("タグ"), {
      target: { value: entry.tags },
    });
  }
}

describe("簡易と詳細を行き来する", () => {
  it("落ちるものが無ければ、そのまま簡易に戻る", async () => {
    wideScreen();
    await openEntry("/new?form=full");
    await screen.findByRole("tab", { name: "開設" });

    fillDetailed({
      account: "Expenses:Food",
      amount: "1200",
      funding: "Assets:Cash",
    });
    fireEvent.click(screen.getByRole("button", { name: "- 簡易入力" }));

    expect(await screen.findByRole("button", { name: "7" })).toBeTruthy();
    expect(amount()).toContain("1200");
    expect(screen.getByText("/new?form=simple")).toBeTruthy();

    // 選んでいた勘定科目も引き継がれている
    fireEvent.click(screen.getByRole("button", { name: "次へ" }));
    expect(chosen("勘定科目")).toBe("Expenses:Food");
  });

  it("簡易に置き場所の無い欄が打ってあれば、移る前に確かめる", async () => {
    wideScreen();
    await openEntry("/new?form=full");
    await screen.findByRole("tab", { name: "開設" });

    // タグは簡易には置き場所が無い (摘要や支払先は持っていける)
    fillDetailed({
      account: "Expenses:Food",
      amount: "1200",
      funding: "Assets:Cash",
      tags: "groceries",
    });
    fireEvent.click(screen.getByRole("button", { name: "- 簡易入力" }));

    await screen.findByText(
      "簡易モードで失われる項目が入力されています。切り替えますか？",
    );
    // 詳細のままでいることもできる
    fireEvent.click(screen.getByRole("button", { name: "キャンセル" }));
    expect(detailedShown()).toBe(true);
    expect(screen.getByLabelText("タグ")).toHaveProperty("value", "groceries");

    fireEvent.click(screen.getByRole("button", { name: "- 簡易入力" }));
    fireEvent.click(await screen.findByRole("button", { name: "切り替える" }));

    // タグは落ちるが、金額と勘定科目は持っていける
    expect(await screen.findByRole("button", { name: "7" })).toBeTruthy();
    expect(amount()).toContain("1200");
  });
});

describe("金額の見え方", () => {
  /** 桁区切りを `1,000` と決めてある台帳。仕訳帳もこの形で出る。 */
  const GROUPED: FileMap = {
    "main.beancount": `${LEDGER["main.beancount"]}
2026-01-01 custom "boki-option" "commodity_format" "1,000"
`,
  };

  it("台帳が桁区切りを決めていれば、打っている金額もその形で出る", async () => {
    narrowScreen();
    await openEntry("/new", GROUPED);
    await screen.findByRole("button", { name: "7" });

    press("1", "2", "3", "4", "5", "6");

    expect(amount()).toContain("123,456");
  });
});

describe("金額の段でそのまま計算する", () => {
  it("足し合わせた式は、= で一つの金額になってから次へ進む", async () => {
    narrowScreen();
    await openEntry();
    await screen.findByRole("button", { name: "7" });

    // レシート二枚ぶんを、電卓を出さずに足す
    press("1", "2", "00", "+", "3", "00");
    expect(amount()).toContain("1200+300");

    // 式を打っているあいだ、次へは = になっている
    expect(screen.queryByRole("button", { name: "次へ" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "計算する" }));

    // 畳んだ結果を見てから、同じ場所を押して次の段へ
    expect(amount()).toContain("1500");
    fireEvent.click(screen.getByRole("button", { name: "次へ" }));

    expect(screen.getByText("1500")).toBeTruthy();
    chooseExpense("Expenses:Food", "Assets:Cash");
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    await screen.findByText("main.beancountに保存しました。");

    expect(await readInEditor("main.beancount")).toContain(
      "Expenses:Food                 1500 JPY",
    );
  });

  it("割り勘は割り算で出せる", async () => {
    narrowScreen();
    await openEntry();
    await screen.findByRole("button", { name: "7" });

    press("1", "2", "00", "÷", "3");
    fireEvent.click(screen.getByRole("button", { name: "計算する" }));
    fireEvent.click(screen.getByRole("button", { name: "次へ" }));

    expect(screen.getByText("400")).toBeTruthy();
  });
});

describe("通貨を打ち替える", () => {
  it("金額の脇の通貨を押すと打ち替えられ、その通貨で書かれる", async () => {
    narrowScreen();
    await openEntry();
    await screen.findByRole("button", { name: "7" });

    // 既定は台帳の通貨
    expect(screen.getByRole("button", { name: "通貨" }).textContent).toBe("JPY");

    fireEvent.click(screen.getByRole("button", { name: "通貨" }));
    fireEvent.change(screen.getByLabelText("通貨"), { target: { value: "USD" } });
    fireEvent.blur(screen.getByLabelText("通貨"));

    press("1", "2");
    fireEvent.click(screen.getByRole("button", { name: "次へ" }));
    chooseExpense("Expenses:Food", "Assets:Cash");
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    await screen.findByText("main.beancountに保存しました。");

    expect(await readInEditor("main.beancount")).toContain(
      "Expenses:Food                   12 USD",
    );
  });
});

/** 金額を打って、詳細の段まで進む。この端末ではまだ何も書いていない。 */
async function openDetails(files: FileMap = LEDGER) {
  localStorage.clear();
  narrowScreen();
  await openEntry("/new", files);
  await screen.findByRole("button", { name: "7" });
  press("8", "00");
  fireEvent.click(screen.getByRole("button", { name: "次へ" }));
}

/** いま選んでいる欄の見出し。確認の欄の中で、枠の付いている一行。 */
function focusedField(): string {
  const rows = document.querySelectorAll('.simple-row[data-focused="true"]');
  expect(rows).toHaveLength(1);
  return rows[0].querySelector(".label")?.textContent ?? "";
}

/** 下半分に出ている一覧から選ぶ。行を押し直さず、進んだ先でそのまま押す。 */
function pick(account: string) {
  fireEvent.click(inSection("一覧", account));
}

function enter(label: string) {
  fireEvent.keyDown(screen.getByLabelText(label), { key: "Enter" });
}

function type(label: string, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}

function saveButton(): HTMLButtonElement {
  return screen.getByRole<HTMLButtonElement>("button", { name: "保存" });
}

/** 何も打っていないときに出る、取引先の候補。 */
function payeeChips(): string[] {
  return within(screen.getByRole("group", { name: "取引先の候補" }))
    .getAllByRole("button")
    .map((chip) => chip.textContent ?? "");
}

/** 打った字に当てはまる取引先の一覧。 */
function payeeMatches(): string[] {
  return screen.queryAllByRole("option").map((each) => each.textContent ?? "");
}

describe("詳細の段は、決まった順に進む", () => {
  it("勘定科目 → 出金元 → 取引先 → 摘要と進み、最後の Enter で保存される", async () => {
    await openDetails();

    // 入った直後は勘定科目。行を押さなくても、下半分に一覧が出ている
    expect(focusedField()).toBe("勘定科目");
    expect(screen.getByText("勘定科目を選択")).toBeTruthy();
    pick("Grocery");

    expect(focusedField()).toBe("出金元");
    expect(saveButton().disabled).toBe(true);
    pick("Card");

    // キーボードが開くよう、押したその場で入力欄に焦点が移る
    expect(focusedField()).toBe("取引先");
    expect(document.activeElement).toBe(screen.getByLabelText("取引先"));
    expect(saveButton().disabled).toBe(false);
    type("取引先", "スーパー");
    enter("取引先");

    expect(focusedField()).toBe("摘要");
    expect(document.activeElement).toBe(screen.getByLabelText("摘要"));
    type("摘要", "食料品");
    enter("摘要");

    await screen.findByText("main.beancountに保存しました。");
    const text = await readInEditor("main.beancount");
    expect(text).toContain('* "スーパー" "食料品"');
    expect(text).toContain("Expenses:Food:Grocery");
    expect(text).toContain("Liabilities:Card");
  });

  it("二件目で出金元が前回のまま埋まっていても、飛ばさずに止まる", async () => {
    await openDetails();
    pick("Food");
    pick("Cash");
    fireEvent.click(saveButton());
    await screen.findByText("main.beancountに保存しました。");

    await reopenNew();
    press("5", "00");
    fireEvent.click(screen.getByRole("button", { name: "次へ" }));
    expect(focusedField()).toBe("勘定科目");
    pick("Rent");

    expect(focusedField()).toBe("出金元");
    expect(chosen("出金元")).toBe("Assets:Cash");
    // 前回の口座には印が付いていて、同じものを押しても先へ進む
    expect(inSection("一覧", "Cash").getAttribute("aria-current")).toBe("true");
    pick("Cash");
    expect(document.activeElement).toBe(screen.getByLabelText("取引先"));
  });

  it("取引先も摘要も空のまま、Enter を二度押すだけで保存できる", async () => {
    await openDetails();
    pick("Food");
    pick("Bank");
    enter("取引先");
    enter("摘要");

    await screen.findByText("main.beancountに保存しました。");
    expect(await readInEditor("main.beancount")).toContain("Assets:Bank");
  });

  it("口座を選び終えたら、取引先と摘要を待たずに操作バーから保存できる", async () => {
    await openDetails();
    expect(saveButton().disabled).toBe(true);
    pick("Food");
    pick("Cash");
    fireEvent.click(saveButton());

    await screen.findByText("main.beancountに保存しました。");
  });

  it("収入では、勘定科目の次に入金先で止まる", async () => {
    localStorage.clear();
    narrowScreen();
    await openEntry();
    await screen.findByRole("button", { name: "7" });
    fireEvent.click(screen.getByRole("button", { name: "収入" }));
    press("5", "00");
    fireEvent.click(screen.getByRole("button", { name: "次へ" }));

    pick("Salary");

    expect(focusedField()).toBe("入金先");
  });

  it("残高では口座の一行だけが出て、選べばそのまま保存できる", async () => {
    localStorage.clear();
    narrowScreen();
    await openEntry();
    await screen.findByRole("button", { name: "7" });
    fireEvent.click(screen.getByRole("tab", { name: "残高" }));
    press("5", "00");
    fireEvent.click(screen.getByRole("button", { name: "次へ" }));

    expect(screen.queryByLabelText("取引先")).toBeNull();
    expect(screen.queryByLabelText("摘要")).toBeNull();
    pick("Cash");

    expect(focusedField()).toBe("勘定科目");
    expect(chosen("勘定科目")).toBe("Assets:Cash");
    expect(saveButton().disabled).toBe(false);
  });

  it("必須の欄を飛ばして摘要で Enter を押すと、保存せずにその欄へ戻る", async () => {
    await openDetails();
    fireEvent.focus(screen.getByLabelText("摘要"));
    enter("摘要");
    expect(focusedField()).toBe("勘定科目");

    pick("Food");
    fireEvent.focus(screen.getByLabelText("摘要"));
    enter("摘要");
    expect(focusedField()).toBe("出金元");
    expect(screen.getByText("/new?step=details")).toBeTruthy();
  });

  it("支出の勘定科目に資産・負債や同一口座を選んで、チャージや引き落としを書ける", async () => {
    await openDetails();
    // 現金 → 銀行
    pick("Bank");
    pick("Cash");
    fireEvent.click(saveButton());
    await screen.findByText("main.beancountに保存しました。");

    // 同一口座どうしも書ける
    await reopenNew();
    press("1", "00");
    fireEvent.click(screen.getByRole("button", { name: "次へ" }));
    pick("Card");
    pick("Card");
    fireEvent.click(saveButton());
    await screen.findByText("main.beancountに保存しました。");

    const text = await readInEditor("main.beancount");
    expect(text).toMatch(/Assets:Bank +800 JPY/);
    expect(text).toMatch(/Liabilities:Card +100 JPY/);
  });
});

describe("上半分でいつでも確かめて直せる", () => {
  it("金額・日付と四つの欄が、選んでいる欄によらず常に並んでいる", async () => {
    await openDetails();

    const rows = () =>
      [...document.querySelectorAll(".simple-confirm .label")].map(
        (label) => label.textContent,
      );
    const expected = ["勘定科目", "出金元", "取引先", "摘要"];
    expect(rows()).toEqual(expected);
    expect(screen.getByText("800")).toBeTruthy();
    expect(screen.getByLabelText("日付")).toBeTruthy();

    pick("Food");
    pick("Cash");
    expect(rows()).toEqual(expected);
    expect(chosen("勘定科目")).toBe("Expenses:Food");
    expect(chosen("出金元")).toBe("Assets:Cash");
  });

  it("金額を押すと金額の段に戻り、打ち直して続けられる", async () => {
    await openDetails();
    pick("Food");
    fireEvent.click(screen.getByRole("button", { name: /^金額を編集/ }));

    expect(screen.getByText("/new")).toBeTruthy();
    expect(amount()).toContain("800");
    press("1文字削除");
    fireEvent.click(screen.getByRole("button", { name: "次へ" }));

    expect(screen.getByText("80")).toBeTruthy();
    // 選んだ科目は残っているが、進み方はいつも勘定科目から
    expect(chosen("勘定科目")).toBe("Expenses:Food");
    expect(focusedField()).toBe("勘定科目");
  });

  it("先へ進んだあとでも、行を押せばその欄を選び直せる", async () => {
    await openDetails();
    pick("Food");
    pick("Cash");
    fireEvent.click(screen.getByRole("button", { name: /^勘定科目/ }));

    expect(focusedField()).toBe("勘定科目");
    // 入力欄から焦点が外れ、キーボードが閉じる
    expect(document.activeElement).not.toBe(screen.getByLabelText("取引先"));
    pick("Rent");
    expect(chosen("勘定科目")).toBe("Expenses:Fixed:Rent");
  });

  it("この段からも詳細入力に移れる", async () => {
    await openDetails();
    fireEvent.click(screen.getByRole("button", { name: "+ 詳細入力" }));

    expect(detailedShown()).toBe(true);
    expect(screen.getByLabelText("金額 1")).toHaveProperty("value", "800");
  });
});

describe("日本語入力の変換中", () => {
  it("取引先の変換を確定する Enter では、摘要へ進まない", async () => {
    await openDetails();
    pick("Food");
    pick("Cash");
    const payee = screen.getByLabelText("取引先");

    fireEvent.compositionStart(payee);
    type("取引先", "スーパー");
    enter("取引先");
    expect(focusedField()).toBe("取引先");

    // Safari は確定の Enter を、変換が終わった後に keyCode 229 で届ける
    fireEvent.compositionEnd(payee);
    fireEvent.keyDown(payee, { key: "Enter", keyCode: 229 });
    expect(focusedField()).toBe("取引先");

    enter("取引先");
    expect(focusedField()).toBe("摘要");
    expect(payee).toHaveProperty("value", "スーパー");
  });

  it("摘要の変換を確定する Enter では、保存されない", async () => {
    await openDetails();
    pick("Food");
    pick("Cash");
    enter("取引先");
    const narration = screen.getByLabelText("摘要");

    fireEvent.compositionStart(narration);
    type("摘要", "昼食");
    enter("摘要");
    fireEvent.compositionEnd(narration);
    fireEvent.keyDown(narration, { key: "Enter", keyCode: 229 });
    expect(screen.queryByRole("button", { name: "保存中…" })).toBeNull();
    expect(screen.getByText("/new?step=details")).toBeTruthy();

    enter("摘要");
    await screen.findByText("main.beancountに保存しました。");
  });

  it("変換を確定しないまま保存を押しても、見えている字が書かれる", async () => {
    await openDetails();
    pick("Food");
    pick("Cash");
    fireEvent.compositionStart(screen.getByLabelText("取引先"));
    type("取引先", "パン屋");
    fireEvent.click(saveButton());

    await screen.findByText("main.beancountに保存しました。");
    expect(await readInEditor("main.beancount")).toContain('"パン屋"');
  });
});

/** その科目と取引先で払った取引。取引先が無ければ摘要だけを書く。 */
function paid(date: string, payee?: string, account = "Expenses:Food"): string {
  const head = payee === undefined ? `"現金払い"` : `"${payee}" "買い物"`;
  return `${date} * ${head}\n  ${account}   100 JPY\n  Assets:Cash\n`;
}

function ledgerWith(...entries: string[]): FileMap {
  return {
    "main.beancount": [LEDGER["main.beancount"], ...entries].join("\n"),
  };
}

describe("取引先の候補", () => {
  it("選んだ勘定科目で払った相手が先に出て、押すと摘要へ進む", async () => {
    await openDetails(
      ledgerWith(
        paid("2026-01-10", "大家", "Expenses:Fixed:Rent"),
        paid("2026-01-12", "書店"),
        paid("2026-01-13", "花屋"),
      ),
    );
    pick("Rent");
    pick("Cash");

    // 大家はいちばん古いが、家賃の相手なので先頭。残りは台帳全体の新しい順
    expect(payeeChips()).toEqual(["大家", "花屋", "書店", "食堂"]);
    fireEvent.click(screen.getByRole("button", { name: "大家" }));

    expect(screen.getByLabelText("取引先")).toHaveProperty("value", "大家");
    expect(document.activeElement).toBe(screen.getByLabelText("摘要"));
    expect(focusedField()).toBe("摘要");
  });

  it("新しい順に重複なく6件まで出て、先の日付の見込みは数えない", async () => {
    await openDetails(
      ledgerWith(
        paid("2026-01-10", "薬局"),
        paid("2026-01-12", "書店"),
        paid("2026-01-11", "八百屋"),
        paid("2026-01-13"),
        paid("2026-01-14", "薬局"),
        paid("2026-01-15", "花屋"),
        paid("2026-01-16", "駅"),
        paid("2026-01-17", "パン屋"),
        paid("2999-01-01", "来年の旅館"),
      ),
    );
    pick("Food");
    pick("Cash");

    expect(payeeChips()).toEqual([
      "パン屋",
      "駅",
      "花屋",
      "薬局",
      "書店",
      "八百屋",
    ]);
  });

  it("打つと当てはまる取引先だけになり、押すと決まって摘要へ進む", async () => {
    await openDetails(
      ledgerWith(paid("2026-01-10", "駅前書店"), paid("2026-01-12", "花屋")),
    );
    pick("Food");
    pick("Cash");
    type("取引先", "書店");

    expect(screen.queryByRole("group", { name: "取引先の候補" })).toBeNull();
    expect(payeeMatches()).toEqual(["駅前書店"]);
    fireEvent.click(screen.getByRole("option", { name: "駅前書店" }));

    expect(screen.getByLabelText("取引先")).toHaveProperty("value", "駅前書店");
    expect(document.activeElement).toBe(screen.getByLabelText("摘要"));
  });

  it("矢印キーで指した候補は Enter で決まり、指していなければ打った字のまま進む", async () => {
    await openDetails(ledgerWith(paid("2026-01-10", "花屋本店")));
    pick("Food");
    pick("Cash");
    type("取引先", "花屋");
    enter("取引先");
    expect(screen.getByLabelText("取引先")).toHaveProperty("value", "花屋");
    expect(focusedField()).toBe("摘要");

    fireEvent.focus(screen.getByLabelText("取引先"));
    fireEvent.keyDown(screen.getByLabelText("取引先"), { key: "ArrowDown" });
    enter("取引先");
    expect(screen.getByLabelText("取引先")).toHaveProperty("value", "花屋本店");
    expect(focusedField()).toBe("摘要");
  });

  it("取引先を書いたことのない台帳では、候補の列ごと出ない", async () => {
    await openDetails({
      "main.beancount": LEDGER["main.beancount"].replace('"食堂" ', ""),
    });
    pick("Food");
    pick("Cash");

    expect(focusedField()).toBe("取引先");
    expect(screen.queryByRole("group", { name: "取引先の候補" })).toBeNull();
  });
});

describe("最近使用の勘定科目", () => {
  it("この端末で初めて書くときも、台帳の直近の取引で使った科目が新しい順に出る", async () => {
    await openDetails(
      ledgerWith(
        paid("2026-01-10", "大家", "Expenses:Fixed:Rent"),
        paid("2999-01-01", "見込み", "Expenses:Food:Grocery"),
      ),
    );

    // 支払元としてマイナス側に出ただけの Assets:Cash は勘定科目の最近使用に混ぜない
    expect(listedIn("最近使用")).toEqual([
      "Expenses:Fixed:Rent",
      "Expenses:Food",
    ]);

    // 出金元に出るのは、支払元として使った口座
    fireEvent.click(inSection("最近使用", "Expenses:Food"));
    expect(listedIn("最近使用")).toEqual(["Assets:Cash"]);
  });

  it("この端末で保存した科目が、台帳の実績より先に出る", async () => {
    await openDetails();
    pick("Grocery");
    pick("Card");
    fireEvent.click(saveButton());
    await screen.findByText("main.beancountに保存しました。");

    await reopenNew();
    press("5", "00");
    fireEvent.click(screen.getByRole("button", { name: "次へ" }));

    expect(listedIn("最近使用")[0]).toBe("Expenses:Food:Grocery");
    expect(listedIn("最近使用")).toContain("Expenses:Food");
  });

  it("8件まで出る", async () => {
    const names = ["A1", "B2", "C3", "D4", "E5", "F6", "G7", "H8", "I9"];
    await openDetails(
      ledgerWith(
        ...names.map((name) => `2026-01-01 open Expenses:${name} JPY`),
        ...names.map((name) => paid("2026-01-10", "店", `Expenses:${name}`)),
      ),
    );

    expect(listedIn("最近使用")).toHaveLength(8);
  });

  it("端末にも台帳にも実績が無ければ、そう出る", async () => {
    const [opened] = LEDGER["main.beancount"].split("2026-01-05");
    await openDetails({ "main.beancount": opened });

    expect(screen.getByText("最近使った勘定科目はありません。")).toBeTruthy();
  });

  it("選んだだけで保存していない科目は、並びに影響しない", async () => {
    await openDetails();
    const before = listedIn("最近使用");
    pick("Rent");
    fireEvent.click(screen.getByRole("button", { name: /^勘定科目/ }));

    expect(listedIn("最近使用")).toEqual(before);
  });
});

describe("保存した直後に元に戻す", () => {
  it("仕訳帳の上に出た知らせから元に戻すと、台帳と仕訳帳から取り消される", async () => {
    await openDetails();
    pick("Grocery");
    pick("Card");
    type("取引先", "スーパー");
    type("摘要", "食料品");
    fireEvent.click(saveButton());
    await screen.findByText("main.beancountに保存しました。");
    expect(screen.getByText("/journal")).toBeTruthy();

    fireEvent.click(await screen.findByRole("button", { name: "元に戻す" }));
    await waitFor(() =>
      expect(screen.queryByText("main.beancountに保存しました。")).toBeNull(),
    );
    expect(screen.queryByRole("button", { name: "元に戻す" })).toBeNull();

    expect(await readInEditor("main.beancount")).not.toContain("スーパー");
  });

  it("別の画面へ移って戻ると、保存の知らせは消えている", async () => {
    await openDetails();
    pick("Food");
    pick("Cash");
    fireEvent.click(saveButton());
    await screen.findByRole("button", { name: "元に戻す" });

    fireEvent.click(screen.getByRole("link", { name: "エディタ" }));
    fireEvent.click(screen.getByRole("link", { name: "仕訳帳" }));

    expect(screen.queryByRole("button", { name: "元に戻す" })).toBeNull();
  });
});

describe("選択が別の画面だったころの URL", () => {
  it.each([
    ["/new?step=account", "勘定科目"],
    ["/new?step=funding", "出金元"],
  ])("%s は、%sを選んだ詳細の段として開く", async (url, label) => {
    narrowScreen();
    await openEntry(url);
    await screen.findByRole("region", { name: "一覧" });

    expect(focusedField()).toBe(label);
    expect(screen.getByLabelText("摘要")).toBeTruthy();
  });
});

describe("一覧の並び", () => {
  it("根 (資産・負債…) を頭に、その下がぶら下がる", async () => {
    narrowScreen();
    await openEntry();
    await screen.findByRole("button", { name: "7" });

    press("1", "2", "00");
    fireEvent.click(screen.getByRole("button", { name: "次へ" }));
    // 出金元は財布も口座もカードも選べるので、根が二つ出る
    fireEvent.click(screen.getByRole("button", { name: /^出金元/ }));

    const list = within(screen.getByRole("region", { name: "一覧" }));
    const roots = [
      ...document.querySelectorAll(".account-picker .account-tree > li"),
    ].map((item) => item.firstElementChild?.textContent);
    expect(roots).toEqual(["Assets", "Liabilities"]);

    // 根そのものは台帳に open していないので選べない
    expect(list.getByText("Assets").tagName).toBe("P");
    // その下に、口座がぶら下がる
    const [assets] = document.querySelectorAll(".account-tree > li");
    expect(
      [...assets.querySelectorAll("ul button")].map((b) => b.textContent),
    ).toEqual(["Bank", "Cash"]);
  });
});

describe("一覧の親子", () => {
  it("親の下に子が字下げで並び、末尾の区分だけが出る", async () => {
    narrowScreen();
    await openEntry();
    await screen.findByRole("button", { name: "7" });

    press("1", "2", "00");
    fireEvent.click(screen.getByRole("button", { name: "次へ" }));
    fireEvent.click(screen.getByRole("button", { name: /^勘定科目/ }));

    // 費用の下は Fixed (台帳に無いので選べない) と Food
    const list = within(screen.getByRole("region", { name: "一覧" }));
    expect(list.getByText("Fixed").tagName).toBe("P");
    expect(list.getByRole("button", { name: "Rent" })).toBeTruthy();
    expect(list.getByRole("button", { name: "Grocery" })).toBeTruthy();

    // 子は親の中に入っている (字下げの元になる入れ子)
    const food = list.getByRole("button", { name: "Food" }).closest("li");
    expect(
      [...(food?.querySelectorAll("ul button") ?? [])].map((b) => b.textContent),
    ).toEqual(["Grocery"]);
  });

  it("子を選ぶと、台帳には完全な勘定科目が書かれる", async () => {
    narrowScreen();
    await openEntry();
    await screen.findByRole("button", { name: "7" });

    press("4", "2", "00");
    fireEvent.click(screen.getByRole("button", { name: "次へ" }));
    fireEvent.click(screen.getByRole("button", { name: /^勘定科目/ }));
    fireEvent.click(inSection("一覧", "Grocery"));
    choose("出金元", "Assets:Cash");
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    await screen.findByText("main.beancountに保存しました。");

    expect(await readInEditor("main.beancount")).toContain(
      "Expenses:Food:Grocery",
    );
  });
});
