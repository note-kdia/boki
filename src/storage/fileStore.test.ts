import { describe, expect, it } from "vitest";

import { loadRustledger, type FileMap } from "../ledger/rustledger";
import {
  openFileStore,
  seedSampleLedger,
  type FileStore,
} from "./fileStore";
import {
  FILES_STORE,
  META_STORE,
  openDatabase,
  transactionDone,
} from "./idb";
import { SAMPLE_ENTRY_POINT, SAMPLE_LEDGER } from "./sampleLedger";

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

  it("年ごとのフォルダに分けて置いても、台帳として一つにまとまる", async () => {
    const store = await freshStore();
    await store.writeAll({
      "main.beancount": 'include "2025/01.beancount"\n',
      "2025/01.beancount": "2025-01-01 open Assets:Cash JPY\n",
    });
    await store.setEntryPoint("main.beancount");

    // 入口ファイルを書いた ray.json は、台帳のテキストには混ざらない
    expect(Object.keys(await store.readAll())).toEqual([
      "2025/01.beancount",
      "main.beancount",
    ]);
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

describe("初回起動とサンプルの入れ替え", () => {
  /** 前のバージョンのサンプルが入ったままの保存領域を作る。 */
  const OLD_SAMPLE = {
    "main.beancount": 'option "title" "家計簿"\n\n2024-01-01 open Assets:Cash JPY\n',
  };

  async function seededWithOldSample(store: FileStore) {
    await store.writeAll(OLD_SAMPLE);
    await store.setEntryPoint("main.beancount");
    await store.setSeededSample(OLD_SAMPLE);
  }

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

  it("入ったサンプルを触っていなければ、直したサンプルが次の起動で入る", async () => {
    const store = await freshStore();
    await seededWithOldSample(store);

    expect(await seedSampleLedger(store)).toBe(true);

    // 古いサンプルのファイルは残らず、今のサンプルとそっくり入れ替わる
    expect(await store.readAll()).toEqual(SAMPLE_LEDGER);
    expect(await store.getEntryPoint()).toBe(SAMPLE_ENTRY_POINT);
  });

  it("サンプルに一行でも書き足していれば、その編集が残る", async () => {
    const store = await freshStore();
    await seededWithOldSample(store);
    const edited = `${OLD_SAMPLE["main.beancount"]}2024-01-02 open Expenses:Food JPY\n`;
    await store.write("main.beancount", edited);

    expect(await seedSampleLedger(store)).toBe(false);

    expect(await store.readAll()).toEqual({ "main.beancount": edited });
  });

  it("サンプルが最新のままなら、何も書き込まない", async () => {
    const store = await freshStore();
    await seedSampleLedger(store);

    expect(await seedSampleLedger(store)).toBe(false);
  });

  it("取り込んだ自分の台帳は、サンプルで上書きしない", async () => {
    const store = await freshStore();
    await store.write("main.beancount", "2025-01-01 open Assets:Cash JPY\n");
    await store.setEntryPoint("main.beancount");

    expect(await seedSampleLedger(store)).toBe(false);

    const files = await store.list();
    expect(files.map((f) => f.path)).toEqual(["main.beancount"]);
    expect(files[0].content).not.toContain("Yucho");
  });
});

describe("前のバージョンからの持ち越し", () => {
  /** 台帳を IndexedDB に直接置いていた頃の保存領域を作る。 */
  async function storedInDatabase(name: string, files: FileMap, entry: string) {
    const db = await openDatabase(name);
    const tx = db.transaction([FILES_STORE, META_STORE], "readwrite");
    for (const [path, content] of Object.entries(files)) {
      tx.objectStore(FILES_STORE).put({ path, content, updatedAt: 0 });
    }
    tx.objectStore(META_STORE).put(entry, "entryPoint");
    await transactionDone(tx, "移送元の用意");
    db.close();
  }

  const LEDGER = {
    "main.beancount": 'include "sub.beancount"\n',
    "sub.beancount": "2025-01-01 open Assets:Cash JPY\n",
  };

  it("前のバージョンで書いた台帳は、更新後もそのまま開ける", async () => {
    const name = `ray-test-${counter++}`;
    await storedInDatabase(name, LEDGER, "main.beancount");

    const store = await openFileStore(name);

    expect(await store.readAll()).toEqual(LEDGER);
    expect(await store.getEntryPoint()).toBe("main.beancount");
  });

  it("持ち越したあとの編集も残り、二重に持ち越されない", async () => {
    const name = `ray-test-${counter++}`;
    await storedInDatabase(name, LEDGER, "main.beancount");

    const first = await openFileStore(name);
    await first.remove("sub.beancount");
    await first.write("main.beancount", "2025-02-01 open Assets:Bank JPY\n");
    first.close();

    // 開き直しても、持ち越しが走って古い内容が戻ることはない
    const second = await openFileStore(name);
    expect(await second.readAll()).toEqual({
      "main.beancount": "2025-02-01 open Assets:Bank JPY\n",
    });
  });
});
