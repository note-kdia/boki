import type { FileMap } from "../ledger/rustledger";
import {
  FILES_STORE,
  META_STORE,
  openDatabase,
  requestResult,
  transactionDone,
} from "./idb";
import { SAMPLE_ENTRY_POINT, SAMPLE_LEDGER } from "./sampleLedger";

/**
 * 台帳テキストの永続化層。
 *
 * ray が保存するのは beancount のテキストと、どのファイルが入口かだけ。
 * パース結果・残高・集計はここには置かず、常にテキストから作り直す。
 */

export type LedgerFile = {
  path: string;
  content: string;
  /** 最終更新時刻 (epoch ミリ秒)。 */
  updatedAt: number;
};

const ENTRY_POINT_KEY = "entryPoint";

export type FileStore = {
  /** 全ファイルをパス昇順で返す。 */
  list(): Promise<LedgerFile[]>;
  read(path: string): Promise<LedgerFile | undefined>;
  /** `Ledger.fromFiles` にそのまま渡せる形で全ファイルを返す。 */
  readAll(): Promise<FileMap>;
  write(path: string, content: string): Promise<void>;
  /** 複数ファイルを 1 トランザクションで書く。インポートと初期投入で使う。 */
  writeAll(files: FileMap): Promise<void>;
  remove(path: string): Promise<void>;
  getEntryPoint(): Promise<string | undefined>;
  setEntryPoint(path: string): Promise<void>;
  close(): void;
};

export function openFileStore(name = "ray"): Promise<FileStore> {
  return openDatabase(name).then(createFileStore);
}

function createFileStore(db: IDBDatabase): FileStore {
  const now = () => Date.now();

  return {
    async list() {
      const tx = db.transaction(FILES_STORE, "readonly");
      const files = await requestResult<LedgerFile[]>(
        tx.objectStore(FILES_STORE).getAll(),
        "ファイル一覧の取得",
      );
      return files.sort((a, b) => a.path.localeCompare(b.path));
    },

    async read(path) {
      const tx = db.transaction(FILES_STORE, "readonly");
      return await requestResult<LedgerFile | undefined>(
        tx.objectStore(FILES_STORE).get(path),
        `${path} の読み込み`,
      );
    },

    async readAll() {
      const tx = db.transaction(FILES_STORE, "readonly");
      const files = await requestResult<LedgerFile[]>(
        tx.objectStore(FILES_STORE).getAll(),
        "ファイル一覧の取得",
      );
      return Object.fromEntries(files.map((f) => [f.path, f.content]));
    },

    async write(path, content) {
      const tx = db.transaction(FILES_STORE, "readwrite");
      tx.objectStore(FILES_STORE).put({ path, content, updatedAt: now() });
      await transactionDone(tx, `${path} の保存`);
    },

    async writeAll(files) {
      const tx = db.transaction(FILES_STORE, "readwrite");
      const store = tx.objectStore(FILES_STORE);
      const updatedAt = now();
      for (const [path, content] of Object.entries(files)) {
        store.put({ path, content, updatedAt });
      }
      await transactionDone(tx, "ファイルの保存");
    },

    async remove(path) {
      const tx = db.transaction(FILES_STORE, "readwrite");
      tx.objectStore(FILES_STORE).delete(path);
      await transactionDone(tx, `${path} の削除`);
    },

    async getEntryPoint() {
      const tx = db.transaction(META_STORE, "readonly");
      return await requestResult<string | undefined>(
        tx.objectStore(META_STORE).get(ENTRY_POINT_KEY),
        "入口ファイルの取得",
      );
    },

    async setEntryPoint(path) {
      const tx = db.transaction(META_STORE, "readwrite");
      tx.objectStore(META_STORE).put(path, ENTRY_POINT_KEY);
      await transactionDone(tx, "入口ファイルの保存");
    },

    close() {
      db.close();
    },
  };
}

/**
 * 空の保存領域にサンプル家計簿を投入する。
 *
 * 既にファイルがあれば何もしない。初回起動で空の画面を見せないための処理で、
 * 保存領域を開く副作用ではなく、呼び出し側が明示的に実行する。
 */
export async function seedSampleLedger(store: FileStore): Promise<boolean> {
  const existing = await store.list();
  if (existing.length > 0) return false;

  await store.writeAll(SAMPLE_LEDGER);
  await store.setEntryPoint(SAMPLE_ENTRY_POINT);
  return true;
}
