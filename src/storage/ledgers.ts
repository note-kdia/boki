import { requestResult, transactionDone } from "./idb";

/**
 * 台帳の登録簿。
 *
 * 一つの台帳は、一つの保存領域 (fs とその派生) の組で、beancount のテキストも
 * `.git` も送り先の設定もその中にある。ここが持つのは「どんな台帳があるか」と
 * 「いまどれを開いているか」だけで、台帳の中身には触らない。
 *
 * 台帳と一緒に運ばれるものではないので、`boki.json` には書かない。台帳の外側の、
 * この端末の覚え書きとして別のデータベースに置く。
 */

export type LedgerEntry = {
  /** 保存領域の名前になる。作るときに採番する。 */
  id: string;
  /**
   * 一覧に出す名前。正ではなく、最後に開いたときの題名の控え。
   * 台帳を開けば `option "title"` で上書きされる。
   */
  name: string;
  createdAt: number;
};

export type LedgerRegistry = {
  /** 作った順に。 */
  list(): Promise<LedgerEntry[]>;
  /** いま開いている台帳。 */
  current(): Promise<string>;
  /** 開く台帳を変える。 */
  select(id: string): Promise<void>;
  /** 新しい台帳を載せる。保存領域そのものは、開いたときに作られる。 */
  add(name: string): Promise<LedgerEntry>;
  /** 一覧に出す名前を覚え直す。台帳を開いて題名が分かったときに呼ぶ。 */
  rename(id: string, name: string): Promise<void>;
  /** 台帳を登録簿から外し、保存領域も消す。 */
  remove(id: string): Promise<void>;
  close(): void;
};

/** 登録簿のデータベース。台帳そのもの (id と `${id}-fs`) とは別に置く。 */
const REGISTRY_DB = "boki-ledgers";
const LEDGERS_STORE = "ledgers";
const STATE_STORE = "state";
const CURRENT_KEY = "current";

/** fs に移る前から使っていた台帳。登録簿が空なら、これを一件目として載せる。 */
const LEGACY_ID = "boki";

export async function openLedgerRegistry(): Promise<LedgerRegistry> {
  const db = await openRegistry();

  const readAll = async (): Promise<LedgerEntry[]> => {
    const tx = db.transaction(LEDGERS_STORE, "readonly");
    const rows = await requestResult<LedgerEntry[]>(
      tx.objectStore(LEDGERS_STORE).getAll(),
      "read the ledgers",
    );
    return rows.sort((a, b) => a.createdAt - b.createdAt);
  };

  const put = async (entry: LedgerEntry, current?: string) => {
    const tx = db.transaction([LEDGERS_STORE, STATE_STORE], "readwrite");
    tx.objectStore(LEDGERS_STORE).put(entry);
    if (current !== undefined) tx.objectStore(STATE_STORE).put(current, CURRENT_KEY);
    await transactionDone(tx, "record the ledger");
  };

  // 登録簿が空なら、いままでの台帳を一件目として載せる。まっさらな端末でも
  // 同じ道を通り、その台帳にサンプルが投入される
  if ((await readAll()).length === 0) {
    await put(
      { id: LEGACY_ID, name: LEGACY_ID, createdAt: Date.now() },
      LEGACY_ID,
    );
  }

  return {
    list: readAll,

    async current() {
      const tx = db.transaction(STATE_STORE, "readonly");
      const id = await requestResult<string | undefined>(
        tx.objectStore(STATE_STORE).get(CURRENT_KEY),
        "read the current ledger",
      );
      if (id !== undefined) return id;

      // 覚えが無ければ、いちばん古い台帳を開く
      const [first] = await readAll();
      return first.id;
    },

    async select(id) {
      const tx = db.transaction(STATE_STORE, "readwrite");
      tx.objectStore(STATE_STORE).put(id, CURRENT_KEY);
      await transactionDone(tx, "record the current ledger");
    },

    async add(name) {
      const entry = { id: newId(), name, createdAt: Date.now() };
      await put(entry);
      return entry;
    },

    async rename(id, name) {
      const [entry] = (await readAll()).filter((row) => row.id === id);
      if (entry === undefined || entry.name === name) return;
      await put({ ...entry, name });
    },

    async remove(id) {
      const tx = db.transaction(LEDGERS_STORE, "readwrite");
      tx.objectStore(LEDGERS_STORE).delete(id);
      await transactionDone(tx, "remove the ledger");

      // 台帳の中身も消す。テキストも履歴もここで失われる
      await deleteDatabase(id);
      await deleteDatabase(`${id}-fs`);
    },

    close() {
      db.close();
    },
  };
}

/**
 * リモートの URL から、一覧に出す仮の名前を作る。
 *
 * 開いて題名が分かれば、その題名で覚え直される (`rename`)。それまでの繋ぎ。
 */
export function nameFromUrl(url: string): string {
  const path = url.replace(/\/+$/, "").split("/");
  const last = path[path.length - 1] ?? "";
  const name = last.replace(/\.git$/, "");
  return name === "" ? url : name;
}

/** 台帳の id。保存領域の名前になるので、他と重ならないようにする。 */
function newId(): string {
  const random = Math.random().toString(36).slice(2, 8);
  return `ledger-${Date.now().toString(36)}-${random}`;
}

function openRegistry(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(REGISTRY_DB, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(LEDGERS_STORE)) {
        db.createObjectStore(LEDGERS_STORE, { keyPath: "id" });
      }
      if (!db.objectStoreNames.contains(STATE_STORE)) {
        db.createObjectStore(STATE_STORE);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(
        new Error("Could not open the ledger registry", {
          cause: request.error,
        }),
      );
  });
}

/** 消す。開いたままの繋ぎがあれば、閉じたときに消えるので待たない。 */
function deleteDatabase(name: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.deleteDatabase(name);
    request.onsuccess = () => resolve();
    // 開いたままの繋ぎがあると待たされる。消す要求は残るので、閉じたときか
    // 次に開いたときに消える。ここで待ち続けても仕方がないので先へ進む
    request.onblocked = () => resolve();
    request.onerror = () =>
      reject(
        new Error(`Could not delete the ledger "${name}"`, {
          cause: request.error,
        }),
      );
  });
}
