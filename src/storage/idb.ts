/**
 * IndexedDB の低レベルヘルパ。
 *
 * ray が永続化するのは beancount のテキストだけなので、object store は 2 つ。
 * - `files` — パスをキーとした台帳ファイル
 * - `meta`  — 台帳全体の設定 (現状は entryPoint のみ)
 */

export const FILES_STORE = "files";
export const META_STORE = "meta";

const DB_VERSION = 1;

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
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(new Error(`IndexedDB "${name}" を開けませんでした`, {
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
      reject(new Error(`${description}に失敗しました`, {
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
      reject(new Error(`${description}に失敗しました`, { cause: tx.error }));
  });
}
