import type { LedgerCache } from "../ledger/worker/protocol";
import {
  LEDGER_CACHE_STORE,
  openDatabase,
  requestResult,
  transactionDone,
} from "./idb";

/**
 * パース結果のキャッシュ置き場。
 *
 * ここにあるものは全てテキストから作り直せる。読めなくなっても台帳は失われない
 * ので、迷ったら捨ててよい。
 */

const CURRENT_KEY = "current";

export type LedgerCacheStore = {
  read(): Promise<LedgerCache | undefined>;
  write(cache: LedgerCache): Promise<void>;
  clear(): Promise<void>;
  close(): void;
};

export async function openLedgerCache(name = "boki"): Promise<LedgerCacheStore> {
  const db = await openDatabase(name);

  return {
    async read() {
      const tx = db.transaction(LEDGER_CACHE_STORE, "readonly");
      return await requestResult<LedgerCache | undefined>(
        tx.objectStore(LEDGER_CACHE_STORE).get(CURRENT_KEY),
        "read the ledger cache",
      );
    },

    async write(cache) {
      const tx = db.transaction(LEDGER_CACHE_STORE, "readwrite");
      tx.objectStore(LEDGER_CACHE_STORE).put(cache, CURRENT_KEY);
      await transactionDone(tx, "save the ledger cache");
    },

    async clear() {
      const tx = db.transaction(LEDGER_CACHE_STORE, "readwrite");
      tx.objectStore(LEDGER_CACHE_STORE).delete(CURRENT_KEY);
      await transactionDone(tx, "discard the ledger cache");
    },

    close() {
      db.close();
    },
  };
}
