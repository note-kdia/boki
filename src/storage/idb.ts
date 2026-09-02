/**
 * IndexedDB の低レベルヘルパ。
 *
 * object store は 3 つ。
 * - `files`       — 台帳ファイルの置き場だったもの。正は fs に移ったので、
 *                   いまは移送元として残っているだけ (`fileStore.ts`)
 * - `meta`        — 閲覧者の側の覚え書き (投入済みサンプルの控え、移送の記録)
 * - `ledgerCache` — パース結果のキャッシュ。捨ててもテキストから作り直せる
 */

export const FILES_STORE = "files";
export const META_STORE = "meta";
export const LEDGER_CACHE_STORE = "ledgerCache";

const DB_VERSION = 2;

export function openDatabase(name: string): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(name, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(FILES_STORE)) {
        db.createObjectStore(FILES_STORE, { keyPath: "path" });
      }
      if (!db.objectStoreNames.contains(META_STORE)) {
        db.createObjectStore(META_STORE);
      }
      if (!db.objectStoreNames.contains(LEDGER_CACHE_STORE)) {
        db.createObjectStore(LEDGER_CACHE_STORE);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(new Error(`Could not open IndexedDB "${name}"`, {
        cause: request.error,
      }));
  });
}

/** IDBRequest を Promise にする。失敗時は原因を cause に載せて投げる。 */
export function requestResult<T>(
  request: IDBRequest<T>,
  description: string,
): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(new Error(`Failed to ${description}`, {
        cause: request.error,
      }));
  });
}

/** 書き込みトランザクションの完了を待つ。 */
export function transactionDone(
  tx: IDBTransaction,
  description: string,
): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = tx.onerror = () =>
      reject(new Error(`Failed to ${description}`, { cause: tx.error }));
  });
}
