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
const SEEDED_SAMPLE_KEY = "seededSample";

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
  /**
   * 直近に投入したサンプル家計簿。台帳がまだサンプルのままかを判じるためだけに
   * 置いてある目印で、正ではない。消えてもサンプルの入れ替えを見送るだけ。
   */
  getSeededSample(): Promise<FileMap | undefined>;
  setSeededSample(files: FileMap): Promise<void>;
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

    async getSeededSample() {
      const tx = db.transaction(META_STORE, "readonly");
      return await requestResult<FileMap | undefined>(
        tx.objectStore(META_STORE).get(SEEDED_SAMPLE_KEY),
        "投入済みサンプルの取得",
      );
    },

    async setSeededSample(files) {
      const tx = db.transaction(META_STORE, "readwrite");
      tx.objectStore(META_STORE).put(files, SEEDED_SAMPLE_KEY);
      await transactionDone(tx, "投入済みサンプルの記録");
    },

    close() {
      db.close();
    },
  };
}

/**
 * サンプル家計簿を投入する。空の保存領域への初回投入と、まだ誰も編集して
 * いないサンプルの入れ替えを行い、何か書いたなら書いたものを残す。
 *
 * 手を入れたかどうかは、投入したときのテキストと今のテキストを突き合わせて
 * 判じる。目印が無い (この仕組みより前に投入された) ときは、編集済みとみなして
 * 触らない。取り込んだ台帳をサンプルで潰すより、古いサンプルが残るほうが軽い。
 *
 * 何か書き込んだときに true を返す。保存領域を開く副作用ではなく、呼び出し側が
 * 明示的に実行する。
 */
export async function seedSampleLedger(store: FileStore): Promise<boolean> {
  const existing = await store.readAll();

  if (Object.keys(existing).length === 0) {
    await installSample(store);
    return true;
  }

  const seeded = await store.getSeededSample();
  // 利用者の台帳 (取り込んだもの・編集したもの) は決して上書きしない
  if (seeded === undefined || !sameFiles(existing, seeded)) return false;
  if (sameFiles(existing, SAMPLE_LEDGER)) return false;

  // サンプルのまま一度も編集されていないので、新しいサンプルに入れ替える
  for (const path of Object.keys(existing)) {
    if (!(path in SAMPLE_LEDGER)) await store.remove(path);
  }
  await installSample(store);
  return true;
}

async function installSample(store: FileStore): Promise<void> {
  await store.writeAll(SAMPLE_LEDGER);
  await store.setEntryPoint(SAMPLE_ENTRY_POINT);
  await store.setSeededSample(SAMPLE_LEDGER);
}

/** 台帳が同じテキストで出来ているか。パスの集合と中身の両方を見る。 */
function sameFiles(left: FileMap, right: FileMap): boolean {
  const paths = Object.keys(left);
  return (
    paths.length === Object.keys(right).length &&
    paths.every((path) => left[path] === right[path])
  );
}
