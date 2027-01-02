import { fireEvent, render, screen, within } from "@testing-library/react";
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

/** 勘定科目や口座を、その行から選択画面に入って一覧から選ぶ。 */
function choose(label: string, account: string) {
  fireEvent.click(screen.getByRole("button", { name: new RegExp(`^${label}`) }));
  // 一覧は分類ごとに分かれていて、根は見出しに出ている
  fireEvent.click(inSection("一覧", withoutRoot(account)));
}

/** 一覧に出る名前。根は分類の見出しになっているので、その先だけ。 */
function withoutRoot(account: string): string {
  return account.split(":").slice(1).join(":");
}

/** 選択画面の、その段に並んでいる勘定科目のボタン。 */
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

    // 書けたら金額の段に戻り、どこに書いたかを知らせる
    expect(await screen.findByRole("button", { name: "7" })).toBeTruthy();
    await screen.findByText("main.beancountに保存しました。");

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
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    await screen.findByText("main.beancountに保存しました。");

    // 二件目。金額を打ち直して、科目を選べばそのまま書ける
    press("8", "0", "0");
    fireEvent.click(screen.getByRole("button", { name: "次へ" }));
    expect(chosen("出金元")).toBe("Assets:Cash");
    expect(chosen("勘定科目")).toBe("未選択");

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

describe("詳細選択の段の並び", () => {
  it("額と日付を頭に、押して決める欄が上、打つ欄が下に並ぶ", async () => {
    narrowScreen();
    await openEntry();
    await screen.findByRole("button", { name: "7" });

    press("1", "2", "00");
    fireEvent.click(screen.getByRole("button", { name: "次へ" }));

    // 頭の一行に、打ってきた額と日付がまとまっている
    const summary = document.querySelector(".simple-fields > *");
    expect(summary?.textContent).toContain("1200");
    expect(summary?.contains(screen.getByLabelText("日付"))).toBe(true);

    expect(
      [...document.querySelectorAll(".simple-fields .label")].map(
        (label) => label.textContent,
      ),
    ).toEqual(["日付", "勘定科目", "出金元", "取引先", "摘要"]);
  });

  it("摘要と支払先も、ここで書いて台帳に入る", async () => {
    narrowScreen();
    await openEntry();
    await screen.findByRole("button", { name: "7" });

    press("4", "2", "00");
    fireEvent.click(screen.getByRole("button", { name: "次へ" }));

    fireEvent.change(screen.getByLabelText("取引先"), {
      target: { value: "スーパー" },
    });
    fireEvent.change(screen.getByLabelText("摘要"), {
      target: { value: "食料品" },
    });
    chooseExpense("Expenses:Food", "Assets:Cash");
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    await screen.findByText("main.beancountに保存しました。");

    expect(await readInEditor("main.beancount")).toContain(
      '* "スーパー" "食料品"',
    );
  });

  it("この段からも詳細入力に移れる", async () => {
    narrowScreen();
    await openEntry();
    await screen.findByRole("button", { name: "7" });

    press("1", "2", "00");
    fireEvent.click(screen.getByRole("button", { name: "次へ" }));
    fireEvent.click(screen.getByRole("button", { name: "+ 詳細入力" }));

    expect(detailedShown()).toBe(true);
    expect(screen.getByLabelText("金額 1")).toHaveProperty("value", "1200");
  });
});

/** 欄の下に最初から出ている候補。 */
function chips(label: string): HTMLElement[] {
  return within(
    screen.getByRole("group", { name: `${label}の候補` }),
  ).getAllByRole("button");
}

function chipNames(label: string): string[] {
  return chips(label).map((chip) => chip.textContent ?? "");
}

/** いま選ばれている (押した状態の) 候補。 */
function pressedChips(label: string): string[] {
  return chips(label)
    .filter((chip) => chip.getAttribute("aria-pressed") === "true")
    .map((chip) => chip.textContent ?? "");
}

function tapChip(label: string, name: string) {
  fireEvent.click(
    within(screen.getByRole("group", { name: `${label}の候補` })).getByRole(
      "button",
      { name },
    ),
  );
}

/** 金額を打って、詳細の段まで進む。 */
async function openDetails(files: FileMap = LEDGER) {
  localStorage.clear();
  narrowScreen();
  await openEntry("/new", files);
  await screen.findByRole("button", { name: "7" });
  press("8", "00");
  fireEvent.click(screen.getByRole("button", { name: "次へ" }));
}

describe("最初から出ている候補を押して決める", () => {
  it("金額のあとは、科目・出金元・取引先を一度ずつ押すだけで保存できる", async () => {
    await openDetails();

    // 選択画面にも移らず、キーボードも使わない
    tapChip("勘定科目", "Grocery");
    tapChip("出金元", "Card");
    tapChip("取引先", "食堂");

    expect(screen.getByText("/new?step=details")).toBeTruthy();
    expect(chosen("勘定科目")).toBe("Expenses:Food:Grocery");
    expect(chosen("出金元")).toBe("Liabilities:Card");
    expect(screen.getByLabelText("取引先")).toHaveProperty("value", "食堂");
    expect(pressedChips("勘定科目")).toEqual(["Grocery"]);
    expect(pressedChips("出金元")).toEqual(["Card"]);
    expect(pressedChips("取引先")).toEqual(["食堂"]);

    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    await screen.findByText("main.beancountに保存しました。");

    const text = await readInEditor("main.beancount");
    expect(text).toContain("Expenses:Food:Grocery");
    expect(text).toContain("Liabilities:Card");
  });

  it("初めての端末でも、選べる科目が並び順の上から出ている", async () => {
    await openDetails();

    // 支出は費用を先頭に資産・負債も選べる。出金元には資産と負債が出る
    expect(chipNames("勘定科目")).toEqual([
      "Rent",
      "Food",
      "Grocery",
      "Bank",
      "Cash",
      "Card",
    ]);
    expect(chipNames("出金元")).toEqual(["Bank", "Cash", "Card"]);
    expect(pressedChips("勘定科目")).toEqual([]);
  });

  it("支出の勘定科目に資産・負債や同一口座を選んでチャージや引き落としを書ける", async () => {
    await openDetails();

    // 現金 → 銀行（資産間移動）
    tapChip("勘定科目", "Bank");
    tapChip("出金元", "Cash");
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    await screen.findByText("main.beancountに保存しました。");

    // 銀行 → カード（負債への返済）
    press("3", "00", "0");
    fireEvent.click(screen.getByRole("button", { name: "次へ" }));
    tapChip("勘定科目", "Card");
    tapChip("出金元", "Bank");
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    await screen.findByText("main.beancountに保存しました。");

    // 同一口座どうしも許可される
    press("1", "00");
    fireEvent.click(screen.getByRole("button", { name: "次へ" }));
    tapChip("勘定科目", "Cash");
    tapChip("出金元", "Cash");
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    await screen.findByText("main.beancountに保存しました。");

    const text = await readInEditor("main.beancount");
    expect(text).toContain("Assets:Bank");
    expect(text).toContain("Liabilities:Card");
    expect(text).toContain("Assets:Cash");
  });

  it("一度使った科目は、次の記入で先頭に来る", async () => {
    await openDetails();
    tapChip("勘定科目", "Grocery");
    tapChip("出金元", "Card");
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    await screen.findByText("main.beancountに保存しました。");

    press("5", "00");
    fireEvent.click(screen.getByRole("button", { name: "次へ" }));

    expect(chipNames("勘定科目")).toEqual([
      "Grocery",
      "Rent",
      "Food",
      "Bank",
      "Cash",
      "Card",
    ]);
    expect(chipNames("出金元")).toEqual(["Card", "Bank", "Cash"]);
  });

  it("候補は6件まで。それ以外は行を押して一覧から選べる", async () => {
    const names = ["A1", "B2", "C3", "D4", "E5", "F6", "G7"];
    await openDetails({
      "main.beancount": [
        LEDGER["main.beancount"],
        ...names.map((name) => `2026-01-01 open Expenses:${name} JPY`),
        "",
      ].join("\n"),
    });

    expect(chipNames("勘定科目")).toEqual(names.slice(0, 6));

    choose("勘定科目", "Expenses:G7");
    expect(chosen("勘定科目")).toBe("Expenses:G7");
    expect(pressedChips("勘定科目")).toEqual([]);
  });

  it("末尾の名前が重なる口座だけ、親を付けて見分けられる", async () => {
    await openDetails({
      "main.beancount": `${LEDGER["main.beancount"]}
2026-01-01 open Assets:Yucho:Main JPY
2026-01-01 open Assets:Sony:Main JPY
`,
    });

    expect(chipNames("出金元")).toEqual([
      "Bank",
      "Cash",
      "Sony:Main",
      "Yucho:Main",
      "Card",
    ]);
  });
});

describe("最近の取引先の候補", () => {
  /** 日付と取引先だけが違う取引。取引先が無ければ摘要だけを書く。 */
  function paid(date: string, payee?: string): string {
    const head = payee === undefined ? `"現金払い"` : `"${payee}" "買い物"`;
    return `${date} * ${head}\n  Expenses:Food   100 JPY\n  Assets:Cash\n`;
  }

  it("新しい順に重複なく5件まで出て、先の日付の見込みは数えない", async () => {
    await openDetails({
      "main.beancount": [
        LEDGER["main.beancount"],
        paid("2026-01-10", "薬局"),
        paid("2026-01-12", "書店"),
        paid("2026-01-11", "八百屋"),
        paid("2026-01-13"),
        paid("2026-01-14", "薬局"),
        paid("2026-01-15", "花屋"),
        paid("2026-01-16", "駅"),
        paid("2999-01-01", "来年の旅館"),
      ].join("\n"),
    });

    expect(chipNames("取引先")).toEqual(["駅", "花屋", "薬局", "書店", "八百屋"]);
  });

  it("手で打った取引先が候補と一致すれば、その候補が選択状態になる", async () => {
    await openDetails();
    expect(pressedChips("取引先")).toEqual([]);

    fireEvent.change(screen.getByLabelText("取引先"), {
      target: { value: "食堂" },
    });

    expect(pressedChips("取引先")).toEqual(["食堂"]);
  });

  it("取引先を書いたことのない台帳では、候補の列ごと出ない", async () => {
    await openDetails({
      "main.beancount": LEDGER["main.beancount"].replace('"食堂" ', ""),
    });

    expect(screen.queryByRole("group", { name: "取引先の候補" })).toBeNull();
    expect(screen.getByLabelText("取引先")).toBeTruthy();
  });

  it("残高では取引先を訊かないので、口座の候補だけが出る", async () => {
    localStorage.clear();
    narrowScreen();
    await openEntry();
    await screen.findByRole("button", { name: "7" });
    fireEvent.click(screen.getByRole("tab", { name: "残高" }));
    press("5", "00");
    fireEvent.click(screen.getByRole("button", { name: "次へ" }));

    expect(chipNames("勘定科目")).toEqual(["Bank", "Cash", "Card"]);
    expect(screen.queryByRole("group", { name: "取引先の候補" })).toBeNull();
  });
});

describe("勘定科目を選ぶ画面", () => {
  it("行を押すと選択画面になり、選ぶと元の段に戻って選んだものが出る", async () => {
    narrowScreen();
    await openEntry();
    await screen.findByRole("button", { name: "7" });

    press("1", "2", "00");
    fireEvent.click(screen.getByRole("button", { name: "次へ" }));

    fireEvent.click(screen.getByRole("button", { name: /^勘定科目/ }));

    // 画面ごと入れ替わる。選べるのは費用の科目だけ
    expect(screen.getByRole("heading", { name: "勘定科目" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^日付/ })).toBeNull();
    expect(screen.getByText("/new?step=account")).toBeTruthy();

    fireEvent.click(inSection("一覧", "Food"));

    expect(chosen("勘定科目")).toBe("Expenses:Food");
    expect(screen.getByText("/new?step=details")).toBeTruthy();
  });

  it("選ばずに戻れる", async () => {
    narrowScreen();
    await openEntry();
    await screen.findByRole("button", { name: "7" });

    press("1", "2", "00");
    fireEvent.click(screen.getByRole("button", { name: "次へ" }));
    choose("出金元", "Assets:Cash");

    fireEvent.click(screen.getByRole("button", { name: /^出金元/ }));
    fireEvent.click(screen.getByRole("button", { name: "戻る" }));

    expect(chosen("出金元")).toBe("Assets:Cash");
    expect(screen.getByText("/new?step=details")).toBeTruthy();
  });
});

describe("最近使った勘定科目", () => {
  it("まだ何も書いていなければ、そう出る", async () => {
    localStorage.clear();
    narrowScreen();
    await openEntry();
    await screen.findByRole("button", { name: "7" });

    press("1", "2", "00");
    fireEvent.click(screen.getByRole("button", { name: "次へ" }));
    fireEvent.click(screen.getByRole("button", { name: /^勘定科目/ }));

    expect(screen.getByText("最近使った勘定科目はありません。")).toBeTruthy();
    expect(listedIn("最近使用")).toEqual([]);
  });

  it("保存した科目と出金元が、次の記入では頭に出る", async () => {
    localStorage.clear();
    narrowScreen();
    await openEntry();
    await screen.findByRole("button", { name: "7" });

    press("1", "2", "00");
    fireEvent.click(screen.getByRole("button", { name: "次へ" }));
    chooseExpense("Expenses:Food", "Assets:Cash");
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    await screen.findByText("main.beancountに保存しました。");

    // 次の一件。同じ科目を一覧から探さずに選べる
    press("8", "0", "0");
    fireEvent.click(screen.getByRole("button", { name: "次へ" }));
    fireEvent.click(screen.getByRole("button", { name: /^勘定科目/ }));
    expect(listedIn("最近使用")).toEqual(["Expenses:Food"]);

    fireEvent.click(inSection("最近使用", "Expenses:Food"));
    expect(chosen("勘定科目")).toBe("Expenses:Food");

    fireEvent.click(screen.getByRole("button", { name: /^出金元/ }));
    expect(listedIn("最近使用")).toEqual(["Assets:Cash"]);
  });

  it("書かずに選び直しただけの科目は覚えない", async () => {
    localStorage.clear();
    narrowScreen();
    await openEntry();
    await screen.findByRole("button", { name: "7" });

    press("1", "2", "00");
    fireEvent.click(screen.getByRole("button", { name: "次へ" }));
    choose("勘定科目", "Expenses:Food");

    // 保存せずにもう一度開く
    fireEvent.click(screen.getByRole("button", { name: /^勘定科目/ }));

    expect(listedIn("最近使用")).toEqual([]);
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
