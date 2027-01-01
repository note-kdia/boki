import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";

import { App } from "../App";
import { LedgerProvider } from "../ledger/LedgerProvider";
import type { FileMap } from "../ledger/rustledger";
import {
  DEFAULT_ACCOUNT_ROOTS,
  rootNames,
} from "../ledger/accountRoots";
import { openTestLedger } from "../test/ledgerHarness";
import { MESSAGES } from "../ui/messages";

/**
 * 記入の画面。家計簿を付ける人の操作をそのままなぞる。
 *
 * 打ち込んだものが台帳のテキストになり、仕訳帳に出るところまでを一つの筋として
 * 見る。書き損じたときに何が起きるか (書かせない / 書かせる) の切り分けも
 * ここで確かめる。
 */

const LEDGER: FileMap = {
  "main.beancount": `option "title" "家計簿"
option "operating_currency" "JPY"

1999-01-01 custom "boki-option" "language" "ja"

include "accounts.beancount"

2025-01-25 * "勤務先" "1月分給与"
  Assets:Bank:Yucho   320000 JPY
  Income:Salary

2025-01-28 * "スーパー" "食料品" #groceries
  Expenses:Food         4200 JPY
  Assets:Bank:Yucho
`,
  "accounts.beancount": `2025-01-01 open Assets:Bank:Yucho   JPY
2025-01-01 open Income:Salary       JPY
2025-01-01 open Expenses:Food       JPY
2025-01-01 open Expenses:Rent       JPY
`,
};

async function openForm(files: FileMap = LEDGER) {
  render(
    <MemoryRouter initialEntries={["/new"]}>
      <LedgerProvider
        open={() => openTestLedger({ files, entryPoint: "main.beancount" })}
      >
        <App />
      </LedgerProvider>
    </MemoryRouter>,
  );
  // 台帳を読むと、そこに書いてある language が効いて画面が日本語になる
  await screen.findByRole("link", { name: "仕訳帳" });
}

/** いま出ている候補。ファイル選びの option と混ざらないよう、一覧の中だけ見る。 */
const suggested = () =>
  within(screen.getByRole("listbox"))
    .getAllByRole("option")
    .map((option) => option.textContent);

/** 一件ぶんの欄を埋める。埋めない欄はそのまま (既定) にする。 */
function fill(entry: {
  date?: string;
  payee?: string;
  narration?: string;
  tags?: string;
  postings: { account: string; amount?: string; currency?: string }[];
}) {
  if (entry.date !== undefined) {
    fireEvent.change(screen.getByLabelText("日付"), {
      target: { value: entry.date },
    });
  }
  if (entry.payee !== undefined) {
    fireEvent.change(screen.getByLabelText("取引先"), {
      target: { value: entry.payee },
    });
  }
  if (entry.narration !== undefined) {
    fireEvent.change(screen.getByLabelText("摘要"), {
      target: { value: entry.narration },
    });
  }
  if (entry.tags !== undefined) {
    fireEvent.change(screen.getByLabelText("タグ"), {
      target: { value: entry.tags },
    });
  }
  entry.postings.forEach((posting, index) => {
    fireEvent.change(screen.getByLabelText(`勘定科目 ${index + 1}`), {
      target: { value: posting.account },
    });
    fireEvent.change(screen.getByLabelText(`金額 ${index + 1}`), {
      target: { value: posting.amount ?? "" },
    });
    fireEvent.change(screen.getByLabelText(`通貨 ${index + 1}`), {
      target: { value: posting.currency ?? "" },
    });
  });
}

/** 何を書くかを選ぶ。選ぶと欄が入れ替わる。 */
function chooseKind(kind: string) {
  fireEvent.click(screen.getByRole("tab", { name: kind }));
}

/** 種別を選んだあとの、日付と勘定科目だけの欄を埋める。 */
function fillHead(date: string, account: string) {
  fireEvent.change(screen.getByLabelText("日付"), { target: { value: date } });
  fireEvent.change(screen.getByLabelText("勘定科目"), {
    target: { value: account },
  });
}

function saveEntry() {
  fireEvent.click(screen.getByRole("button", { name: "保存" }));
}

/** エディタで、そのファイルのテキストをそのまま読む。 */
async function readInEditor(path: string): Promise<string> {
  fireEvent.click(screen.getByRole("link", { name: "エディタ" }));
  fireEvent.click(await screen.findByRole("button", { name: new RegExp(path) }));
  const editor = document.querySelector(".cm-content");
  return editor?.textContent ?? "";
}

describe("一件書いて台帳に入れる", () => {
  it("打ち込んだ記入が、日付の順のところに仕訳帳へ出る", async () => {
    await openForm();

    fill({
      date: "2025-01-27",
      payee: "大家",
      narration: "2月分家賃",
      postings: [
        { account: "Expenses:Rent", amount: "85000", currency: "JPY" },
        { account: "Assets:Bank:Yucho" },
      ],
    });
    saveEntry();

    expect(
      await screen.findByText(MESSAGES.ja.entry.savedTo("main.beancount")),
    ).toBeTruthy();

    fireEvent.click(screen.getByRole("link", { name: "仕訳帳" }));
    const dates = screen
      .getAllByText(/^2025-\d{2}-\d{2}$/)
      .map((cell) => cell.textContent);
    // 仕訳帳は新しい順。書いた 1/27 が、元からある二件の間に入る
    expect(dates.slice(0, 3)).toEqual([
      "2025-01-28",
      "2025-01-27",
      "2025-01-25",
    ]);
  });

  it("金額を片方だけ書けば、残りは beancount が埋める", async () => {
    await openForm();

    fill({
      date: "2025-02-05",
      payee: "コンビニ",
      narration: "昼食",
      postings: [
        { account: "Expenses:Food", amount: "780", currency: "JPY" },
        { account: "Assets:Bank:Yucho" },
      ],
    });
    saveEntry();
    await screen.findByText(MESSAGES.ja.entry.savedTo("main.beancount"));

    const text = await readInEditor("main.beancount");
    expect(text).toContain('2025-02-05 * "コンビニ" "昼食"');
    expect(text).toContain("Expenses:Food");
    // 空けた金額はテキストにも書かない (帳尻は台帳が合わせる)
    expect(text).not.toContain("-780");
  });

  it("金額を揃える桁は、台帳に書いた currency_column で決まる", async () => {
    await openForm({
      ...LEDGER,
      "main.beancount": LEDGER["main.beancount"].replace(
        '1999-01-01 custom "boki-option" "language" "ja"',
        `1999-01-01 custom "boki-option" "language" "ja"
1999-01-01 custom "boki-option" "currency_column" "40"`,
      ),
    });

    fill({
      date: "2025-02-05",
      payee: "コンビニ",
      narration: "昼食",
      postings: [
        { account: "Expenses:Food", amount: "780", currency: "JPY" },
        { account: "Assets:Bank:Yucho" },
      ],
    });
    saveEntry();
    await screen.findByText(MESSAGES.ja.entry.savedTo("main.beancount"));

    // 通貨が 40 桁目 (1 始まり) から始まる
    expect(await readInEditor("main.beancount")).toContain(
      "  Expenses:Food                    780 JPY",
    );
  });

  it("保存しても画面は閉じず、続けて記入できる", async () => {
    await openForm();

    fill({
      date: "2025-02-05",
      payee: "コンビニ",
      narration: "昼食",
      postings: [
        { account: "Expenses:Food", amount: "780", currency: "JPY" },
        { account: "Assets:Bank:Yucho" },
      ],
    });
    saveEntry();
    await screen.findByText(MESSAGES.ja.entry.savedTo("main.beancount"));

    // 摘要と金額は空き、日付は残る (同じ日の記入を続けて打てる)
    expect(screen.getByLabelText("摘要")).toHaveProperty("value", "");
    expect(screen.getByLabelText("金額 1")).toHaveProperty("value", "");
    expect(screen.getByLabelText("日付")).toHaveProperty("value", "2025-02-05");

    // 日付の次の欄に移っているので、そのまま次の一件を打ち始められる
    expect(document.activeElement).toBe(screen.getByLabelText("取引先"));
  });

  it("連続入力にすると、保存しても打ったものが残り、日付に戻る", async () => {
    await openForm();

    fireEvent.click(screen.getByRole("button", { name: "連続入力" }));
    fill({
      date: "2025-02-05",
      payee: "コンビニ",
      narration: "昼食",
      postings: [
        { account: "Expenses:Food", amount: "780", currency: "JPY" },
        { account: "Assets:Bank:Yucho" },
      ],
    });
    saveEntry();
    await screen.findByText(MESSAGES.ja.entry.savedTo("main.beancount"));

    // 同じような記入を続けて打てるよう、欄はそのまま
    expect(screen.getByLabelText("取引先")).toHaveProperty("value", "コンビニ");
    expect(screen.getByLabelText("摘要")).toHaveProperty("value", "昼食");
    expect(screen.getByLabelText("金額 1")).toHaveProperty("value", "780");
    expect(screen.getByLabelText("勘定科目 1")).toHaveProperty(
      "value",
      "Expenses:Food",
    );
    // 直すとしたらまず日付なので、そこに戻る
    expect(document.activeElement).toBe(screen.getByLabelText("日付"));

    // もう一度押せば、同じ内容がもう一件書かれる
    saveEntry();

    fireEvent.click(screen.getByRole("link", { name: "仕訳帳" }));
    await waitFor(() => {
      expect(screen.getAllByText("昼食")).toHaveLength(2);
    });
  });

  it("同じ日に同じ額の記入が既にあれば、保存の知らせに続けて教える", async () => {
    await openForm();

    // 台帳には 1/28 の食料品 4200 円が既にある。それをもう一度打ってしまう
    fill({
      date: "2025-01-28",
      payee: "スーパー",
      narration: "食料品",
      postings: [
        { account: "Expenses:Food", amount: "4200", currency: "JPY" },
        { account: "Assets:Bank:Yucho" },
      ],
    });
    saveEntry();

    await screen.findByText(MESSAGES.ja.entry.savedTo("main.beancount"));
    expect(screen.getByText(MESSAGES.ja.entry.duplicateFound(1))).toBeTruthy();
  });

  it("重なる記入が無ければ、保存の知らせだけを出す", async () => {
    await openForm();

    fill({
      date: "2025-01-28",
      payee: "大家",
      narration: "2月分家賃",
      postings: [
        { account: "Expenses:Rent", amount: "85000", currency: "JPY" },
        { account: "Assets:Bank:Yucho" },
      ],
    });
    saveEntry();

    await screen.findByText(MESSAGES.ja.entry.savedTo("main.beancount"));
    expect(screen.queryByText(/重複の候補/)).toBeNull();
  });

  it("保存したあとキャンセルすると、書いた記入は台帳から消える", async () => {
    await openForm();

    fill({
      date: "2025-02-05",
      payee: "コンビニ",
      narration: "昼食",
      postings: [
        { account: "Expenses:Food", amount: "780", currency: "JPY" },
        { account: "Assets:Bank:Yucho" },
      ],
    });
    saveEntry();
    await screen.findByText(MESSAGES.ja.entry.savedTo("main.beancount"));

    fireEvent.click(screen.getByRole("button", { name: "元に戻す" }));
    await waitFor(() => {
      expect(screen.queryByRole("button", { name: "元に戻す" })).toBeNull();
    });

    // 書き足した記入は消え、元からある記入はそのまま
    const text = await readInEditor("main.beancount");
    expect(text).not.toContain("昼食");
    expect(text).toContain('2025-01-28 * "スーパー" "食料品" #groceries');
  });

  it("キャンセルすると打っていた内容が欄に戻り、直して保存し直せる", async () => {
    await openForm();

    fill({
      date: "2025-02-05",
      payee: "コンビニ",
      narration: "昼食",
      postings: [
        { account: "Expenses:Food", amount: "780", currency: "JPY" },
        { account: "Assets:Bank:Yucho" },
      ],
    });
    saveEntry();
    await screen.findByText(MESSAGES.ja.entry.savedTo("main.beancount"));

    // 金額を打ち間違えたのに気付いて、書いたものを取り消す
    fireEvent.click(screen.getByRole("button", { name: "元に戻す" }));

    // 打っていた内容が欄に戻り、そのまま直せる。候補を出す欄 (支払先・勘定科目)
    // は見えている字を自分で持っていて、外から戻された値には効果一つ分遅れて
    // 追いつくので、揃うまで待つ
    await waitFor(() => {
      expect(screen.getByLabelText("摘要")).toHaveProperty("value", "昼食");
      expect(screen.getByLabelText("取引先")).toHaveProperty("value", "コンビニ");
      expect(screen.getByLabelText("金額 1")).toHaveProperty("value", "780");
    });

    // 金額だけ直して保存し直す
    fireEvent.change(screen.getByLabelText("金額 1"), {
      target: { value: "880" },
    });
    saveEntry();
    await screen.findByText(MESSAGES.ja.entry.savedTo("main.beancount"));

    // 直したほうの一件だけが台帳に入っている
    const text = await readInEditor("main.beancount");
    expect(text).toContain('2025-02-05 * "コンビニ" "昼食"');
    expect(text).toContain("880 JPY");
    expect(text).not.toContain("780 JPY");
  });
});

describe("記号を選ぶ", () => {
  /** 記号のボタンを、その記号になるまで押す。押すたびに * ! # と回る。 */
  function chooseFlag(flag: string) {
    const button = screen.getByRole("button", { name: /^(確定|未確定|予測)$/ });
    for (let pressed = 0; button.textContent !== flag && pressed < 3; pressed += 1) {
      fireEvent.click(button);
    }
    expect(button.textContent).toBe(flag);
  }

  /** 記号を選んで一件書き、台帳のテキストを返す。 */
  async function writeWithFlag(flag: string): Promise<string> {
    await openForm();
    chooseFlag(flag);

    fill({
      date: "2025-02-05",
      narration: "コンビニ",
      postings: [
        { account: "Expenses:Food", amount: "500", currency: "JPY" },
        { account: "Assets:Bank:Yucho" },
      ],
    });
    saveEntry();
    await screen.findByText(MESSAGES.ja.entry.savedTo("main.beancount"));

    return await readInEditor("main.beancount");
  }

  it("未確定を選ぶと、台帳にも ! で書かれる", async () => {
    expect(await writeWithFlag("!")).toContain('2025-02-05 ! "コンビニ"');
  });

  it("これから出ていくものは、予測として # で書ける", async () => {
    expect(await writeWithFlag("#")).toContain('2025-02-05 # "コンビニ"');
  });
});

describe("書き損じたとき", () => {
  it("勘定科目の綴りが違えば、その欄に直し方が出て保存されない", async () => {
    await openForm();

    fill({
      date: "2025-02-05",
      narration: "昼食",
      postings: [
        { account: "食費", amount: "780", currency: "JPY" },
        { account: "Assets:Bank:Yucho" },
      ],
    });
    saveEntry();

    expect(
      screen.getByText(
        MESSAGES.ja.entry.problems.account_name(
          rootNames(DEFAULT_ACCOUNT_ROOTS),
        ),
      ),
    ).toBeTruthy();
    expect(screen.queryByText(MESSAGES.ja.entry.savedTo("main.beancount"))).toBeNull();
  });

  it("いちばん下の明細に打ち始めると、その下に空の行が出る", async () => {
    await openForm();

    // 初めは二行。三行目はまだ無い
    expect(screen.queryByLabelText("勘定科目 3")).toBeNull();

    fireEvent.change(screen.getByLabelText("勘定科目 2"), {
      target: { value: "Assets:Bank:Yucho" },
    });

    expect(screen.getByLabelText("勘定科目 3")).toBeTruthy();
    // 四行目は、三行目に打ってから
    expect(screen.queryByLabelText("勘定科目 4")).toBeNull();
  });

  it("下に残った空の行は、記入の邪魔をしない", async () => {
    await openForm();

    fill({
      date: "2025-02-05",
      narration: "昼食",
      postings: [
        { account: "Expenses:Food", amount: "780", currency: "JPY" },
        { account: "Assets:Bank:Yucho" },
      ],
    });
    // 二行目に打ったので、空の三行目が出ている
    expect(screen.getByLabelText("勘定科目 3")).toBeTruthy();

    saveEntry();

    // 空の行は咎められず、そのまま保存できる
    expect(await screen.findByText(MESSAGES.ja.entry.savedTo("main.beancount"))).toBeTruthy();
  });

  it("保存を押すと、いちばん早い誤りの欄に吹き出しが出る", async () => {
    await openForm();

    fill({
      date: "2025-02-05",
      narration: "昼食",
      postings: [
        // 勘定科目を打ち忘れたまま保存を押す
        { account: "", amount: "780", currency: "JPY" },
        { account: "Assets:Bank:Yucho" },
      ],
    });
    saveEntry();

    // 出るのは一つだけ。その欄に目が行くよう、入力の位置も移る
    expect(screen.getByRole("alert").textContent).toBe("入力してください。");
    expect(document.activeElement).toBe(screen.getByLabelText("勘定科目 1"));
    // 誤りのある欄は枠でも示す
    expect(
      screen.getByLabelText("勘定科目 1").getAttribute("aria-invalid"),
    ).toBe("true");
    expect(
      screen.getByLabelText("勘定科目 2").getAttribute("aria-invalid"),
    ).toBe("false");
  });

  it("直し始めると吹き出しは引っ込み、次の保存でその次の誤りを指す", async () => {
    await openForm();

    // 日付を消し、勘定科目も打ち忘れたまま保存を押す
    fill({
      date: "",
      narration: "昼食",
      postings: [
        { account: "", amount: "780", currency: "JPY" },
        { account: "Assets:Bank:Yucho" },
      ],
    });
    saveEntry();

    // 画面で上にある日付のほうを先に指す
    expect(document.activeElement).toBe(screen.getByLabelText("日付"));

    // 直し始めると引っ込む
    fireEvent.change(screen.getByLabelText("日付"), {
      target: { value: "2025-02-05" },
    });
    expect(screen.queryByRole("alert")).toBeNull();

    // もう一度押すと、次に早い誤り (勘定科目) を指す
    saveEntry();
    expect(document.activeElement).toBe(screen.getByLabelText("勘定科目 1"));
  });

  it("日本語のタグは書けないと分かる (台帳が受け付けないため)", async () => {
    await openForm();

    fill({
      date: "2025-02-05",
      narration: "昼食",
      tags: "日用品",
      postings: [
        { account: "Expenses:Food", amount: "780", currency: "JPY" },
        { account: "Assets:Bank:Yucho" },
      ],
    });
    saveEntry();

    expect(
      screen.getByText(MESSAGES.ja.entry.problems.label_name),
    ).toBeTruthy();
    expect(screen.queryByText(MESSAGES.ja.entry.savedTo("main.beancount"))).toBeNull();
  });

  it("open していない勘定科目でも記録は残せる (誤りは台帳の側に出る)", async () => {
    await openForm();

    fill({
      date: "2025-02-05",
      narration: "医者",
      postings: [
        { account: "Expenses:Medical", amount: "1200", currency: "JPY" },
        { account: "Assets:Bank:Yucho" },
      ],
    });
    saveEntry();

    expect(await screen.findByText(MESSAGES.ja.entry.savedTo("main.beancount"))).toBeTruthy();
    expect(
      screen.getByRole("link", { name: /エラー/ }).textContent,
    ).toContain("1");
  });
});

describe("台帳のテキストが壊れているとき", () => {
  it("書かずに、先にエディタで直すよう伝える", async () => {
    await openForm({
      ...LEDGER,
      "main.beancount": `${LEDGER["main.beancount"]}\n2025-03-01 ??? 壊れた行\n`,
    });

    fill({
      date: "2025-03-05",
      narration: "昼食",
      postings: [
        { account: "Expenses:Food", amount: "780", currency: "JPY" },
        { account: "Assets:Bank:Yucho" },
      ],
    });
    saveEntry();

    expect(
      await screen.findByText(MESSAGES.ja.entry.ledgerBroken),
    ).toBeTruthy();
    expect(screen.queryByText(MESSAGES.ja.entry.savedTo("main.beancount"))).toBeNull();
  });
});

describe("口座を開く", () => {
  it("開いた口座は台帳に書かれ、次の記入では候補に出る", async () => {
    await openForm();

    chooseKind("開設");
    fillHead("2025-01-02", "Assets:Cash");
    fireEvent.change(screen.getByLabelText("通貨"), {
      target: { value: "JPY" },
    });
    saveEntry();
    await screen.findByText(MESSAGES.ja.entry.savedTo("main.beancount"));

    expect(await readInEditor("main.beancount")).toContain(
      "2025-01-02 open Assets:Cash JPY",
    );

    fireEvent.click(
      screen.getAllByRole("button", { name: "仕訳を追加" })[0],
    );
    const account = screen.getByLabelText("勘定科目 1");
    fireEvent.change(account, { target: { value: "Assets:Ca" } });
    expect(suggested()).toContain("Assets:Cash");
  });

  it("候補は打ちながら絞れて、上下と Enter で選べる", async () => {
    await openForm();

    const account = screen.getByLabelText("勘定科目 1");
    fireEvent.change(account, { target: { value: "food" } });

    // 途中の語でも引ける (Expenses:Food)
    expect(suggested()).toEqual(["Expenses:Food"]);

    // 下を押して選び、Enter で確かめる。記入はまだ保存されない
    fireEvent.keyDown(account, { key: "ArrowDown" });
    fireEvent.keyDown(account, { key: "Enter" });

    expect((account as HTMLInputElement).value).toBe("Expenses:Food");
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(screen.queryByText(MESSAGES.ja.entry.savedTo("main.beancount"))).toBeNull();
  });

  it("候補が出ているとき、Tab でも選べる (そのまま次の欄へ移る)", async () => {
    await openForm();

    const account = screen.getByLabelText("勘定科目 1");
    fireEvent.change(account, { target: { value: "food" } });
    fireEvent.keyDown(account, { key: "Tab" });

    expect((account as HTMLInputElement).value).toBe("Expenses:Food");
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("変換を確める Enter では候補を選ばない", async () => {
    await openForm();

    const payee = screen.getByLabelText<HTMLInputElement>("取引先");
    fireEvent.compositionStart(payee);
    fireEvent.change(payee, { target: { value: "スー" } });

    // 候補は出ているが、この Enter は変換を確めるためのもの
    expect(suggested()).toContain("スーパー");
    fireEvent.keyDown(payee, { key: "Enter" });
    expect(payee.value).toBe("スー");

    // 確まったところで、あらためて候補から選べる
    fireEvent.compositionEnd(payee, { target: { value: "スーパー" } });
    expect(payee.value).toBe("スーパー");
  });

  it("支払先は、何も打っていないうちは候補を出さない (Tab で素通りできる)", async () => {
    await openForm();

    const payee = screen.getByLabelText("取引先");
    fireEvent.focus(payee);

    // 空欄のままなので候補は無く、Tab は何も選ばずに次の欄へ抜ける
    expect(screen.queryByRole("listbox")).toBeNull();
    fireEvent.keyDown(payee, { key: "Tab" });
    expect((payee as HTMLInputElement).value).toBe("");

    // 一字でも打てば、そこからは候補が出る
    fireEvent.change(payee, { target: { value: "スー" } });
    expect(suggested()).toContain("スーパー");
  });

  it("勘定科目は、何も打っていなくても候補を出す", async () => {
    await openForm();

    fireEvent.focus(screen.getByLabelText("勘定科目 1"));

    expect(suggested()).toContain("Expenses:Food");
  });

  it("通貨は複数書ける (空白でもカンマでも区切れる)", async () => {
    await openForm();

    chooseKind("開設");
    fillHead("2025-01-02", "Assets:Bank:Foreign");
    fireEvent.change(screen.getByLabelText("通貨"), {
      target: { value: "JPY USD" },
    });
    saveEntry();
    await screen.findByText(MESSAGES.ja.entry.savedTo("main.beancount"));

    expect(await readInEditor("main.beancount")).toContain(
      "2025-01-02 open Assets:Bank:Foreign JPY,USD",
    );
  });

  it("通貨を書かなければ、その口座の通貨は限らない", async () => {
    await openForm();

    chooseKind("開設");
    fillHead("2025-01-02", "Assets:Cash");
    fireEvent.change(screen.getByLabelText("通貨"), { target: { value: "" } });
    saveEntry();
    await screen.findByText(MESSAGES.ja.entry.savedTo("main.beancount"));

    const text = await readInEditor("main.beancount");
    expect(text).toContain("2025-01-02 open Assets:Cash");
    expect(text).not.toContain("Assets:Cash JPY");
  });
});

describe("口座を閉じる", () => {
  it("日付と勘定科目だけで書ける", async () => {
    await openForm();

    chooseKind("閉鎖");

    // 取引の欄は出ていない
    expect(screen.queryByLabelText("取引先")).toBeNull();
    expect(screen.queryByLabelText("金額")).toBeNull();

    fillHead("2025-06-30", "Expenses:Rent");
    saveEntry();
    await screen.findByText(MESSAGES.ja.entry.savedTo("main.beancount"));

    expect(await readInEditor("main.beancount")).toContain(
      "2025-06-30 close Expenses:Rent",
    );
  });
});

describe("残高を確認する", () => {
  it("通帳と合っていれば、そのまま書けて誤りも増えない", async () => {
    await openForm();

    chooseKind("残高");
    fillHead("2025-01-29", "Assets:Bank:Yucho");
    // 通貨は台帳の運用通貨が入っているので、打たずに保存できる
    fireEvent.change(screen.getByLabelText("金額"), {
      target: { value: "315,800" },
    });
    saveEntry();
    await screen.findByText(MESSAGES.ja.entry.savedTo("main.beancount"));

    // 打ち込んだ桁区切りは落として書く
    expect(await readInEditor("main.beancount")).toContain(
      "2025-01-29 balance Assets:Bank:Yucho 315800 JPY",
    );
    expect(screen.getByRole("link", { name: /エラー/ }).textContent).toBe("エラー");
  });

  it("保存すると勘定科目の欄に移る (取引の支払先にあたる欄)", async () => {
    await openForm();

    chooseKind("残高");
    fillHead("2025-01-29", "Assets:Bank:Yucho");
    fireEvent.change(screen.getByLabelText("金額"), {
      target: { value: "315800" },
    });
    saveEntry();
    await screen.findByText(MESSAGES.ja.entry.savedTo("main.beancount"));

    expect(document.activeElement).toBe(screen.getByLabelText("勘定科目"));
  });

  it("食い違っていても記録は残り、誤りとして知らされる", async () => {
    await openForm();

    chooseKind("残高");
    fillHead("2025-01-29", "Assets:Bank:Yucho");
    fireEvent.change(screen.getByLabelText("金額"), {
      target: { value: "300000" },
    });
    saveEntry();

    expect(await screen.findByText(MESSAGES.ja.entry.savedTo("main.beancount"))).toBeTruthy();
    expect(screen.getByRole("link", { name: /エラー/ }).textContent).toContain(
      "1",
    );
  });

  it("金額を打ち忘れたら、その欄で止まる", async () => {
    await openForm();

    chooseKind("残高");
    fillHead("2025-01-29", "Assets:Bank:Yucho");
    saveEntry();

    expect(screen.getByText(MESSAGES.ja.entry.problems.missing)).toBeTruthy();
    expect(screen.queryByText(MESSAGES.ja.entry.savedTo("main.beancount"))).toBeNull();
  });
});

describe("残高を調整する", () => {
  it("補填元を選んで書くと、pad の行が台帳に入る", async () => {
    await openForm();

    chooseKind("残高調整");

    // 金額は打たない。差額は次の残高の確認との差から台帳が決める
    expect(screen.queryByLabelText("金額")).toBeNull();

    fillHead("2025-01-01", "Assets:Bank:Yucho");
    fireEvent.change(screen.getByLabelText("補填元"), {
      target: { value: "Equity:Opening-Balances" },
    });
    saveEntry();
    await screen.findByText(MESSAGES.ja.entry.savedTo("main.beancount"));

    expect(await readInEditor("main.beancount")).toContain(
      "2025-01-01 pad Assets:Bank:Yucho Equity:Opening-Balances",
    );
  });

  it("補填元も、勘定科目の候補から選べる", async () => {
    await openForm();

    chooseKind("残高調整");
    fillHead("2025-01-01", "Assets:Bank:Yucho");
    // 勘定科目の欄から離れる。出しっぱなしの候補と混ざらないように
    fireEvent.blur(screen.getByLabelText("勘定科目"));

    const source = screen.getByLabelText("補填元");
    fireEvent.change(source, { target: { value: "salary" } });
    expect(suggested()).toEqual(["Income:Salary"]);

    fireEvent.keyDown(source, { key: "ArrowDown" });
    fireEvent.keyDown(source, { key: "Enter" });
    saveEntry();
    await screen.findByText(MESSAGES.ja.entry.savedTo("main.beancount"));

    expect(await readInEditor("main.beancount")).toContain(
      "2025-01-01 pad Assets:Bank:Yucho Income:Salary",
    );
  });

  it("補填元が空のままでは書かせない", async () => {
    await openForm();

    chooseKind("残高調整");
    fillHead("2025-01-01", "Assets:Bank:Yucho");
    saveEntry();

    expect(screen.getByText(MESSAGES.ja.entry.problems.missing)).toBeTruthy();
    expect(screen.queryByText(MESSAGES.ja.entry.savedTo("main.beancount"))).toBeNull();
  });
});

describe("種別を選び直す", () => {
  it("取引に戻すと、明細の表がまた出る", async () => {
    await openForm();

    chooseKind("残高");
    expect(screen.queryByLabelText("勘定科目 1")).toBeNull();

    chooseKind("取引");
    expect(screen.getByLabelText("勘定科目 1")).toBeTruthy();
  });

  it("矢印キーで隣の種別へ移れる", async () => {
    await openForm();

    const transaction = screen.getByRole("tab", { name: "取引" });
    transaction.focus();
    fireEvent.keyDown(transaction, { key: "ArrowRight" });

    const balance = screen.getByRole("tab", { name: "残高" });
    expect(balance.getAttribute("aria-selected")).toBe("true");
    expect(document.activeElement).toBe(balance);
    // 残高の欄に入れ替わっている
    expect(screen.getByLabelText("勘定科目")).toBeTruthy();
    expect(screen.queryByLabelText("勘定科目 1")).toBeNull();
  });

  it("日付は種別を変えても残る (同じ日の記入を続けて打てる)", async () => {
    await openForm();

    fireEvent.change(screen.getByLabelText("日付"), {
      target: { value: "2025-02-05" },
    });
    chooseKind("開設");

    expect(screen.getByLabelText("日付")).toHaveProperty("value", "2025-02-05");
  });
});

describe("根の名前を変えた台帳", () => {
  const RENAMED: FileMap = {
    "main.beancount": `option "title" "家計簿"
option "operating_currency" "JPY"
option "name_assets" "資産"
option "name_expenses" "費用"

1999-01-01 custom "boki-option" "language" "ja"

2025-01-01 open 資産:銀行 JPY
2025-01-01 open 費用:食費 JPY
`,
  };

  it("台帳が使っている名前の勘定科目で記入できる", async () => {
    await openForm(RENAMED);

    fill({
      date: "2025-02-05",
      narration: "昼食",
      postings: [
        { account: "費用:食費", amount: "780", currency: "JPY" },
        { account: "資産:銀行" },
      ],
    });
    saveEntry();

    expect(await screen.findByText(MESSAGES.ja.entry.savedTo("main.beancount"))).toBeTruthy();
    expect(await readInEditor("main.beancount")).toContain("費用:食費");
  });

  it("名前を変えたあとの英語名は、その台帳の名前を挙げて断る", async () => {
    await openForm(RENAMED);

    fill({
      date: "2025-02-05",
      narration: "昼食",
      postings: [
        { account: "Expenses:Food", amount: "780", currency: "JPY" },
        { account: "資産:銀行" },
      ],
    });
    saveEntry();

    expect(
      screen.getByText(
        MESSAGES.ja.entry.problems.account_name([
          "資産",
          "Liabilities",
          "Equity",
          "Income",
          "費用",
        ]),
      ),
    ).toBeTruthy();
    expect(screen.queryByText(MESSAGES.ja.entry.savedTo("main.beancount"))).toBeNull();
  });
});

describe("入力中の認知支援 (貸借サマリとプレビュー)", () => {
  it("空欄に自動補完される金額と、生成される Beancount テキストを保存前に確認できる", async () => {
    await openForm();

    fill({
      date: "2025-02-05",
      payee: "コンビニ",
      narration: "昼食",
      postings: [
        { account: "Expenses:Food", amount: "780", currency: "JPY" },
        { account: "Assets:Bank:Yucho" },
      ],
    });

    expect(
      screen.getByText(MESSAGES.ja.entry.autoFill("-780 JPY")),
    ).toBeTruthy();

    fireEvent.click(screen.getByText(MESSAGES.ja.entry.preview));
    expect(document.querySelector(".entry-preview pre")?.textContent).toContain(
      '2025-02-05 * "コンビニ" "昼食"',
    );
  });

  it("全明細の金額を入れたときは貸借一致または差額を知らせる", async () => {
    await openForm();

    fill({
      date: "2025-02-05",
      narration: "昼食",
      postings: [
        { account: "Expenses:Food", amount: "780", currency: "JPY" },
        { account: "Assets:Bank:Yucho", amount: "-700", currency: "JPY" },
      ],
    });
    expect(
      screen.getByText(MESSAGES.ja.entry.imbalance("80 JPY")),
    ).toBeTruthy();

    fireEvent.change(screen.getByLabelText("金額 2"), {
      target: { value: "-780" },
    });
    expect(screen.getByText(MESSAGES.ja.entry.balanced)).toBeTruthy();
  });
});
