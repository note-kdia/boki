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
  return screen.queryByRole("tab", { name: "口座を開く" }) !== null;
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

    expect(await screen.findByRole("tab", { name: "口座を開く" })).toBeTruthy();
  });

  it("URL で指した方式が、画面の広さより勝つ", async () => {
    narrowScreen();
    await openEntry("/new?form=full");

    expect(await screen.findByRole("tab", { name: "口座を開く" })).toBeTruthy();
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

    expect(await screen.findByRole("tab", { name: "口座を開く" })).toBeTruthy();
    expect(screen.getByLabelText("支払先")).toHaveProperty("value", "スーパー");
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
    expect(screen.queryByRole("button", { name: "金額を消す" })).toBeNull();

    press("1", "2", "00");
    fireEvent.click(screen.getByRole("button", { name: "金額を消す" }));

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
    await screen.findByText("main.beancount に保存しました。");

    expect(await readInEditor("main.beancount")).toContain(
      "Expenses:Food                 1200 JPY",
    );
  });

  it("収入では、選んだ入金先に金額が立つ", async () => {
    narrowScreen();
    await openEntry();
    await screen.findByRole("button", { name: "7" });

    fireEvent.click(screen.getByRole("button", { name: "収入" }));
    press("2", "5", "0", "0", "00");
    fireEvent.click(screen.getByRole("button", { name: "次へ" }));

    choose("勘定科目", "Income:Salary");
    choose("入金先", "Assets:Bank");
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    await screen.findByText("main.beancount に保存しました。");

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
    await screen.findByText("main.beancount に保存しました。");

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
    await screen.findByText("main.beancount に保存しました。");

    // 二件目。金額を打ち直して、科目を選べばそのまま書ける
    press("8", "0", "0");
    fireEvent.click(screen.getByRole("button", { name: "次へ" }));
    expect(chosen("出金元")).toBe("Assets:Cash");
    expect(chosen("勘定科目")).toBe("未選択");

    choose("勘定科目", "Expenses:Food");
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    await screen.findByText("main.beancount に保存しました。");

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
    await screen.findByRole("tab", { name: "口座を開く" });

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
    await screen.findByRole("tab", { name: "口座を開く" });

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
    fireEvent.click(screen.getByRole("button", { name: "やめる" }));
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
    await screen.findByText("main.beancount に保存しました。");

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
    await screen.findByText("main.beancount に保存しました。");

    expect(await readInEditor("main.beancount")).toContain(
      "Expenses:Food                   12 USD",
    );
  });
});

describe("詳細選択の段の並び", () => {
  it("額・日付・支払先・摘要・勘定科目・出金元が、上から一行ずつ並ぶ", async () => {
    narrowScreen();
    await openEntry();
    await screen.findByRole("button", { name: "7" });

    press("1", "2", "00");
    fireEvent.click(screen.getByRole("button", { name: "次へ" }));

    // 頭に打ってきた額、その下に決めるものの見出しが上から並ぶ
    const [shown, ...rows] = [
      ...document.querySelectorAll(".simple-fields > *"),
    ];
    expect(shown.textContent).toContain("1200");
    expect(
      rows.map((row) => (row.firstChild?.textContent ?? "").trim()),
    ).toEqual(["日付", "支払先", "摘要", "勘定科目", "出金元"]);
  });

  it("摘要と支払先も、ここで書いて台帳に入る", async () => {
    narrowScreen();
    await openEntry();
    await screen.findByRole("button", { name: "7" });

    press("4", "2", "00");
    fireEvent.click(screen.getByRole("button", { name: "次へ" }));

    fireEvent.change(screen.getByLabelText("支払先"), {
      target: { value: "スーパー" },
    });
    fireEvent.change(screen.getByLabelText("摘要"), {
      target: { value: "食料品" },
    });
    chooseExpense("Expenses:Food", "Assets:Cash");
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    await screen.findByText("main.beancount に保存しました。");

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
    expect(listedIn("最近使った")).toEqual([]);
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
    await screen.findByText("main.beancount に保存しました。");

    // 次の一件。同じ科目を一覧から探さずに選べる
    press("8", "0", "0");
    fireEvent.click(screen.getByRole("button", { name: "次へ" }));
    fireEvent.click(screen.getByRole("button", { name: /^勘定科目/ }));
    expect(listedIn("最近使った")).toEqual(["Expenses:Food"]);

    fireEvent.click(inSection("最近使った", "Expenses:Food"));
    expect(chosen("勘定科目")).toBe("Expenses:Food");

    fireEvent.click(screen.getByRole("button", { name: /^出金元/ }));
    expect(listedIn("最近使った")).toEqual(["Assets:Cash"]);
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

    expect(listedIn("最近使った")).toEqual([]);
  });
});

describe("一覧の分け方", () => {
  it("資産・負債といった分類ごとに分かれて並ぶ", async () => {
    narrowScreen();
    await openEntry();
    await screen.findByRole("button", { name: "7" });

    press("1", "2", "00");
    fireEvent.click(screen.getByRole("button", { name: "次へ" }));
    // 出金元は財布も口座もカードも選べるので、分類が二つ出る
    fireEvent.click(screen.getByRole("button", { name: /^出金元/ }));

    const groups = [
      ...document.querySelectorAll(".account-group h4 .plain"),
    ].map((heading) => heading.textContent);
    expect(groups).toEqual(["Assets", "Liabilities"]);

    // 上に貼り付いたときは、どこの下かが分かる文言に変わる
    expect(
      [...document.querySelectorAll(".account-group h4 .crumb")].map(
        (heading) => heading.textContent,
      ),
    ).toEqual(["一覧 > Assets", "一覧 > Liabilities"]);

    // 分類の中身は、その根の下のものだけ
    // 分類の中身は、その根の下のものだけ。根は見出しに出ているので繰り返さない
    const [assets] = document.querySelectorAll(".account-group");
    expect([...assets.querySelectorAll("button")].map((b) => b.textContent)).toEqual([
      "Bank",
      "Cash",
    ]);
  });
});

describe("段の頭の行", () => {
  it("金額の段は、× で記入をやめて仕訳帳に戻る", async () => {
    narrowScreen();
    await openEntry();
    await screen.findByRole("button", { name: "7" });

    fireEvent.click(screen.getByRole("button", { name: "閉じる" }));

    expect(screen.getByText("/journal")).toBeTruthy();
  });

  it("段を行き来したあとでも、× は仕訳帳に戻る", async () => {
    narrowScreen();
    await openEntry();
    await screen.findByRole("button", { name: "7" });

    // 次へで段を進め、戻ってから閉じる (履歴が積もっていても迷わない)
    press("1", "2", "00");
    fireEvent.click(screen.getByRole("button", { name: "次へ" }));
    fireEvent.click(screen.getByRole("button", { name: "戻る" }));
    fireEvent.click(screen.getByRole("button", { name: "閉じる" }));

    expect(screen.getByText("/journal")).toBeTruthy();
  });

  it("どの段にも同じ頭の行があり、いまの段の名前が出る", async () => {
    narrowScreen();
    await openEntry();
    await screen.findByRole("button", { name: "7" });
    expect(screen.getByRole("heading", { name: "記入" })).toBeTruthy();

    press("1", "2", "00");
    fireEvent.click(screen.getByRole("button", { name: "次へ" }));
    expect(screen.getByRole("heading", { name: "記入" })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /^勘定科目/ }));
    expect(screen.getByRole("heading", { name: "勘定科目" })).toBeTruthy();

    // 戻る道はどの段でも同じ場所にある
    fireEvent.click(screen.getByRole("button", { name: "戻る" }));
    fireEvent.click(screen.getByRole("button", { name: "戻る" }));
    expect(screen.getByRole("button", { name: "7" })).toBeTruthy();
  });
});
