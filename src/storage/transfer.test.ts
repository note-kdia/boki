import { describe, expect, it } from "vitest";

import { loadRustledger } from "../ledger/rustledger";
import { installSampleLedger, openFileStore } from "./fileStore";
import {
  exportLedgerArchive,
  importLedgerFiles,
  readLedgerArchive,
  type ImportableFile,
} from "./transfer";

/**
 * 手元の beancount ファイルを boki に持ち込み、また持ち出せることを確かめる。
 *
 * local-first なので、利用者はいつでも自分のテキストを取り出せなければならない。
 * 取り出したものを別のブラウザで取り込めば同じ台帳になる、が満たすべき仕様。
 */

let counter = 0;
const freshStore = () => openFileStore(`boki-transfer-test-${counter++}`);

const asImportable = (name: string, content: string): ImportableFile => ({
  name,
  text: () => Promise.resolve(content),
});

describe("手元のファイルを取り込む", () => {
  it("既存の台帳一式を取り込むと、main.beancount が入口になる", async () => {
    const store = await freshStore();

    const result = await importLedgerFiles(store, [
      asImportable("main.beancount", 'include "accounts.beancount"\n'),
      asImportable("accounts.beancount", "2025-01-01 open Assets:Cash JPY\n"),
    ]);

    expect(result.imported.sort()).toEqual([
      "accounts.beancount",
      "main.beancount",
    ]);
    expect(result.entryPoint).toBe("main.beancount");
    expect(await store.getEntryPoint()).toBe("main.beancount");
  });

  it("1 ファイルだけの台帳なら、それが入口になる", async () => {
    const store = await freshStore();

    const result = await importLedgerFiles(store, [
      asImportable("kakeibo.beancount", "2025-01-01 open Assets:Cash JPY\n"),
    ]);

    expect(result.entryPoint).toBe("kakeibo.beancount");
  });

  it("どれが入口か決められないときは、未設定のまま返して利用者に選ばせる", async () => {
    const store = await freshStore();

    const result = await importLedgerFiles(store, [
      asImportable("2024.beancount", "2024-01-01 open Assets:Cash JPY\n"),
      asImportable("2025.beancount", "2025-01-01 open Assets:Cash JPY\n"),
    ]);

    expect(result.imported).toHaveLength(2);
    expect(result.entryPoint).toBeUndefined();
  });

  it("台帳でないファイルは取り込まず、理由を伝える", async () => {
    const store = await freshStore();

    const result = await importLedgerFiles(store, [
      asImportable("main.beancount", "2025-01-01 open Assets:Cash JPY\n"),
      asImportable("meisai.csv", "date,amount\n"),
    ]);

    expect(result.imported).toEqual(["main.beancount"]);
    expect(result.skipped).toEqual([
      { name: "meisai.csv", reason: expect.stringContaining("beancount") },
    ]);
    expect(await store.read("meisai.csv")).toBeUndefined();
  });

  it("同じ名前のファイルを取り込むと、新しい内容に置き換わる", async () => {
    const store = await freshStore();
    await store.write("main.beancount", "2025-01-01 open Assets:Cash JPY\n");
    await store.setEntryPoint("main.beancount");

    await importLedgerFiles(store, [
      asImportable(
        "main.beancount",
        "2025-01-01 open Assets:Cash JPY\n2025-01-02 open Expenses:Food JPY\n",
      ),
    ]);

    expect((await store.read("main.beancount"))?.content).toContain(
      "Expenses:Food",
    );
  });
});

describe("台帳を持ち出す", () => {
  it("書き出した台帳を別のブラウザで取り込むと、同じ台帳として読める", async () => {
    const source = await freshStore();
    await installSampleLedger(source);

    const archive = await exportLedgerArchive(source);

    const destination = await freshStore();
    await importLedgerFiles(destination, readLedgerArchive(archive));

    expect(await destination.readAll()).toEqual(await source.readAll());

    const { Ledger } = await loadRustledger();
    const ledger = Ledger.fromFiles(
      await destination.readAll(),
      (await destination.getEntryPoint())!,
    );
    expect(ledger.getErrors()).toEqual([]);
  });
});
