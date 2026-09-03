import { describe, expect, it } from "vitest";

import { openLedgerCache } from "./ledgerCache";

/**
 * パース結果のキャッシュは、次回の起動を速くするためだけのもの。
 * 残っていれば使い、無ければテキストから作り直せる、が満たすべき性質。
 */

let counter = 0;
const dbName = () => `boki-cache-test-${counter++}`;

describe("台帳キャッシュの保存", () => {
  it("保存したキャッシュは、次に起動したときに読み戻せる", async () => {
    const name = dbName();
    const cache = { hash: "abc123", bytes: new Uint8Array([1, 2, 3, 4]) };

    const first = await openLedgerCache(name);
    await first.write(cache);
    first.close();

    const next = await openLedgerCache(name);
    expect(await next.read()).toEqual(cache);
  });

  it("まだ何も保存していなければ、キャッシュ無しとして扱える", async () => {
    const store = await openLedgerCache(dbName());
    expect(await store.read()).toBeUndefined();
  });

  it("古くなったキャッシュは破棄でき、破棄後はキャッシュ無しに戻る", async () => {
    const store = await openLedgerCache(dbName());
    await store.write({ hash: "old", bytes: new Uint8Array([9]) });

    await store.clear();

    expect(await store.read()).toBeUndefined();
  });
});
