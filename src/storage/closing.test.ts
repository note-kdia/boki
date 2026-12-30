import { describe, expect, it } from "vitest";

import { openFileStore, type FileStore } from "./fileStore";
import { openLedgerFs } from "./fs";
import { openRepository } from "./repository";

/**
 * 保存している最中や、保存した直後に閉じたとき。
 *
 * タブを閉じるのも再読み込みも、いつ起きるかは選べない。どの瞬間に閉じても、
 * 次に開いたときに履歴をたどれて、続けて保存できることを確かめる。
 *
 * 閉じた瞬間は、その時点の IndexedDB の写しで作る。写しを開けば、そこで閉じて
 * 開き直したのと同じになる (メモリの中だけにあったものは写らない)。
 */

const JANUARY = `2025-01-01 open Assets:Cash JPY
`;
const FEBRUARY = `${JANUARY}
2025-02-01 * "スーパー" "食料品"
  Expenses:Food   1200 JPY
  Assets:Cash
`;

let counter = 0;
const freshName = () => `boki-closing-${counter++}`;

/** いまの瞬間に閉じる。返すのは、開き直すときの名前。 */
async function closeNow(name: string): Promise<string> {
  const reopened = freshName();
  const entries = await readEntries(name);
  await writeEntries(reopened, entries);
  return reopened;
}

/** 操作のあいだ、何度も「いま閉じたら」を控える。 */
async function closeThroughout(
  name: string,
  work: () => Promise<unknown>,
): Promise<string[]> {
  const closed: string[] = [];
  let working = true;
  const finished = work().finally(() => {
    working = false;
  });
  while (working) closed.push(await closeNow(name));
  await finished;
  return closed;
}

/** 履歴の先頭から、すべてのファイルを取り出せること。 */
async function latest(store: FileStore) {
  const log = await store.history.log();
  expect(log).not.toEqual([]);
  return { log, files: await store.history.readLedger(log[0].oid) };
}

describe("保存した直後に閉じる", () => {
  it("初めての保存でも、開き直すと本文と履歴がそろっている", async () => {
    const name = freshName();
    const store = await openFileStore(name);
    await store.write("main.beancount", JANUARY);

    const reopened = await openFileStore(await closeNow(name));

    expect(await reopened.readAll()).toEqual({ "main.beancount": JANUARY });
    expect((await latest(reopened)).files).toEqual({ "main.beancount": JANUARY });
  });

  it("書き足した分も履歴に残っていて、未コミットの変更は無い", async () => {
    const name = freshName();
    const store = await openFileStore(name);
    await store.write("main.beancount", JANUARY);
    await store.write("main.beancount", FEBRUARY);

    const reopened = await openFileStore(await closeNow(name));

    const { log, files } = await latest(reopened);
    expect(log).toHaveLength(2);
    expect(files).toEqual({ "main.beancount": FEBRUARY });
    expect((await reopened.history.status()).changes).toEqual([]);
  });

  it("消したファイルは、開き直しても消えたまま", async () => {
    const name = freshName();
    const store = await openFileStore(name);
    await store.writeAll({ "main.beancount": JANUARY, "sub.beancount": "" });
    await store.remove("sub.beancount");

    const reopened = await openFileStore(await closeNow(name));

    expect(Object.keys(await reopened.readAll())).toEqual(["main.beancount"]);
    expect((await reopened.history.status()).changes).toEqual([]);
  });
});

describe("途中で閉じる", () => {
  it("保存のどの瞬間に閉じても、履歴は壊れず、続けて保存できる", async () => {
    const name = freshName();
    const store = await openFileStore(name);
    await store.write("main.beancount", JANUARY);

    const closed = await closeThroughout(name, () =>
      store.write("main.beancount", FEBRUARY),
    );

    // 途中の瞬間をいくつも見ていること
    expect(closed.length).toBeGreaterThan(5);
    for (const each of closed) {
      const reopened = await openFileStore(each);
      // 前のコミットか、新しいコミットのどちらか
      expect([JANUARY, FEBRUARY]).toContain(
        (await latest(reopened)).files["main.beancount"],
      );

      const later = `${FEBRUARY}; ${each}\n`;
      await reopened.write("main.beancount", later);
      expect((await latest(reopened)).files["main.beancount"]).toBe(later);
    }
  });

  it("取り込みのどの瞬間に閉じても、履歴は壊れない", async () => {
    const name = freshName();
    const fs = openLedgerFs(name);
    const store = await openFileStore(name, { openHistory: () => openRepository(fs) });
    await store.write("main.beancount", JANUARY);
    // 別の端末で足したファイルが、相手の枝にある
    const git = await import("isomorphic-git");
    const author = { name: "other", email: "other@localhost" };
    await git.branch({ fs, dir: "/", ref: "theirs", checkout: true });
    await fs.promises.writeFile("/sub.beancount", FEBRUARY, "utf8");
    await git.add({ fs, dir: "/", filepath: "sub.beancount" });
    await git.commit({ fs, dir: "/", message: "add sub.beancount", author });
    await git.checkout({ fs, dir: "/", ref: "main" });
    // こちらでも書いたので、合わせるコミットが要る
    await fs.promises.writeFile("/main.beancount", FEBRUARY, "utf8");
    await store.history.stage();
    await store.history.commit("modify main.beancount");

    const closed = await closeThroughout(name, async () => {
      expect((await store.history.merge("theirs")).status).toBe("merged");
    });

    expect(closed.length).toBeGreaterThan(5);
    for (const each of closed) {
      const { files } = await latest(await openFileStore(each));
      expect(files["main.beancount"]).toBe(FEBRUARY);
    }
    const { files } = await latest(await openFileStore(await closeNow(name)));
    expect(Object.keys(files).sort()).toEqual(["main.beancount", "sub.beancount"]);
  });
});

type Entry = [IDBValidKey, unknown];

/** LightningFS が使うデータベースと、その中の store。 */
const storageOf = (name: string) => ({
  database: `${name}-fs`,
  files: `${name}-fs_files`,
});

function openStorage(name: string): Promise<IDBDatabase> {
  const { database, files } = storageOf(name);
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(database);
    request.onupgradeneeded = () => request.result.createObjectStore(files);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function settled(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error);
  });
}

/** 一つの transaction で読むので、ある瞬間の中身がそろって取れる。 */
async function readEntries(name: string): Promise<Entry[]> {
  const db = await openStorage(name);
  const transaction = db.transaction(storageOf(name).files, "readonly");
  const store = transaction.objectStore(storageOf(name).files);
  const keys = store.getAllKeys();
  const values = store.getAll();
  await settled(transaction);
  db.close();
  return keys.result.map((key, index): Entry => [key, values.result[index]]);
}

async function writeEntries(name: string, entries: Entry[]): Promise<void> {
  const db = await openStorage(name);
  const transaction = db.transaction(storageOf(name).files, "readwrite");
  const store = transaction.objectStore(storageOf(name).files);
  for (const [key, value] of entries) store.put(value, key);
  await settled(transaction);
  db.close();
}
