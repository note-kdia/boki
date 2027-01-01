import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it } from "vitest";

import { App } from "../App";
import { LedgerProvider } from "../ledger/LedgerProvider";
import type { FileMap } from "../ledger/rustledger";
import { openTestLedger } from "../test/ledgerHarness";
import { MESSAGES } from "../ui/messages";
import { rememberImport } from "./session";

/**
 * カードの明細を取り込む一連の操作。
 *
 * ファイルを投げ込み、読み方 (プロファイル) を決め、行を一つずつ記入フォームへ
 * 送って台帳に書く。書いた行が「台帳にあり」に変わるところまでを一つの筋として
 * 見る。判定は台帳のテキストから毎回導く。
 */

const m = MESSAGES.ja;

const LEDGER: FileMap = {
  "main.beancount": `option "title" "家計簿"
option "operating_currency" "JPY"

1999-01-01 custom "boki-option" "language" "ja"

include "accounts.beancount"
`,
  "accounts.beancount": `2026-01-01 open Liabilities:Card  JPY
2026-01-01 open Assets:Bank:Yucho JPY
2026-01-01 open Expenses:Food     JPY
`,
};

/** 一枚に残高払いとカード払いが混ざる明細のための口座。 */
const PAYPAY_LEDGER: FileMap = {
  ...LEDGER,
  "accounts.beancount": `${LEDGER["accounts.beancount"]}2026-01-01 open Assets:EMoney:PayPay JPY
2026-01-01 open Liabilities:Card:PayPay JPY
`,
};

function fixture(name: string): File {
  const bytes = readFileSync(resolve(process.cwd(), "src/import/fixtures", name));
  return new File([new Uint8Array(bytes)], name, { type: "text/csv" });
}

let ledgers = 0;

async function openImport(name = `import-test-${ledgers++}`, files: FileMap = LEDGER) {
  render(
    <MemoryRouter initialEntries={["/import"]}>
      <LedgerProvider
        open={() => openTestLedger({ name, files, entryPoint: "main.beancount" })}
      >
        <App />
      </LedgerProvider>
    </MemoryRouter>,
  );
  // 台帳が組み上がるまで画面は出ない。開き直したときはファイルの名前が出ていて
  // 投げ込む前の文言では待てないので、投げ込む口そのものが出るのを待つ
  await waitFor(() => expect(fileField()).not.toBeNull());
}

function fileField(): HTMLInputElement | null {
  return document.querySelector<HTMLInputElement>('input[type="file"]');
}

/** 明細を投げ込む。投入口にその名前が出たら、読める状態になっている。 */
async function drop(name: string) {
  const input = fileField();
  if (input === null) throw new Error("The import page has no file field");
  fireEvent.change(input, { target: { files: [fixture(name)] } });
  await screen.findByText(name);
}

/** 帯に並んでいる、そのプロファイルに溜めてある明細。 */
function statements(): string[] {
  const select = screen.queryByLabelText(m.csvImport.statement);
  if (select === null) return [];
  return within(select)
    .getAllByRole("option")
    .map((option) => (option as HTMLOptionElement).value)
    .filter((value) => value !== "");
}

/** 見出しの列に、何として読むかを割り当てる。 */
function readAs(column: string, role: string) {
  fireEvent.change(screen.getByLabelText(column), { target: { value: role } });
}

function fill(label: string, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}

async function makeCardProfile() {
  fill(m.csvImport.name, "カード");
  fill(m.csvImport.skip, "5");
  fill(m.csvImport.account, "Liabilities:Card");
  readAs("ご利用日", "date");
  readAs("ご利用先など", "description");
  readAs("ご利用金額(￥)", "outflow");
  fireEvent.click(screen.getByRole("button", { name: m.csvImport.create }));
  await screen.findByText(m.csvImport.columns.amount);
}

/** 銀行の明細。残高の列を持つ。 */
async function makeBankProfile() {
  fill(m.csvImport.name, "銀行");
  fill(m.csvImport.skip, "7");
  fill(m.csvImport.account, "Assets:Bank:Yucho");
  readAs("取引日", "date");
  readAs("受入金額（円）", "inflow");
  readAs("払出金額（円）", "outflow");
  readAs("詳細２", "description");
  readAs("現在（貸付）高", "balance");
  fireEvent.click(screen.getByRole("button", { name: m.csvImport.create }));
  await screen.findByText(m.csvImport.columns.amount);
}

beforeEach(() => rememberImport(undefined));

describe("書いた直後の取り消し", () => {
  it("取り込み画面で取り消すと、書いた一件が台帳から消える", async () => {
    await openImport();
    await drop("card.csv");
    await makeCardProfile();
    fireEvent.click(screen.getAllByRole("button", { name: m.csvImport.write })[0]);

    await screen.findByLabelText(m.entry.date);
    fireEvent.change(screen.getByLabelText(`${m.entry.account} 2`), {
      target: { value: "Expenses:Food" },
    });
    fireEvent.click(screen.getByRole("button", { name: m.entry.save }));
    await screen.findByText(m.entry.savedTo("main.beancount"));
    await waitFor(() => {
      expect(screen.getAllByText(m.csvImport.inLedger)).toHaveLength(1);
    });

    fireEvent.click(screen.getByRole("button", { name: m.entry.cancelSaved }));

    // 台帳が保存の直前に戻るので、印も消える
    await waitFor(() => {
      expect(screen.queryByText(m.csvImport.inLedger)).toBeNull();
    });
  });
});

describe("見込みと重なった行", () => {
  it("予測にありと出て、実績はこれから書ける", async () => {
    // 自販機の 200 円を、先に見込みとして書いてある台帳
    const withForecast: FileMap = {
      ...LEDGER,
      "main.beancount": `${LEDGER["main.beancount"]}
2026-07-16 # "ミホンジハンキ" "見込み"
  Expenses:Food          200 JPY
  Liabilities:Card
`,
    };
    await openImport(undefined, withForecast);
    await drop("card.csv");
    await makeCardProfile();

    // 三行のうち一行が見込みと重なる。それでも実績は書けるままにする
    expect(screen.getAllByText(m.csvImport.inForecast)).toHaveLength(1);
    expect(screen.queryByText(m.csvImport.inLedger)).toBeNull();
    expect(screen.getAllByRole("button", { name: m.csvImport.write })).toHaveLength(6);
  });
});

describe("実績が台帳にある行を隠す", () => {
  it("隠したことを覚えていて、開き直しても隠したまま並ぶ", async () => {
    // 自販機の 200 円を、一行だけ書いてある台帳
    const withWritten: FileMap = {
      ...LEDGER,
      "main.beancount": `${LEDGER["main.beancount"]}
2026-07-16 * "ミホンジハンキ" ""
  Expenses:Food          200 JPY
  Liabilities:Card
`,
    };
    await openImport("import-hide", withWritten);
    await drop("card.csv");
    await makeCardProfile();

    fireEvent.click(screen.getByLabelText(m.csvImport.hideImported));
    expect(screen.getAllByRole("row").slice(1)).toHaveLength(5);

    // アプリを開き直す。明細は溜めてあるところから選び直す
    cleanup();
    rememberImport(undefined);
    await openImport("import-hide", withWritten);
    await waitFor(() => expect(statements()).toEqual(["card.csv"]));
    fireEvent.change(screen.getByLabelText(m.csvImport.statement), {
      target: { value: "card.csv" },
    });

    const hide = await screen.findByLabelText(m.csvImport.hideImported);
    expect(hide).toHaveProperty("checked", true);
    expect(screen.getAllByRole("row").slice(1)).toHaveLength(5);
  });
});

describe("残高の宣言", () => {
  it("その日の残高を、翌日の日付で記入フォームに持っていく", async () => {
    await openImport();
    await drop("bank.csv");
    await makeBankProfile();

    const balances = screen.getAllByRole("button", { name: m.csvImport.balance });
    // 8/1 は二行あるが、残高を書けるのはその日の最後の行だけ
    expect(balances).toHaveLength(3);
    fireEvent.click(balances[0]);

    await screen.findByLabelText(m.entry.date);
    expect(screen.getByLabelText(m.entry.date)).toHaveProperty("value", "2026-08-02");
    expect(screen.getByLabelText(m.entry.account)).toHaveProperty(
      "value",
      "Assets:Bank:Yucho",
    );
    expect(screen.getByLabelText(m.entry.amount)).toHaveProperty("value", "6890");
  });
});

describe("読み方を直す", () => {
  it("摘要にもう一列足すと、行の摘要が変わる", async () => {
    await openImport();
    await drop("card.csv");
    await makeCardProfile();

    fireEvent.click(screen.getByRole("button", { name: m.csvImport.editProfile }));
    await screen.findByLabelText(m.csvImport.name);
    readAs("摘要", "description");
    fireEvent.click(screen.getByRole("button", { name: m.csvImport.saveProfile }));

    // 自販機の三行が、どれも摘要の続きを持つようになる
    expect(await screen.findAllByText("ミホンジハンキ〔飲料自販機 Sample Payご利用分")).toHaveLength(3);
  });

  it("消すと、読み方を決めるところに戻る", async () => {
    await openImport();
    await drop("card.csv");
    await makeCardProfile();

    fireEvent.click(screen.getByRole("button", { name: m.csvImport.removeProfile }));
    const confirm = screen.getByRole("dialog");
    fireEvent.click(
      within(confirm).getByRole("button", { name: m.csvImport.removeProfile }),
    );

    // 明細はそのままで、読み方だけが無くなる
    await screen.findByLabelText(m.csvImport.name);
    expect(screen.queryByRole("button", { name: m.csvImport.write })).toBeNull();
  });
});

describe("相手科目の決め方", () => {
  it("ルールを足すと、当たった行の相手科目が埋まる", async () => {
    await openImport();
    await drop("card.csv");
    await makeCardProfile();

    // 自販機の行は三つとも同じ店。一つ書けば、残りも同じ科目になる
    fireEvent.click(screen.getAllByRole("button", { name: m.csvImport.rule })[0]);
    fireEvent.change(screen.getByLabelText(`${m.csvImport.conditionValue} 1`), {
      target: { value: "ミホンジハンキ" },
    });
    fireEvent.change(screen.getByLabelText(m.csvImport.ruleAccount), {
      target: { value: "Expenses:Food" },
    });
    fireEvent.click(screen.getByRole("button", { name: m.csvImport.addRule }));

    await waitFor(() => {
      expect(screen.getAllByText("Expenses:Food")).toHaveLength(3);
    });
  });

  it("条件を足すと当たる範囲が狭まり、その行数が出る", async () => {
    await openImport();
    await drop("card.csv");
    await makeCardProfile();

    fireEvent.click(screen.getAllByRole("button", { name: m.csvImport.rule })[0]);
    // 摘要を店の名前だけにすると、自販機の三行に当たる
    fireEvent.change(screen.getByLabelText(`${m.csvImport.conditionValue} 1`), {
      target: { value: "ミホンジハンキ" },
    });
    expect(screen.getByText(m.csvImport.matching(3))).toBeTruthy();

    // 日を足して狭める
    fireEvent.click(screen.getByRole("button", { name: m.csvImport.addCondition }));
    fireEvent.change(screen.getByLabelText(`${m.csvImport.condition} 2`), {
      target: { value: "day" },
    });
    fireEvent.change(screen.getByLabelText(`${m.csvImport.dayFrom} 2`), {
      target: { value: "20" },
    });

    expect(screen.getByText(m.csvImport.matching(0))).toBeTruthy();
  });

  it("摘要を空にして足すと、当たった行の摘要が消える", async () => {
    await openImport();
    await drop("card.csv");
    await makeCardProfile();

    fireEvent.click(screen.getAllByRole("button", { name: m.csvImport.rule })[0]);
    fireEvent.change(screen.getByLabelText(m.csvImport.ruleAccount), {
      target: { value: "Expenses:Food" },
    });
    fireEvent.change(screen.getByLabelText(m.csvImport.fields.payee), {
      target: { value: "ミホンジハンキ" },
    });
    // 支払先と摘要が同じことを二度言わないように、摘要は空にする
    fireEvent.change(screen.getByLabelText(m.csvImport.fields.description), {
      target: { value: "" },
    });
    fireEvent.click(screen.getByRole("button", { name: m.csvImport.addRule }));

    await waitFor(() => {
      expect(screen.getAllByText("ミホンジハンキ")).toHaveLength(3);
    });
    expect(screen.queryByText("ミホンジハンキ〔飲料自販機")).toBeNull();
  });

  it("プロファイルもルールも台帳に残り、開き直しても使える", async () => {
    await openImport("import-restart");
    await drop("card.csv");
    await makeCardProfile();

    fireEvent.click(screen.getAllByRole("button", { name: m.csvImport.rule })[0]);
    fireEvent.change(screen.getByLabelText(m.csvImport.ruleAccount), {
      target: { value: "Expenses:Food" },
    });
    fireEvent.click(screen.getByRole("button", { name: m.csvImport.addRule }));
    const text = m.csvImport.ruleText(
      m.csvImport.conditionText.text(
        m.csvImport.fields.description,
        m.csvImport.hows.contains,
        "ミホンジハンキ〔飲料自販機",
      ),
      [
        "Expenses:Food",
        `${m.csvImport.fields.payee} ${m.csvImport.emptyValue}`,
        `${m.csvImport.fields.description} ミホンジハンキ〔飲料自販機`,
      ].join(" / "),
    );
    await screen.findByText(text);

    // アプリを開き直す。imports.json は台帳ディレクトリにあるので残っている
    cleanup();
    await openImport("import-restart");

    await screen.findByText(text);
    expect(screen.getByLabelText(m.csvImport.profile)).toHaveProperty("value", "カード");

    // ルールの一覧の中の「消す」。プロファイルの「消す」と紛れないように絞る
    fireEvent.click(
      within(screen.getByRole("list")).getByRole("button", { name: m.csvImport.removeRule }),
    );
    await screen.findByText(m.csvImport.noRules);
  });
});

describe("カードの明細を取り込む", () => {
  it("読み方を決めると、明細の行が日付の順に並ぶ", async () => {
    await openImport();
    await drop("card.csv");
    await makeCardProfile();

    const rows = screen.getAllByRole("row").slice(1);
    expect(rows).toHaveLength(6);
    expect(within(rows[0]).getByText("2026-07-16")).toBeTruthy();
    expect(within(rows[0]).getByText("-200")).toBeTruthy();
    // 摘要は全角と半角の揺れを揃えて出す
    expect(within(rows[0]).getByText("ミホンジハンキ〔飲料自販機")).toBeTruthy();
  });

  it("行を記入フォームへ送ると、その口座の増減として欄が埋まっている", async () => {
    await openImport();
    await drop("card.csv");
    await makeCardProfile();

    fireEvent.click(screen.getAllByRole("button", { name: m.csvImport.write })[0]);

    await screen.findByLabelText(m.entry.date);
    expect(screen.getByLabelText(m.entry.date)).toHaveProperty("value", "2026-07-16");
    // 確定しているのは口座の増減だけ。相手科目は人が選ぶ
    expect(screen.getByLabelText(`${m.entry.account} 1`)).toHaveProperty(
      "value",
      "Liabilities:Card",
    );
    expect(screen.getByLabelText(`${m.entry.amount} 1`)).toHaveProperty("value", "-200");
    expect(screen.getByLabelText(`${m.entry.account} 2`)).toHaveProperty("value", "");
  });

  it("保存すると取り込み画面に戻り、書いた行が台帳にありになる", async () => {
    await openImport();
    await drop("card.csv");
    await makeCardProfile();
    fireEvent.click(screen.getAllByRole("button", { name: m.csvImport.write })[0]);

    await screen.findByLabelText(m.entry.date);
    fireEvent.change(screen.getByLabelText(`${m.entry.account} 2`), {
      target: { value: "Expenses:Food" },
    });
    fireEvent.click(screen.getByRole("button", { name: m.entry.save }));

    // 次にすることは次の行なので、書いたら取り込みの一覧へ返る
    await screen.findByText(m.entry.savedTo("main.beancount"));

    // 同じ日に同じ額の行が三つあるうち、書いた一件だけに印が付く
    await waitFor(() => {
      expect(screen.getAllByText(m.csvImport.inLedger)).toHaveLength(1);
    });
    // 印は知らせで、止めはしない。判定が外すこともあるので人が決める
    expect(screen.getAllByRole("button", { name: m.csvImport.write })).toHaveLength(6);
  });
});

describe("見出しのすぐ下に名義の行がある明細", () => {
  it("見出しの後の行数に名義の行を数えると、明細の行だけが日付の順に並ぶ", async () => {
    await openImport();
    await drop("card-holder.csv");
    fill(m.csvImport.name, "名義つきカード");
    fill(m.csvImport.skip, "0");
    fill(m.csvImport.skipAfterHeader, "1");
    fill(m.csvImport.account, "Liabilities:Card");
    readAs("ご利用日", "date");
    readAs("ご利用店名（海外ご利用店名／海外都市名）", "description");
    readAs("ご利用金額（円）", "outflow");
    fireEvent.click(screen.getByRole("button", { name: m.csvImport.create }));
    await screen.findByText(m.csvImport.columns.amount);

    const rows = screen.getAllByRole("row").slice(1);
    expect(rows).toHaveLength(4);
    expect(within(rows[0]).getByText("2026-08-14")).toBeTruthy();
    expect(within(rows[0]).getByText("-1234")).toBeTruthy();
    expect(screen.queryByText(m.csvImport.problems.date)).toBeNull();
  });
});

describe("一枚に複数の口座が混ざる明細", () => {
  /**
   * 取引方法の列で口座を振り分ける。
   *
   * 列を「どの口座か」にすると、その列に出てくる値が多い順に並ぶので、口座を
   * 選ぶだけでよい。値は打てるので、カード番号のように揺れる末尾はその場で削る。
   */
  async function makePayPayProfile() {
    fill(m.csvImport.name, "PayPay");
    fill(m.csvImport.account, "Assets:EMoney:PayPay");
    readAs("取引日", "date");
    readAs("出金金額（円）", "outflow");
    readAs("入金金額（円）", "inflow");
    readAs("取引先", "description");
    readAs("取引方法", "account");

    // 並んだ値はそのままでは 3232 のカードにしか当たらないので、番号を削る
    fill(`${m.csvImport.accountValue} 1`, "クレジット");
    fill(`${m.csvImport.account} 1`, "Liabilities:Card:PayPay");
    fill(`${m.csvImport.account} 2`, "Assets:EMoney:PayPay");
    fill(`${m.csvImport.accountValue} 3`, "PayPayカード");
    fill(`${m.csvImport.account} 3`, "Liabilities:Card:PayPay");

    fireEvent.click(screen.getByRole("button", { name: m.csvImport.create }));
    await screen.findByText(m.csvImport.columns.amount);
  }

  it("列を「どの口座か」にすると、その列の値が多い順に並ぶ", async () => {
    await openImport(undefined, PAYPAY_LEDGER);
    await drop("paypay.csv");
    fill(m.csvImport.name, "PayPay");
    readAs("取引日", "date");
    readAs("取引方法", "account");

    // クレジットの二行が先。残りは明細に出てきた順
    expect(screen.getByLabelText(`${m.csvImport.accountValue} 1`)).toHaveProperty(
      "value",
      "クレジット VISA 3232",
    );
    expect(screen.getByLabelText(`${m.csvImport.accountValue} 2`)).toHaveProperty(
      "value",
      "PayPay残高",
    );
    expect(screen.getByLabelText(`${m.csvImport.accountValue} 3`)).toHaveProperty(
      "value",
      "PayPayカード ゴールド VISA 3232",
    );
  });

  it("値を削っても当たる行数が出るので、削りすぎに気付ける", async () => {
    await openImport(undefined, PAYPAY_LEDGER);
    await drop("paypay.csv");
    fill(m.csvImport.name, "PayPay");
    readAs("取引日", "date");
    readAs("取引方法", "account");

    // カード番号だけを削れば、クレジットの二行に当たる
    fill(`${m.csvImport.accountValue} 1`, "クレジット");
    expect(screen.getAllByText(m.csvImport.matching(2))).toHaveLength(1);

    // 削りすぎると、別のカードで払った行まで同じ口座に入ってしまう
    fill(`${m.csvImport.accountValue} 1`, "VISA");
    expect(screen.getAllByText(m.csvImport.matching(3))).toHaveLength(1);
  });

  it("行ごとに口座が分かれて一覧に出る", async () => {
    await openImport(undefined, PAYPAY_LEDGER);
    await drop("paypay.csv");
    await makePayPayProfile();

    const rows = screen.getAllByRole("row").slice(1);
    // 日付の順。9/27 は受け取りが先、カードの利用が後
    expect(rows.map((row) => within(row).getAllByRole("cell")[3].textContent)).toEqual([
      "Assets:EMoney:PayPay",
      "Liabilities:Card:PayPay",
      "Liabilities:Card:PayPay",
      "Liabilities:Card:PayPay",
    ]);
  });

  it("カードで払った行は、負債の増として記入フォームに渡る", async () => {
    await openImport(undefined, PAYPAY_LEDGER);
    await drop("paypay.csv");
    await makePayPayProfile();

    // 9/27 のマックスバリュ (PayPayカード ゴールド) の行
    fireEvent.click(screen.getAllByRole("button", { name: m.csvImport.write })[1]);

    await screen.findByLabelText(m.entry.date);
    expect(screen.getByLabelText(m.entry.date)).toHaveProperty("value", "2026-09-27");
    expect(screen.getByLabelText(`${m.entry.account} 1`)).toHaveProperty(
      "value",
      "Liabilities:Card:PayPay",
    );
    expect(screen.getByLabelText(`${m.entry.amount} 1`)).toHaveProperty("value", "-1210");
  });

  it("残高で受け取った行は、資産の増として渡る", async () => {
    await openImport(undefined, PAYPAY_LEDGER);
    await drop("paypay.csv");
    await makePayPayProfile();

    fireEvent.click(screen.getAllByRole("button", { name: m.csvImport.write })[0]);

    await screen.findByLabelText(m.entry.date);
    expect(screen.getByLabelText(`${m.entry.account} 1`)).toHaveProperty(
      "value",
      "Assets:EMoney:PayPay",
    );
    expect(screen.getByLabelText(`${m.entry.amount} 1`)).toHaveProperty("value", "800");
  });
});

describe("投げ込んだ明細を溜める", () => {
  /**
   * 明細は `imports/<プロファイル名>/` に残る。台帳ディレクトリの中なので
   * コミットされ、別の端末でも同じものを開いて続きを捌ける。
   */
  it("開き直すと、溜めた明細を帯から選べる", async () => {
    await openImport("import-kept");
    await drop("card.csv");
    await makeCardProfile();

    // アプリを開き直す。画面の記憶は消えるが、明細は台帳ディレクトリに残る
    cleanup();
    rememberImport(undefined);
    await openImport("import-kept");

    await waitFor(() => expect(statements()).toEqual(["card.csv"]));

    // 選べば、落としたときと同じ行が出る
    fireEvent.change(screen.getByLabelText(m.csvImport.statement), {
      target: { value: "card.csv" },
    });
    expect(await screen.findAllByText("ミホンジハンキ〔飲料自販機")).toHaveLength(3);
  });

  it("読み方を選び直しても明細は動かず、移動を押したときだけそのフォルダへ移る", async () => {
    await openImport();
    await drop("card.csv");
    await makeCardProfile();

    // 銀行の明細を、カードのプロファイルを選んだまま落としてしまう
    await drop("bank.csv");
    await waitFor(() => expect(statements()).toEqual(["bank.csv", "card.csv"]));

    // 銀行の読み方を作っても、明細はカードのフォルダに置いたまま
    fireEvent.change(screen.getByLabelText(m.csvImport.profile), { target: { value: "" } });
    await screen.findByLabelText(m.csvImport.name);
    await makeBankProfile();
    await screen.findByRole("button", { name: m.csvImport.moveStatement("銀行") });

    fireEvent.change(screen.getByLabelText(m.csvImport.profile), {
      target: { value: "カード" },
    });
    await waitFor(() => expect(statements()).toEqual(["bank.csv", "card.csv"]));
    // カードのフォルダにある明細を開いているので、移す先は無い
    expect(screen.queryByRole("button", { name: m.csvImport.moveStatement("カード") })).toBeNull();

    // 銀行に選び直して移動を押すと、その明細だけが銀行のフォルダへ移る
    fireEvent.change(screen.getByLabelText(m.csvImport.profile), {
      target: { value: "銀行" },
    });
    fireEvent.click(
      await screen.findByRole("button", { name: m.csvImport.moveStatement("銀行") }),
    );
    await waitFor(() => expect(statements()).toEqual(["bank.csv"]));
    expect(screen.queryByRole("button", { name: m.csvImport.moveStatement("銀行") })).toBeNull();

    fireEvent.change(screen.getByLabelText(m.csvImport.profile), {
      target: { value: "カード" },
    });
    await waitFor(() => expect(statements()).toEqual(["card.csv"]));
  });

  it("プロファイルを改名すると、溜めた明細も付いてくる", async () => {
    await openImport();
    await drop("card.csv");
    await makeCardProfile();

    fireEvent.click(screen.getByRole("button", { name: m.csvImport.editProfile }));
    await screen.findByLabelText(m.csvImport.name);
    fill(m.csvImport.name, "カード 2026");
    fireEvent.click(screen.getByRole("button", { name: m.csvImport.saveProfile }));

    await waitFor(() => {
      expect(screen.getByLabelText(m.csvImport.profile)).toHaveProperty("value", "カード 2026");
    });
    // 新しい名前のフォルダから並ぶ。開いている明細も付いてきたので、移す先は無い
    await waitFor(() => expect(statements()).toEqual(["card.csv"]));
    expect(
      screen.queryByRole("button", { name: m.csvImport.moveStatement("カード 2026") }),
    ).toBeNull();
  });

  it("フォルダの名前にできない名前は断る", async () => {
    await openImport();
    await drop("card.csv");
    await makeCardProfile();

    fireEvent.click(screen.getByRole("button", { name: m.csvImport.editProfile }));
    await screen.findByLabelText(m.csvImport.name);
    fill(m.csvImport.name, "カード/2026");
    fireEvent.click(screen.getByRole("button", { name: m.csvImport.saveProfile }));

    expect(screen.getByText(m.csvImport.badName)).toBeTruthy();
  });
});
