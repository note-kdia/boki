import { beforeAll, describe, expect, it } from "vitest";

import { DEFAULT_BOKI_OPTIONS } from "../ledger/bokiOptions";
import { loadRustledger, type BeancountError, type FileMap } from "../ledger/rustledger";
import { createLedgerWorkerCore } from "../ledger/worker/ledgerWorkerCore";
import { addEntry, type AddEntryDeps } from "./addEntry";
import type { EntryDraft } from "./draft";

/**
 * 記入を台帳に書き足す手順の仕様。
 *
 * 本物の rustledger を通し、書いたものが台帳として読み返せるところまで見る。
 * 守りは一つだけ (パースの通る台帳にしか書かない) で、検証エラーは止めない、
 * という切り分けがここの主題。
 */

type Ledger = {
  deps: AddEntryDeps;
  /** いま保存されているテキスト。 */
  read(path: string): string;
  /** 保存済みの台帳を組み直したときの誤り。 */
  errors(): BeancountError[];
};

let openLedger: (files: FileMap) => Ledger;

beforeAll(async () => {
  const core = createLedgerWorkerCore(await loadRustledger());
  const entryPoint = "main.beancount";

  openLedger = (initial) => {
    const files: FileMap = { ...initial };

    const build = () => {
      const response = core.handle({ type: "build", files, entryPoint });
      if (response.type !== "snapshot") throw new Error("台帳を組めなかった");
      return response.snapshot;
    };

    // 保存のたびに組み直すので、誤りも根の名前も最新のものを見る
    let snapshot = build();

    return {
      read: (path) => files[path],
      errors: () => snapshot.errors,
      deps: {
        get files() {
          return { ...files };
        },
        target: entryPoint,
        get roots() {
          return snapshot.accountRoots;
        },
        currencyColumn: DEFAULT_BOKI_OPTIONS.currencyColumn,
        get errors() {
          return snapshot.errors;
        },
        check: async (path, content) => {
          const response = core.handle({
            type: "check",
            files: { ...files, [path]: content },
            entryPoint,
          });
          if (response.type !== "errors") throw new Error("確かめられなかった");
          return response.errors;
        },
        save: async (path, content) => {
          files[path] = content;
          snapshot = build();
        },
      },
    };
  };
});

const sound = [
  "2024-01-01 open Assets:Bank:Yucho",
  "2024-01-01 open Expenses:Food",
  "",
  '2025-01-28 * "スーパー" "食料品"',
  "  Expenses:Food         4200 JPY",
  "  Assets:Bank:Yucho",
  "",
].join("\n");

const rent: EntryDraft = {
  type: "transaction",
  date: "2025-01-27",
  flag: "*",
  payee: "大家",
  narration: "2月分家賃",
  tags: [],
  links: [],
  postings: [
    { account: "Expenses:Rent", amount: "85000", currency: "JPY" },
    { account: "Assets:Bank:Yucho", amount: "", currency: "" },
  ],
};

describe("記入を書き足す", () => {
  it("書いたものがテキストに日付順で入り、台帳として読み返せる", async () => {
    const ledger = openLedger({
      "main.beancount": sound.replace(
        "open Expenses:Food",
        "open Expenses:Food\n2024-01-01 open Expenses:Rent",
      ),
    });

    const result = await addEntry(rent, ledger.deps);

    expect(result).toEqual({ status: "saved" });
    expect(ledger.read("main.beancount")).toContain(
      [
        '2025-01-27 * "大家" "2月分家賃"',
        "  Expenses:Rent                85000 JPY",
        "  Assets:Bank:Yucho",
      ].join("\n"),
    );
    expect(ledger.errors()).toEqual([]);
  });

  it("続けて何件書いても、テキストは日付順のまま", async () => {
    const ledger = openLedger({
      "main.beancount": sound.replace(
        "open Expenses:Food",
        "open Expenses:Food\n2024-01-01 open Expenses:Rent",
      ),
    });

    await addEntry(rent, ledger.deps);
    await addEntry({ ...rent, date: "2025-01-26", narration: "1月分管理費" }, ledger.deps);

    const dates = ledger
      .read("main.beancount")
      .split("\n")
      .flatMap((line) => line.match(/^2025-\d{2}-\d{2}/) ?? []);
    expect(dates).toEqual(["2025-01-26", "2025-01-27", "2025-01-28"]);
  });
});

describe("台帳の誤りとの付き合い方", () => {
  it("open していない勘定科目でも書ける (誤りは台帳に残り、誤り一覧で直す)", async () => {
    const ledger = openLedger({ "main.beancount": sound });

    const result = await addEntry(rent, ledger.deps);

    expect(result).toEqual({ status: "saved" });
    expect(ledger.read("main.beancount")).toContain("2月分家賃");
    expect(ledger.errors().map((error) => error.message)).toContain(
      "Account Expenses:Rent was never opened",
    );
  });

  it("テキストが壊れている台帳には書かず、直してもらう", async () => {
    const ledger = openLedger({
      "main.beancount": `${sound}\n2025-02-01 ??? 壊れた行\n`,
    });
    const before = ledger.read("main.beancount");

    const result = await addEntry(rent, ledger.deps);

    expect(result.status).toBe("ledger_broken");
    expect(ledger.read("main.beancount")).toBe(before);
  });

  it("確かめていない記入を書こうとしたら、要求として処理しない", async () => {
    const ledger = openLedger({ "main.beancount": sound });

    await expect(
      addEntry({ ...rent, date: "2025/01/27" }, ledger.deps),
    ).rejects.toThrow(/unchecked entry/);
  });

  it("台帳にないファイルには書かない", async () => {
    const ledger = openLedger({ "main.beancount": sound });

    await expect(
      addEntry(rent, { ...ledger.deps, target: "2025.beancount" }),
    ).rejects.toThrow(/2025.beancount/);
  });
});
