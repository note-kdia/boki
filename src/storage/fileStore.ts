import type { FileMap } from "../ledger/rustledger";
import { isNotFound, openLedgerFs, type LedgerFs } from "./fs";
import { openRepository, type Repository } from "./repository";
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
 * boki が保存するのは beancount のテキストと、どのファイルが入口かだけ。
 * パース結果・残高・集計はここには置かず、常にテキストから作り直す。
 *
 * 置き場所は fs (`fs.ts`)。台帳一式を一つのディレクトリとして持つので、
 * 履歴を git で持てるし、そのディレクトリだけで台帳として完結する。
 * 入口ファイルもディレクトリの中の `boki.json` に書く。
 *
 * 書き込みはそのまま履歴の一こまになる (`repository.ts`)。呼ぶ側から見れば
 * ただの保存で、git は履歴を見にいくまで表に出ない。
 */

export type LedgerFile = {
  path: string;
  content: string;
  /** 最終更新時刻 (epoch ミリ秒)。 */
  updatedAt: number;
};

/** 台帳として扱う拡張子。これ以外はディレクトリにあっても台帳に含めない。 */
export const LEDGER_EXTENSIONS = [".beancount", ".bean"];

export function isLedgerFile(name: string): boolean {
  return LEDGER_EXTENSIONS.some((ext) => name.toLowerCase().endsWith(ext));
}

/** 台帳の設定を書くファイル。台帳のテキストではないので、仕訳には現れない。 */
const CONFIG_FILE = "boki.json";
/** 移行前の保存領域で入口ファイルを置いていたキー。 */
const ENTRY_POINT_KEY = "entryPoint";
const MIGRATED_KEY = "migratedToFs";

export type FileStore = {
  /** 全ファイルをパス昇順で返す。 */
  list(): Promise<LedgerFile[]>;
  /** 台帳の履歴。 */
  history: Repository;
  read(path: string): Promise<LedgerFile | undefined>;
  /**
   * 台帳のテキストではないファイルを、バイト列のまま読む。取り込んだ明細の
   * CSV のように、文字コードを決めるのがこの層ではないものに使う。
   */
  readBytes(path: string): Promise<Uint8Array | undefined>;
  writeBytes(path: string, bytes: Uint8Array, note?: string): Promise<void>;
  /**
   * そのディレクトリの下にあるファイルのパス。拡張子で選ばず、そこにあるもの
   * すべてを名前順に返す。無いディレクトリは空。
   */
  pathsUnder(directory: string): Promise<string[]>;
  /** `Ledger.fromFiles` にそのまま渡せる形で全ファイルを返す。 */
  readAll(): Promise<FileMap>;
  /**
   * `note` は履歴に残す言葉。省くと操作から作る。履歴に残る言葉は英語で
   * 書く。画面の文言ではなく、台帳と一緒に持ち歩く記録なので、表示言語で
   * 揺れないほうがよい。
   */
  write(path: string, content: string, note?: string): Promise<void>;
  /** 複数ファイルをまとめて書く。インポートと初期投入で使う。 */
  writeAll(files: FileMap, note?: string): Promise<void>;
  /**
   * 台帳を丸ごと入れ替える。いま在って渡されなかったファイルは消える。
   * 履歴には一こまとして残る (前の時点への復元が、何度もの保存に割れない)。
   */
  replaceAll(files: FileMap, note: string): Promise<void>;
  remove(path: string, note?: string): Promise<void>;
  getEntryPoint(): Promise<string | undefined>;
  setEntryPoint(path: string): Promise<void>;
  close(): void;
};

export type FileStoreOptions = {
  /**
   * 履歴の持ち方。テストから偽物を差し込むためにここで受ける
   * (`LedgerProvider` の `open` と同じ理由)。
   */
  openHistory?: (fs: LedgerFs) => Repository;
  /**
   * 履歴を残せなかったときに呼ばれる。保存そのものは成功しているので、処理は
   * 続ける。履歴が一つ欠けるより、書いたテキストが消えるほうが損失が大きいため。
   */
  onHistoryFailure?: (error: unknown) => void;
};

export async function openFileStore(
  name = "boki",
  options: FileStoreOptions = {},
): Promise<FileStore> {
  const db = await openDatabase(name);
  const fs = openLedgerFs(name);
  const store = createFileStore(fs, db, options);
  await migrateFromDatabase(store, db);
  return store;
}

function createFileStore(
  fs: LedgerFs,
  db: IDBDatabase,
  {
    openHistory = openRepository,
    onHistoryFailure = (error) => console.error(error),
  }: FileStoreOptions,
): FileStore {
  const { promises: files } = fs;
  const history = openHistory(fs);

  /** 書いたものを履歴に残す。残せなくても保存は成功として返す。 */
  const record = async (note: string) => {
    try {
      // 保存は「変更をすべて stage して commit する」という一まとまり
      await history.stage();
      await history.commit(note);
    } catch (error) {
      onHistoryFailure(
        new Error(`Could not record in the history: ${note}`, { cause: error }),
      );
    }
  };

  const readConfig = async (): Promise<Record<string, unknown>> => {
    let text: string;
    try {
      text = await files.readFile(`/${CONFIG_FILE}`, "utf8");
    } catch (error) {
      if (isNotFound(error)) return {};
      throw error;
    }
    // 人が直せるファイルなので、壊れていることはある。既定で動かす
    try {
      const parsed: unknown = JSON.parse(text);
      return typeof parsed === "object" && parsed !== null
        ? (parsed as Record<string, unknown>)
        : {};
    } catch {
      return {};
    }
  };

  const writeFile = async (path: string, content: string) => {
    await makeParents(files, path);
    await files.writeFile(`/${path}`, content, "utf8");
  };

  return {
    history,

    async list() {
      const paths = await ledgerPaths(files);
      const found = await Promise.all(paths.map((path) => readFile(files, path)));
      return found
        .filter((file): file is LedgerFile => file !== undefined)
        .sort((a, b) => a.path.localeCompare(b.path));
    },

    read(path) {
      return readFile(files, path);
    },

    async readBytes(path) {
      try {
        const content = await files.readFile(`/${path}`);
        // LightningFS は文字コードを渡さなければバイト列を返す
        return typeof content === "string" ? new TextEncoder().encode(content) : content;
      } catch (error) {
        if (isNotFound(error)) return undefined;
        throw error;
      }
    },

    async writeBytes(path, bytes, note) {
      const existed = (await this.readBytes(path)) !== undefined;
      await makeParents(files, path);
      await files.writeFile(`/${path}`, bytes);
      await record(note ?? `${existed ? "modify" : "create"} ${path}`);
    },

    async pathsUnder(directory) {
      return (await anyPaths(files, directory)).sort((a, b) => a.localeCompare(b));
    },

    async readAll() {
      const listed = await this.list();
      return Object.fromEntries(listed.map((f) => [f.path, f.content]));
    },

    async write(path, content, note) {
      const existed = (await readFile(files, path)) !== undefined;
      await writeFile(path, content);
      await record(note ?? `${existed ? "modify" : "create"} ${path}`);
    },

    async writeAll(map, note) {
      const paths = Object.keys(map);
      for (const path of paths) {
        await writeFile(path, map[path]);
      }
      await record(note ?? `write ${describeFiles(paths)}`);
    },

    async replaceAll(map, note) {
      for (const path of Object.keys(await this.readAll())) {
        if (!(path in map)) await files.unlink(`/${path}`);
      }
      for (const [path, content] of Object.entries(map)) {
        await writeFile(path, content);
      }
      await record(note);
    },

    async remove(path, note) {
      try {
        await files.unlink(`/${path}`);
      } catch (error) {
        // 消したいものが無いのは、消えている状態に変わりないので通す
        if (!isNotFound(error)) throw error;
      }
      await record(note ?? `delete ${path}`);
    },

    async getEntryPoint() {
      const entryPoint = (await readConfig()).entryPoint;
      return typeof entryPoint === "string" ? entryPoint : undefined;
    },

    async setEntryPoint(path) {
      // 読めなかったキーも書き戻す。後から足した設定を消さないため
      const config = { ...(await readConfig()), entryPoint: path };
      await writeFile(CONFIG_FILE, `${JSON.stringify(config, null, 2)}\n`);
      await record(`set entry point to ${path}`);
    },

    close() {
      db.close();
    },
  };
}

async function readFile(
  files: LedgerFs["promises"],
  path: string,
): Promise<LedgerFile | undefined> {
  try {
    const [content, stat] = await Promise.all([
      files.readFile(`/${path}`, "utf8"),
      files.stat(`/${path}`),
    ]);
    return { path, content, updatedAt: stat.mtimeMs };
  } catch (error) {
    if (isNotFound(error)) return undefined;
    throw error;
  }
}

/**
 * 台帳を成すファイルのパスを、ディレクトリを辿って集める。
 *
 * 台帳の拡張子のものだけを拾う。`.git` や `boki.json`、将来ディレクトリに
 * 置かれる README のようなものを、台帳のテキストとして rustledger に
 * 渡さないため。
 */
async function ledgerPaths(
  files: LedgerFs["promises"],
  directory = "",
): Promise<string[]> {
  const entries = await files.readdir(`/${directory}`);
  const found: string[] = [];

  for (const entry of entries) {
    if (entry === ".git") continue;
    const path = directory === "" ? entry : `${directory}/${entry}`;
    const stat = await files.stat(`/${path}`);
    if (stat.isDirectory()) found.push(...(await ledgerPaths(files, path)));
    else if (isLedgerFile(entry)) found.push(path);
  }

  return found;
}

/**
 * そのディレクトリの下にあるファイルのパスを、拡張子で選ばずに集める。
 *
 * `ledgerPaths` と分けてあるのは、見たいものが違うため。あちらは台帳を成す
 * テキストで、こちらは台帳ディレクトリに置いた付属ファイル (明細の CSV) を
 * そのまま並べる。
 */
async function anyPaths(
  files: LedgerFs["promises"],
  directory: string,
): Promise<string[]> {
  let entries: string[];
  try {
    entries = await files.readdir(`/${directory}`);
  } catch (error) {
    // まだ一度も置いていないディレクトリは、空と同じ
    if (isNotFound(error)) return [];
    throw error;
  }

  const found: string[] = [];
  for (const entry of entries) {
    if (entry === ".git") continue;
    const path = directory === "" ? entry : `${directory}/${entry}`;
    const stat = await files.stat(`/${path}`);
    if (stat.isDirectory()) found.push(...(await anyPaths(files, path)));
    else found.push(path);
  }
  return found;
}

/** 親ディレクトリを順に作る。fs には mkdir -p が無い。 */
async function makeParents(
  files: LedgerFs["promises"],
  path: string,
): Promise<void> {
  const segments = path.split("/").slice(0, -1);
  let directory = "";

  for (const segment of segments) {
    directory = directory === "" ? segment : `${directory}/${segment}`;
    try {
      await files.mkdir(`/${directory}`);
    } catch {
      // 既にあるだけ。無ければこの後の writeFile が失敗して知らせる
    }
  }
}

/**
 * fs に移る前の保存領域 (IndexedDB の `files` store) から一度だけ移す。
 *
 * 移し終えたら元は消す。台帳のテキストが二箇所にある状態を残さないため。
 * 途中で止まっても、fs に何か入っていれば移送済みとみなして触らない。
 */
async function migrateFromDatabase(
  store: FileStore,
  db: IDBDatabase,
): Promise<void> {
  const meta = () => db.transaction(META_STORE, "readonly").objectStore(META_STORE);
  const done = await requestResult<boolean | undefined>(
    meta().get(MIGRATED_KEY),
    "check whether the ledger has been moved",
  );
  if (done === true) return;

  const rows = await requestResult<LedgerFile[]>(
    db.transaction(FILES_STORE, "readonly").objectStore(FILES_STORE).getAll(),
    "read the files to move",
  );

  if (rows.length > 0 && Object.keys(await store.readAll()).length === 0) {
    const entryPoint = await requestResult<string | undefined>(
      meta().get(ENTRY_POINT_KEY),
      "read the entry point to move",
    );
    await store.writeAll(
      Object.fromEntries(rows.map((row) => [row.path, row.content])),
    );
    if (entryPoint !== undefined) await store.setEntryPoint(entryPoint);
  }

  const tx = db.transaction([FILES_STORE, META_STORE], "readwrite");
  tx.objectStore(FILES_STORE).clear();
  tx.objectStore(META_STORE).delete(ENTRY_POINT_KEY);
  tx.objectStore(META_STORE).put(true, MIGRATED_KEY);
  await transactionDone(tx, "record the move");
}

/**
 * 新しい台帳を始める。入口ファイルを一つ置くだけで、中身は題名だけ。
 *
 * 空のままにはできない。台帳を開くには入口ファイルが要るし、題名がそのまま
 * 一覧に出る名前になる。何を記録するかは、その人が書き足していくもの。
 */
export async function startLedger(
  store: FileStore,
  title: string,
): Promise<void> {
  // beancount の文字列に引用符は入れられないので落とす
  const name = title.replace(/"/g, "").trim();
  await store.writeAll(
    { [START_FILE]: `option "title" "${name}"\n` },
    "start the ledger",
  );
  await store.setEntryPoint(START_FILE);
}

/** 新しい台帳の入口ファイル。 */
const START_FILE = "main.beancount";

/**
 * 引いてきた台帳の入口ファイルを決める。
 *
 * `boki.json` があればそれに従う。git の CLI で作った台帳のように無いことも
 * あるので、そのときは `main.beancount`、それも無ければ台帳の拡張子を持つ
 * ファイルを名前順に並べて先頭を選ぶ。台帳のテキストが一つも無ければ
 * undefined を返す (台帳として開けない)。
 */
export async function adoptEntryPoint(
  store: FileStore,
): Promise<string | undefined> {
  const known = await store.getEntryPoint();
  const paths = Object.keys(await store.readAll()).sort();
  if (known !== undefined && paths.includes(known)) return known;

  const chosen = paths.includes(START_FILE) ? START_FILE : paths[0];
  if (chosen === undefined) return undefined;

  await store.setEntryPoint(chosen);
  return chosen;
}

/**
 * サンプル家計簿を入れる。
 *
 * 台帳が一つしか無かったころは「手つかずなら入れ替える」という判定をしていたが、
 * 台帳を複数持てるようになったので、サンプルもただの台帳の一つになった。空の
 * 台帳に入れるだけで、要らなければ台帳ごと消せる。
 */
export async function installSampleLedger(store: FileStore): Promise<void> {
  await store.replaceAll(SAMPLE_LEDGER, "add the sample ledger");
  await store.setEntryPoint(SAMPLE_ENTRY_POINT);
}

/** 履歴の言葉に使う、ファイルの数え方。一つならその名前で呼ぶ。 */
export function describeFiles(paths: readonly string[]): string {
  if (paths.length === 1) return paths[0];
  return `${paths.length} files`;
}
