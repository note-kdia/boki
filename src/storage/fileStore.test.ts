import { describe, expect, it } from "vitest";

import { loadRustledger, type FileMap } from "../ledger/rustledger";
import { installSampleLedger, openFileStore } from "./fileStore";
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
const freshStore = () => openFileStore(`boki-test-${counter++}`);

describe("台帳ファイルの保存", () => {
  it("編集した内容は、アプリを閉じて開き直しても残っている", async () => {
    const dbName = `boki-test-${counter++}`;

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

    // 入口ファイルを書いた boki.json は、台帳のテキストには混ざらない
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

/**
 * 取り込んだ明細の CSV を、台帳ディレクトリに溜める。
 *
 * 置き場所は `imports/<プロファイル名>/`。台帳のテキストではないので仕訳には
 * 出ないが、git は台帳ディレクトリを丸ごと追うので、コミットされて別の端末にも
 * 渡る。文字コードは明細ごとに違う (日本の銀行は Shift_JIS が多い) ので、
 * バイト列のまま置く。
 */
describe("取り込んだ明細の置き場", () => {
  /** Shift_JIS の「入金」。デコードして置くと戻せない字。 */
  const SHIFT_JIS = new Uint8Array([0x93, 0xfc, 0x8b, 0xe0, 0x0a]);

  it("バイト列のまま残り、開き直しても化けない", async () => {
    const dbName = `boki-test-${counter++}`;

    const first = await openFileStore(dbName);
    await first.writeBytes("imports/PayPay/2026-09.csv", SHIFT_JIS);
    first.close();

    const next = await openFileStore(dbName);
    expect([...(await next.readBytes("imports/PayPay/2026-09.csv"))!]).toEqual([...SHIFT_JIS]);
  });

  it("台帳のテキストには混ざらない", async () => {
    const store = await freshStore();
    await store.writeAll({ "main.beancount": 'option "title" "家計簿"\n' });

    await store.writeBytes("imports/PayPay/2026-09.csv", SHIFT_JIS);

    // rustledger に渡るのは台帳の拡張子を持つものだけ
    expect(Object.keys(await store.readAll())).toEqual(["main.beancount"]);
  });

  it("履歴に載るので、別の端末にも渡る", async () => {
    const store = await freshStore();
    await store.writeAll({ "main.beancount": 'option "title" "家計簿"\n' });

    await store.writeBytes("imports/PayPay/2026-09.csv", SHIFT_JIS, "keep paypay/2026-09.csv");

    expect((await store.history.log())[0].message).toBe("keep paypay/2026-09.csv");
    // コミットに入っているので、working tree に置き去りにならない
    expect((await store.history.status()).changes).toEqual([]);
  });

  it("プロファイルのフォルダに溜めたものを、名前順に並べる", async () => {
    const store = await freshStore();
    await store.writeBytes("imports/PayPay/2026-09.csv", SHIFT_JIS);
    await store.writeBytes("imports/PayPay/2026-08.csv", SHIFT_JIS);
    await store.writeBytes("imports/ゆうちょ/meisai.csv", SHIFT_JIS);

    expect(await store.pathsUnder("imports/PayPay")).toEqual([
      "imports/PayPay/2026-08.csv",
      "imports/PayPay/2026-09.csv",
    ]);
    // 明細を一つも溜めていないフォルダは、まだ無いだけ
    expect(await store.pathsUnder("imports/楽天")).toEqual([]);
  });
});

describe("サンプル家計簿", () => {
  it("入れると、そのまま台帳として読める", async () => {
    const store = await freshStore();

    await installSampleLedger(store);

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

  it("前に入っていた古いサンプルは残らない", async () => {
    const store = await freshStore();
    await store.writeAll({
      "old.beancount": 'option "title" "家計簿"\n',
    });

    await installSampleLedger(store);

    expect(await store.readAll()).toEqual(SAMPLE_LEDGER);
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
    const name = `boki-test-${counter++}`;
    await storedInDatabase(name, LEDGER, "main.beancount");

    const store = await openFileStore(name);

    expect(await store.readAll()).toEqual(LEDGER);
    expect(await store.getEntryPoint()).toBe("main.beancount");
  });

  it("持ち越したあとの編集も残り、二重に持ち越されない", async () => {
    const name = `boki-test-${counter++}`;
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
