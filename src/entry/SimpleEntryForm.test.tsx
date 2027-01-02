import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { MemoryRouter, useLocation, useNavigate } from "react-router-dom";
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

/** いまの URL と、端末の「戻る」操作を模すボタン。 */
function CurrentUrl() {
  const location = useLocation();
  const navigate = useNavigate();
  return (
    <>
      <p>{`${location.pathname}${location.search}`}</p>
      <button
        type="button"
        data-testid="browser-back"
        onClick={() => void navigate(-1)}
      >
        browser-back
      </button>
    </>
  );
}

/** 端末の戻る操作 (ブラウザの履歴を一つ戻す)。 */
function pressBrowserBack() {
  fireEvent.click(screen.getByTestId("browser-back"));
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

/** その欄のパネルの「一覧」。ページに分かれていても、全ページを含む。 */
function list(section: string): HTMLElement {
  return within(screen.getByRole("region", { name: section })).getByRole(
    "group",
    { name: "一覧" },
  );
}

/** その欄の一覧に並んでいるタイル。 */
function tile(section: string, name: string): HTMLElement {
  return within(list(section)).getByRole("button", { name });
}

/** その欄の一覧に並んでいる名前を、最初のページの左上から順に。 */
function tiles(section: string): string[] {
  return within(list(section))
    .queryAllByRole("listitem")
    .map((item) => item.textContent ?? "");
}

/** その欄の「最近使用」。無ければ null。 */
function recentRail(section: string): HTMLElement | null {
  return within(screen.getByRole("region", { name: section })).queryByRole(
    "list",
    { name: "最近使用" },
  );
}

/** 「最近使用」に並んでいる名前を、左から順に。 */
function recents(section: string): string[] {
  const rail = recentRail(section);
  return rail === null
    ? []
    : within(rail)
        .getAllByRole("listitem")
        .map((item) => item.textContent ?? "");
}

function pickRecent(section: string, name: string) {
  const rail = recentRail(section);
  expect(rail).not.toBeNull();
  fireEvent.click(within(rail!).getByRole("button", { name }));
}

/** 確認の欄の行を押して、下のパネルをその欄に切り替える。 */
function pressRow(label: string) {
  fireEvent.click(screen.getByRole("button", { name: new RegExp(`^${label}`) }));
}

/** タイルのアイコンと色。 */
function iconOf(section: string, name: string): string {
  const icon = tile(section, name).querySelector<SVGElement>(".account-icon");
  return `${icon?.dataset.icon} ${icon?.dataset.color}`;
}

/**
 * 勘定科目を、根の直下から階層をたどって選ぶ。子を持つ科目そのものを選ぶときは、
 * その下の階層の先頭にある `（Food）` を押す。
 */
function pickAccount(account: string) {
  const names = account.split(":").slice(1);
  for (const name of names) fireEvent.click(tile("勘定科目", name));

  const self = screen.queryByRole("button", { name: `（${names.at(-1)}）` });
  if (self !== null) fireEvent.click(self);
}

/** 出金元 (入金先) を、その一覧から選ぶ。 */
function pickFunding(name: string, section = "出金元") {
  fireEvent.click(tile(section, name));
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
  pickAccount(account);
  pickFunding(funding);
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
    chooseExpense("Expenses:Food", "Cash");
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

    pickAccount("Income:Salary");
    pickFunding("Bank", "入金先");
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

    // 選ぶのは口座だけ。出金元の行もパネルも無く、費用の科目は並ばない
    expect(screen.queryByRole("button", { name: /^出金元/ })).toBeNull();
    expect(screen.queryByRole("region", { name: "出金元" })).toBeNull();
    expect(tiles("勘定科目")).toEqual(["Bank", "Cash", "Card"]);
    pickAccount("Assets:Cash");
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    await screen.findByText("main.beancountに保存しました。");

    expect(await readInEditor("main.beancount")).toContain(
      "balance Assets:Cash 635000 JPY",
    );
  });

  it("二件目を新しく開いたときは、出金元も勘定科目も未選択から始まる", async () => {
    narrowScreen();
    await openEntry();
    await screen.findByRole("button", { name: "7" });

    press("1", "2", "00");
    fireEvent.click(screen.getByRole("button", { name: "次へ" }));
    chooseExpense("Expenses:Food", "Cash");
    type("取引先", "食堂");
    type("摘要", "昼食");
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    await screen.findByText("main.beancountに保存しました。");

    // 二件目。仕訳帳から簡易入力を開き直すと、支払い元は初期入力されず空から始まる
    await reopenNew();
    press("8", "0", "0");
    fireEvent.click(screen.getByRole("button", { name: "次へ" }));
    expect(chosen("出金元")).toBe("未選択");
    expect(chosen("勘定科目")).toBe("未選択");
    expect(screen.getByLabelText("取引先")).toHaveProperty("value", "");
    expect(screen.getByLabelText("摘要")).toHaveProperty("value", "");

    chooseExpense("Expenses:Food", "Cash");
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
    chooseExpense("Expenses:Food", "Cash");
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
    chooseExpense("Expenses:Food", "Cash");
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

    // 入った直後は勘定科目。下半分には勘定科目のパネルだけが出ている
    expect(focusedField()).toBe("勘定科目");
    expect(screen.queryByRole("region", { name: "出金元" })).toBeNull();
    pickAccount("Expenses:Food:Grocery");

    // 選び終えると、パネルが出金元に入れ替わる
    expect(focusedField()).toBe("出金元");
    expect(screen.queryByRole("region", { name: "勘定科目" })).toBeNull();
    expect(saveButton().disabled).toBe(true);
    pickFunding("Card");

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

  it("出金元の行を押して先に選ぶと取引先へ進み、飛ばした勘定科目は行を押して選べる", async () => {
    await openDetails();
    pressRow("出金元");
    pickFunding("Cash");

    expect(document.activeElement).toBe(screen.getByLabelText("取引先"));
    expect(saveButton().disabled).toBe(true);

    pressRow("勘定科目");
    pickAccount("Expenses:Fixed:Rent");
    expect(chosen("勘定科目")).toBe("Expenses:Fixed:Rent");
    expect(chosen("出金元")).toBe("Assets:Cash");
    expect(saveButton().disabled).toBe(false);
  });

  it("出金元が選んであっても、勘定科目の次は必ず出金元で止まる", async () => {
    await openDetails();
    chooseExpense("Expenses:Food", "Cash");
    fireEvent.click(screen.getByRole("button", { name: /^金額を編集/ }));
    fireEvent.click(screen.getByRole("button", { name: "次へ" }));

    expect(focusedField()).toBe("勘定科目");
    pickAccount("Expenses:Fixed:Rent");

    expect(focusedField()).toBe("出金元");
    expect(tile("出金元", "Cash").getAttribute("aria-current")).toBe("true");
    expect(tile("出金元", "Bank").getAttribute("aria-current")).toBe("false");
    expect(chosen("出金元")).toBe("Assets:Cash");
  });

  it("取引先も摘要も空のまま、Enter を二度押すだけで保存できる", async () => {
    await openDetails();
    pickAccount("Expenses:Food");
    pickFunding("Bank");
    enter("取引先");
    enter("摘要");

    await screen.findByText("main.beancountに保存しました。");
    expect(await readInEditor("main.beancount")).toContain("Assets:Bank");
  });

  it("口座を選び終えたら、取引先と摘要を待たずに操作バーから保存できる", async () => {
    await openDetails();
    expect(saveButton().disabled).toBe(true);
    pickAccount("Expenses:Food");
    pickFunding("Cash");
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

    pickAccount("Income:Salary");

    expect(focusedField()).toBe("入金先");
    expect(tiles("入金先")).toEqual(["Bank", "Cash", "Card"]);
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
    pickAccount("Assets:Cash");

    expect(focusedField()).toBe("勘定科目");
    expect(chosen("勘定科目")).toBe("Assets:Cash");
    expect(saveButton().disabled).toBe(false);
  });

  it("必須の欄を飛ばして摘要で Enter を押すと、保存せずにその欄へ戻る", async () => {
    await openDetails();
    fireEvent.focus(screen.getByLabelText("摘要"));
    enter("摘要");
    expect(focusedField()).toBe("勘定科目");

    pickAccount("Expenses:Food");
    fireEvent.focus(screen.getByLabelText("摘要"));
    enter("摘要");
    expect(focusedField()).toBe("出金元");
    expect(screen.getByText("/new?step=details")).toBeTruthy();
  });

  it("支出の勘定科目に資産・負債や同一口座を選んで、チャージや引き落としを書ける", async () => {
    await openDetails();
    // 現金 → 銀行
    pickAccount("Assets:Bank");
    pickFunding("Cash");
    fireEvent.click(saveButton());
    await screen.findByText("main.beancountに保存しました。");

    // 同一口座どうしも書ける
    await reopenNew();
    press("1", "00");
    fireEvent.click(screen.getByRole("button", { name: "次へ" }));
    pickAccount("Liabilities:Card");
    pickFunding("Card");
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

    pickAccount("Expenses:Food");
    pickFunding("Cash");
    expect(rows()).toEqual(expected);
    expect(chosen("勘定科目")).toBe("Expenses:Food");
    expect(chosen("出金元")).toBe("Assets:Cash");
  });

  it("金額を押すと金額の段に戻り、打ち直して続けられる", async () => {
    await openDetails();
    pickAccount("Expenses:Food");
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
    pickAccount("Expenses:Food");
    pickFunding("Cash");
    fireEvent.click(screen.getByRole("button", { name: /^勘定科目/ }));

    expect(focusedField()).toBe("勘定科目");
    // 入力欄から焦点が外れ、キーボードが閉じる
    expect(document.activeElement).not.toBe(screen.getByLabelText("取引先"));
    pickAccount("Expenses:Fixed:Rent");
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
    pickAccount("Expenses:Food");
    pickFunding("Cash");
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
    pickAccount("Expenses:Food");
    pickFunding("Cash");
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
    pickAccount("Expenses:Food");
    pickFunding("Cash");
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
    pickAccount("Expenses:Fixed:Rent");
    pickFunding("Cash");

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
    pickAccount("Expenses:Food");
    pickFunding("Cash");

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
    pickAccount("Expenses:Food");
    pickFunding("Cash");
    type("取引先", "書店");

    expect(screen.queryByRole("group", { name: "取引先の候補" })).toBeNull();
    expect(payeeMatches()).toEqual(["駅前書店"]);
    fireEvent.click(screen.getByRole("option", { name: "駅前書店" }));

    expect(screen.getByLabelText("取引先")).toHaveProperty("value", "駅前書店");
    expect(document.activeElement).toBe(screen.getByLabelText("摘要"));
  });

  it("矢印キーで指した候補は Enter で決まり、指していなければ打った字のまま進む", async () => {
    await openDetails(ledgerWith(paid("2026-01-10", "花屋本店")));
    pickAccount("Expenses:Food");
    pickFunding("Cash");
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
    pickAccount("Expenses:Food");
    pickFunding("Cash");

    expect(focusedField()).toBe("取引先");
    expect(screen.queryByRole("group", { name: "取引先の候補" })).toBeNull();
  });
});

describe("勘定科目と出金元の一覧", () => {
  const SORTED: FileMap = {
    ...LEDGER,
    "accounts.json": JSON.stringify({
      version: 1,
      order: {
        Expenses: ["Expenses:Food", "Expenses:Fixed"],
        Assets: ["Assets:Cash", "Assets:Bank"],
      },
    }),
  };

  it("勘定科目は根の直下だけ、出金元は選べる口座がすべて並ぶ", async () => {
    await openDetails();

    // 支出なので費用が先、チャージや引き落としに使う資産・負債が後
    expect(tiles("勘定科目")).toEqual(["Fixed", "Food", "Bank", "Cash", "Card"]);
    pressRow("出金元");
    expect(tiles("出金元")).toEqual(["Bank", "Cash", "Card"]);
  });

  it("並びは勘定科目の表示順に従い、使ったあとも変わらない", async () => {
    await openDetails(SORTED);
    const accounts = ["Food", "Fixed", "Cash", "Bank", "Card"];
    const funding = ["Cash", "Bank", "Card"];
    expect(tiles("勘定科目")).toEqual(accounts);
    pickAccount("Expenses:Fixed:Rent");
    expect(tiles("出金元")).toEqual(funding);
    pickFunding("Card");
    fireEvent.click(saveButton());
    await screen.findByText("main.beancountに保存しました。");
    await reopenNew();
    press("5", "00");
    fireEvent.click(screen.getByRole("button", { name: "次へ" }));

    expect(tiles("勘定科目")).toEqual(accounts);
    pressRow("出金元");
    expect(tiles("出金元")).toEqual(funding);
  });

  it("子を持つ科目を押すと下の階層に移り、その科目そのものは先頭のタイルで選べる", async () => {
    await openDetails();
    fireEvent.click(tile("勘定科目", "Food"));

    // 移っただけで、まだ選んでいない
    expect(chosen("勘定科目")).toBe("未選択");
    expect(focusedField()).toBe("勘定科目");
    expect(tiles("勘定科目")).toEqual(["（Food）", "Grocery"]);

    fireEvent.click(tile("勘定科目", "（Food）"));
    expect(chosen("勘定科目")).toBe("Expenses:Food");
  });

  it("台帳で開設していない中継ぎの科目は、下の階層にも選べるタイルとして出ない", async () => {
    await openDetails();
    fireEvent.click(tile("勘定科目", "Fixed"));

    expect(tiles("勘定科目")).toEqual(["Rent"]);
  });

  it("さらに深い階層へも同じように移れて、戻る行で一つずつ戻れる", async () => {
    await openDetails(
      ledgerWith("2026-01-01 open Expenses:Food:Grocery:Organic JPY"),
    );
    fireEvent.click(tile("勘定科目", "Food"));
    fireEvent.click(tile("勘定科目", "Grocery"));
    expect(tiles("勘定科目")).toEqual(["（Grocery）", "Organic"]);

    fireEvent.click(screen.getByRole("button", { name: "Food / Groceryから戻る" }));
    expect(tiles("勘定科目")).toEqual(["（Food）", "Grocery"]);
    fireEvent.click(screen.getByRole("button", { name: "Foodから戻る" }));
    expect(tiles("勘定科目")).toContain("Fixed");
  });

  it("下の階層に入ると最近使用を隠し、戻ると再び出る", async () => {
    await openDetails();
    expect(recents("勘定科目")).toEqual(["Food"]);

    fireEvent.click(tile("勘定科目", "Food"));
    expect(recentRail("勘定科目")).toBeNull();
    expect(screen.queryByText("最近使用")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Foodから戻る" }));
    expect(recents("勘定科目")).toEqual(["Food"]);
  });

  it("端末の戻る操作で階層を一つずつ戻れ、根の直下からもう一度戻ると金額の段に戻る", async () => {
    await openDetails(
      ledgerWith("2026-01-01 open Expenses:Food:Grocery:Organic JPY"),
    );
    fireEvent.click(tile("勘定科目", "Food"));
    fireEvent.click(tile("勘定科目", "Grocery"));
    expect(tiles("勘定科目")).toEqual(["（Grocery）", "Organic"]);

    pressBrowserBack();
    expect(tiles("勘定科目")).toEqual(["（Food）", "Grocery"]);
    expect(recentRail("勘定科目")).toBeNull();

    pressBrowserBack();
    expect(tiles("勘定科目")).toContain("Fixed");
    expect(recents("勘定科目")).toEqual(["Food"]);

    pressBrowserBack();
    expect(screen.getByText("/new")).toBeTruthy();
    expect(amount()).toContain("800");
  });

  it("下の階層で科目を選んだあとに端末の戻るを押すと、階層ではなく金額の段に戻る", async () => {
    await openDetails();
    fireEvent.click(tile("勘定科目", "Food"));
    fireEvent.click(tile("勘定科目", "Grocery"));
    expect(focusedField()).toBe("出金元");
    expect(screen.getByText("/new?step=details")).toBeTruthy();

    pressBrowserBack();
    expect(screen.getByText("/new")).toBeTruthy();
  });

  it("下の階層にいるときに勘定科目の行を押すと、根の直下から選び直せる", async () => {
    await openDetails();
    fireEvent.click(tile("勘定科目", "Food"));
    expect(tiles("勘定科目")).toEqual(["（Food）", "Grocery"]);

    pressRow("勘定科目");
    expect(tiles("勘定科目")).toContain("Fixed");
  });

  it("選び直すとき、選んだ科目がどのタイルの下にあるかが印で分かる", async () => {
    await openDetails();
    pickAccount("Expenses:Food:Grocery");
    pressRow("勘定科目");

    expect(tile("勘定科目", "Food").getAttribute("aria-current")).toBe("true");
    expect(tile("勘定科目", "Fixed").getAttribute("aria-current")).toBe("false");
  });

  it("入力中に出金元の行を押すと、キーボードを閉じて出金元のパネルに戻る", async () => {
    await openDetails();
    chooseExpense("Expenses:Food", "Cash");
    expect(screen.queryByRole("region", { name: "出金元" })).toBeNull();

    pressRow("出金元");
    expect(document.activeElement).not.toBe(screen.getByLabelText("取引先"));
    pickFunding("Card");
    expect(chosen("出金元")).toBe("Liabilities:Card");
  });

  it("出金元は根を除いた階層で出し、それでも同じ名前になる科目だけ根を付ける", async () => {
    await openDetails(
      ledgerWith(
        "2026-01-01 open Assets:Yucho:Main JPY",
        "2026-01-01 open Assets:Card JPY",
        "2026-01-01 open Expenses:Card JPY",
      ),
    );

    // 根の直下の一覧でも、Card は三つの根にあるので根を付ける
    expect(tiles("勘定科目")).toContain("Expenses:Card");
    expect(tiles("勘定科目")).toContain("Liabilities:Card");
    pressRow("出金元");
    expect(tiles("出金元")).toEqual([
      "Bank",
      "Assets:Card",
      "Cash",
      "Yucho:Main",
      "Liabilities:Card",
    ]);
  });

  it("二行に収まらない名前は先頭側を省略し、末尾の区分と読み上げの名前は残す", async () => {
    await openDetails(
      ledgerWith("2026-01-01 open Assets:International-Bank:Savings-Account JPY"),
    );
    pressRow("出金元");

    const long = tile("出金元", "International-Bank:Savings-Account");
    expect(long.textContent).toMatch(/^….*Savings-Account$/);
  });

  it("根の直下で選んだアイコンと色が、下の階層のタイルにも付く", async () => {
    await openDetails({
      ...LEDGER,
      "accounts.json": JSON.stringify({
        version: 1,
        order: {},
        appearance: { "Expenses:Food": { icon: "apple", color: "red" } },
      }),
    });

    expect(iconOf("勘定科目", "Food")).toBe("apple red");
    // 選んでいない科目は、名前から推定したもの
    expect(iconOf("勘定科目", "Bank")).toBe("finance blue");
    fireEvent.click(tile("勘定科目", "Food"));
    expect(iconOf("勘定科目", "Grocery")).toBe("apple red");
  });
});

describe("最近使用", () => {
  it("深い階層の科目も一度押すだけで選べて、勘定科目 → 出金元 → 取引先と進む", async () => {
    await openDetails(
      ledgerWith(paid("2026-01-10", "スーパー", "Expenses:Food:Grocery")),
    );

    // 根を除いた階層で出すので、どの科目か分かる
    expect(recents("勘定科目")).toEqual(["Food:Grocery", "Food"]);
    pickRecent("勘定科目", "Food:Grocery");
    expect(chosen("勘定科目")).toBe("Expenses:Food:Grocery");

    expect(focusedField()).toBe("出金元");
    pickRecent("出金元", "Cash");
    expect(chosen("出金元")).toBe("Assets:Cash");
    expect(document.activeElement).toBe(screen.getByLabelText("取引先"));
  });

  it("支払いに使っただけの口座は勘定科目に出ず、買った費目は出金元に出ない", async () => {
    await openDetails();

    expect(recents("勘定科目")).toEqual(["Food"]);
    pressRow("出金元");
    expect(recents("出金元")).toEqual(["Cash"]);
  });

  it("新しい順に8件まで出る", async () => {
    const names = ["A", "B", "C", "D", "E", "F", "G", "H", "I", "J"];
    await openDetails(
      ledgerWith(
        ...names.map((name, index) =>
          paid(`2026-01-${10 + index}`, "店", `Expenses:${name}`),
        ),
      ),
    );

    expect(recents("勘定科目")).toEqual(["J", "I", "H", "G", "F", "E", "D", "C"]);
  });

  it("使ったことのある科目が無ければ、見出しごと出ず一覧だけになる", async () => {
    await openDetails({
      "main.beancount": LEDGER["main.beancount"].split("2026-01-05")[0],
    });

    expect(recentRail("勘定科目")).toBeNull();
    expect(screen.queryByText("最近使用")).toBeNull();
    expect(tiles("勘定科目")).toContain("Food");
  });
});

describe("一覧のページ送り", () => {
  const MANY = ledgerWith(
    "2026-01-01 open Expenses:Books JPY",
    "2026-01-01 open Expenses:Clothes JPY",
    ...["A", "B", "C", "D", "E", "F", "G", "H", "I"].map(
      (name) => `2026-01-01 open Expenses:Food:${name} JPY`,
    ),
  );

  /** ページごとの名前。 */
  function pages(): string[][] {
    return within(list("勘定科目"))
      .getAllByRole("list")
      .map((page) =>
        within(page)
          .getAllByRole("listitem")
          .map((item) => item.textContent ?? ""),
      );
  }

  /** いま出ているページのドットの名前。 */
  function currentPage(): string | null | undefined {
    return document
      .querySelector('.account-dots [aria-current="true"]')
      ?.getAttribute("aria-label");
  }

  /** 幅 300px の画面で、その位置まで横にスワイプしたことにする。 */
  function swipeTo(scrollLeft: number) {
    const viewport = list("勘定科目");
    Object.defineProperty(viewport, "clientWidth", {
      configurable: true,
      value: 300,
    });
    viewport.scrollLeft = scrollLeft;
    fireEvent.scroll(viewport);
  }

  it("表示順のまま6件ずつに分かれ、スワイプするといまのページがドットに出る", async () => {
    await openDetails(MANY);

    expect(pages()).toEqual([
      ["Books", "Clothes", "Fixed", "Food", "Bank", "Cash"],
      ["Card"],
    ]);
    expect(currentPage()).toBe("1/2ページ");
    swipeTo(290);
    expect(currentPage()).toBe("2/2ページ");
  });

  it("ドットを押すと、そのページまでスクロールする", async () => {
    await openDetails(MANY);
    swipeTo(0);
    const scrolled: unknown[] = [];
    list("勘定科目").scrollTo = (...args: unknown[]) => {
      scrolled.push(args[0]);
    };

    fireEvent.click(screen.getByRole("button", { name: "2/2ページ" }));
    expect(scrolled).toEqual([{ left: 300 }]);
  });

  it("階層を移っても戻っても、最初のページから出て、下の階層は9件ずつ並ぶ", async () => {
    await openDetails(MANY);
    swipeTo(300);
    fireEvent.click(tile("勘定科目", "Food"));
    expect(pages()).toEqual([
      ["（Food）", "A", "B", "C", "D", "E", "F", "G", "Grocery"],
      ["H", "I"],
    ]);
    expect(currentPage()).toBe("1/2ページ");

    swipeTo(300);
    fireEvent.click(screen.getByRole("button", { name: "Foodから戻る" }));
    expect(currentPage()).toBe("1/2ページ");
  });

  it("一ページに収まるときは、ドットを出さない", async () => {
    await openDetails();

    expect(pages()).toHaveLength(1);
    expect(screen.queryByRole("button", { name: /ページ$/ })).toBeNull();
  });
});

describe("日付をすぐ選ぶ", () => {
  /** 端末の暦での、その日数だけ前の日付。 */
  function daysAgo(days: number): string {
    const date = new Date();
    date.setDate(date.getDate() - days);
    return date.toLocaleDateString("sv-SE");
  }

  /** 日付のボタンのうち、押された状態のもの。 */
  function pressedDate(): string[] {
    return [...document.querySelectorAll('.quick-date [aria-pressed="true"]')].map(
      (button) => button.textContent ?? "",
    );
  }

  it("初めは今日で、昨日は一度押すだけで選べて、その日付で書かれる", async () => {
    await openDetails();
    expect(pressedDate()).toEqual(["今日"]);

    fireEvent.click(screen.getByRole("button", { name: "昨日" }));
    expect(pressedDate()).toEqual(["昨日"]);
    expect(screen.getByLabelText("日付")).toHaveProperty("value", daysAgo(1));

    chooseExpense("Expenses:Food", "Cash");
    type("取引先", "昨日の店");
    fireEvent.click(saveButton());
    await screen.findByText("main.beancountに保存しました。");
    expect(await readInEditor("main.beancount")).toContain(
      `${daysAgo(1)} * "昨日の店"`,
    );
  });

  it("それ以外の日付は日付選択から選び、選んだ日付がボタンに出る", async () => {
    await openDetails();
    expect(screen.getByRole("button", { name: "日付を選択" })).toBeTruthy();

    type("日付", "2020-03-04");
    expect(pressedDate()).toEqual(["20/03/04"]);
    expect(
      screen.getByRole("button", { name: "日付を選択（20/03/04）" }),
    ).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "今日" }));
    expect(pressedDate()).toEqual(["今日"]);
    expect(screen.getByLabelText("日付")).toHaveProperty("value", daysAgo(0));
  });
});

describe("保存した直後に元に戻す", () => {
  it("仕訳帳の上に出た知らせから元に戻すと、台帳と仕訳帳から取り消される", async () => {
    await openDetails();
    pickAccount("Expenses:Food:Grocery");
    pickFunding("Card");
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
    pickAccount("Expenses:Food");
    pickFunding("Cash");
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
    await screen.findByRole("region", { name: label });

    expect(focusedField()).toBe(label);
    expect(screen.getByLabelText("摘要")).toBeTruthy();
  });
});
