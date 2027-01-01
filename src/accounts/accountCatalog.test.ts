import { describe, expect, it } from "vitest";

import { DEFAULT_ACCOUNT_ROOTS } from "../ledger/accountRoots";
import type { DirectiveJson } from "../ledger/rustledger";
import {
  buildAccountCatalog,
  defaultAccountsFile,
  filterAccountCatalog,
} from "./accountCatalog";

const DIRECTIVES: DirectiveJson[] = [
  {
    type: "open",
    date: "2024-01-01",
    account: "Assets:Bank:Yucho",
    currencies: ["JPY"],
    location: { file: "accounts.beancount", line: 1, end_line: 1 },
  },
  {
    type: "open",
    date: "2024-01-01",
    account: "Assets:Cash",
    currencies: ["JPY"],
    location: { file: "accounts.beancount", line: 2, end_line: 2 },
  },
  {
    type: "open",
    date: "2024-01-01",
    account: "Expenses:Food",
    currencies: [],
    location: { file: "accounts.beancount", line: 3, end_line: 3 },
  },
  {
    type: "open",
    date: "2024-01-01",
    account: "Expenses:Old",
    currencies: ["JPY"],
    location: { file: "accounts.beancount", line: 4, end_line: 4 },
  },
  {
    type: "close",
    date: "2024-12-31",
    account: "Expenses:Old",
    location: { file: "accounts.beancount", line: 5, end_line: 5 },
  },
  {
    type: "transaction",
    date: "2025-01-10",
    flag: "*",
    narration: "買い物",
    tags: [],
    links: [],
    postings: [
      { account: "Expenses:Food", units: { number: "1000", currency: "JPY" } },
      { account: "Assets:Bank:Yucho" },
    ],
  },
  {
    type: "transaction",
    date: "2025-01-15",
    flag: "*",
    narration: "未定義の科目",
    tags: [],
    links: [],
    postings: [
      { account: "Expenses:Unopened", units: { number: "500", currency: "JPY" } },
      { account: "Assets:Bank:Yucho" },
    ],
  },
];

describe("勘定科目カタログを組み立てる", () => {
  it("open / close / 未使用 / 未定義 / 中継ぎグループを区別してツリー化する", () => {
    const sections = buildAccountCatalog(DIRECTIVES, DEFAULT_ACCOUNT_ROOTS);
    const assets = sections.find((s) => s.root === "Assets")!.node;
    const expenses = sections.find((s) => s.root === "Expenses")!.node;

    // Assets:Bank は open されていない中継ぎグループ
    const bank = assets.children.find((c) => c.account === "Assets:Bank")!;
    expect(bank.status).toBe("group");
    expect(bank.totalTxCount).toBe(2);

    const yucho = bank.children[0];
    expect(yucho.status).toBe("open");
    expect(yucho.txCount).toBe(2);
    expect(yucho.lastUsed).toBe("2025-01-15");

    const cash = assets.children.find((c) => c.account === "Assets:Cash")!;
    expect(cash.status).toBe("open");
    expect(cash.txCount).toBe(0);

    const old = expenses.children.find((c) => c.account === "Expenses:Old")!;
    expect(old.status).toBe("closed");
    expect(old.closeDate).toBe("2024-12-31");

    const unopened = expenses.children.find(
      (c) => c.account === "Expenses:Unopened",
    )!;
    expect(unopened.status).toBe("unopened");
  });

  it("指定した並び順で兄弟を並べる", () => {
    const sections = buildAccountCatalog(DIRECTIVES, DEFAULT_ACCOUNT_ROOTS, {
      Assets: ["Assets:Cash", "Assets:Bank"],
    });
    const assets = sections.find((s) => s.root === "Assets")!.node;

    expect(assets.children.map((c) => c.account)).toEqual([
      "Assets:Cash",
      "Assets:Bank",
    ]);
  });

  it("状態と検索語でツリーを絞り込める", () => {
    const sections = buildAccountCatalog(DIRECTIVES, DEFAULT_ACCOUNT_ROOTS);

    const unused = filterAccountCatalog(sections, { status: "unused" });
    expect(unused.map((s) => s.root)).toEqual(["Assets"]);
    expect(unused[0].node.children.map((c) => c.account)).toEqual([
      "Assets:Cash",
    ]);

    const closed = filterAccountCatalog(sections, { status: "closed" });
    expect(closed.map((s) => s.root)).toEqual(["Expenses"]);
    expect(closed[0].node.children.map((c) => c.account)).toEqual([
      "Expenses:Old",
    ]);

    const byQuery = filterAccountCatalog(sections, { query: "yucho" });
    expect(byQuery.map((s) => s.root)).toEqual(["Assets"]);
    expect(byQuery[0].node.children[0].account).toBe("Assets:Bank");
    expect(byQuery[0].node.children[0].children[0].account).toBe(
      "Assets:Bank:Yucho",
    );
  });

  it("open が最も多く書かれているファイルを既定の書き込み先に選ぶ", () => {
    expect(
      defaultAccountsFile(
        DIRECTIVES,
        ["main.beancount", "accounts.beancount"],
        "main.beancount",
      ),
    ).toBe("accounts.beancount");
  });
});
