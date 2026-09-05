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
 * 見る。判定は台帳のテキストから毎回導くので、画面は何も覚えていない。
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

/** カードの明細を投げ込む。 */
async function drop(name: string) {
  const input = fileField();
  if (input === null) throw new Error("The import page has no file field");
  fireEvent.change(input, { target: { files: [fixture(name)] } });
  await screen.findByLabelText(m.csvImport.name);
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

beforeEach(() => rememberImport(undefined));

describe("相手科目の決め方", () => {
  it("ルールを足すと、当たった行の相手科目が埋まる", async () => {
    await openImport();
    await drop("card.csv");
    await makeCardProfile();

    // 自販機の行は三つとも同じ店。一つ書けば、残りも同じ科目になる
    fireEvent.click(screen.getAllByRole("button", { name: m.csvImport.rule })[0]);
    fireEvent.change(screen.getByLabelText(m.csvImport.ruleWhen), {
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
      "ミホンジハンキ〔飲料自販機",
      m.csvImport.hows.contains,
      "Expenses:Food",
    );
    await screen.findByText(text);

    // アプリを開き直す。imports.json は台帳ディレクトリにあるので残っている
    cleanup();
    await openImport("import-restart");

    await screen.findByText(text);
    expect(screen.getByLabelText(m.csvImport.profile)).toHaveProperty("value", "カード");

    fireEvent.click(screen.getByRole("button", { name: m.csvImport.removeRule }));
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

  it("書いた行は、取り込み画面に戻ると台帳にありになる", async () => {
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

    fireEvent.click(screen.getByRole("link", { name: m.nav.csvImport }));

    // 同じ日に同じ額の行が三つあるうち、書いた一件だけが済みになる
    await waitFor(() => {
      expect(screen.getAllByText(m.csvImport.inLedger)).toHaveLength(1);
    });
    expect(screen.getAllByRole("button", { name: m.csvImport.write })).toHaveLength(5);
  });
});
