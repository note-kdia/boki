import { describe, expect, it } from "vitest";

import { loadRustledger } from "../ledger/rustledger";
import { openFileStore, seedSampleLedger } from "./fileStore";
import { SAMPLE_ENTRY_POINT } from "./sampleLedger";

/**
 * ブラウザに閉じた家計簿として、台帳のテキストが手元に残り続けることを確かめる。
 *
 * 保存するのは beancount のテキストと入口ファイルだけで、残高などの派生データは
 * 持たない。取り出したものがそのまま rustledger に渡せることまでを仕様とする。
 */

let counter = 0;
const freshStore = () => openFileStore(`ray-test-${counter++}`);

describe("台帳ファイルの保存", () => {
  it("編集した内容は、アプリを閉じて開き直しても残っている", async () => {
    const dbName = `ray-test-${counter++}`;

    const firstSession = await openFileStore(dbName);
    await firstSession.write("main.beancount", '2025-01-01 open Assets:Cash JPY\n');
    await firstSession.setEntryPoint("main.beancount");
    firstSession.close();

    const nextSession = await openFileStore(dbName);
    const file = await nextSession.read("main.beancount");
    expect(file?.content).toBe('2025-01-01 open Assets:Cash JPY\n');
    expect(await nextSession.getEntryPoint()).toBe("main.beancount");
  });

  it("同じファイルを編集し直すと、内容が置き換わる", async () => {
    const store = await freshStore();
    await store.write("main.beancount", "2025-01-01 open Assets:Cash JPY\n");
    await store.write(
      "main.beancount",
      "2025-01-01 open Assets:Cash JPY\n2025-01-02 open Expenses:Food JPY\n",
    );

    const files = await store.list();
    expect(files).toHaveLength(1);
    expect(files[0].content).toContain("Expenses:Food");
  });

  it("不要になったファイルは削除できる", async () => {
    const store = await freshStore();
    await store.writeAll({
      "main.beancount": 'include "old.beancount"\n',
      "old.beancount": "2024-01-01 open Assets:Old JPY\n",
    });

    await store.remove("old.beancount");

    expect((await store.list()).map((f) => f.path)).toEqual(["main.beancount"]);
  });
});

describe("初回起動", () => {
  it("何もない状態ではサンプル家計簿が入り、そのまま台帳として読める", async () => {
    const store = await freshStore();

    expect(await seedSampleLedger(store)).toBe(true);
    expect(await store.getEntryPoint()).toBe(SAMPLE_ENTRY_POINT);

    // 保存領域から取り出したものを、加工せず rustledger に渡せる
    const { Ledger } = await loadRustledger();
    const ledger = Ledger.fromFiles(
      await store.readAll(),
      (await store.getEntryPoint())!,
    );

    // サンプルには balance 検証を入れてあるので、残高が合っていなければ落ちる
    expect(ledger.getErrors()).toEqual([]);
    expect(ledger.getOptions().title).toBe("家計簿");
  });

  it("既に自分の台帳があるときは、サンプルで上書きしない", async () => {
    const store = await freshStore();
    await store.write("main.beancount", "2025-01-01 open Assets:Cash JPY\n");
    await store.setEntryPoint("main.beancount");

    expect(await seedSampleLedger(store)).toBe(false);

    const files = await store.list();
    expect(files.map((f) => f.path)).toEqual(["main.beancount"]);
    expect(files[0].content).not.toContain("Yucho");
  });
});
