import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";

import {
  ACCOUNTS_FILE,
  EMPTY_ACCOUNT_SETTINGS,
  formatAccountSettings,
  parseAccountSettings,
  type AccountSettings,
} from "../accounts/accountOrder";
import {
  adoptEntryPoint,
  installSampleLedger,
  isLedgerFile,
  startLedger,
} from "../storage/fileStore";
import {
  nameFromUrl,
  openLedgerRegistry,
  type LedgerEntry,
  type LedgerRegistry,
} from "../storage/ledgers";
import type { CloneOutcome, GitStatus } from "../storage/repository";
import type { LedgerContextValue } from "./ledgerContext";
import { LedgerContext, type LedgerState } from "./ledgerContext";
import {
  closeLedgerResources,
  openLedgerResources,
  type LedgerResources,
} from "./ledgerResources";
import { createRebuildScheduler } from "./rebuildScheduler";
import type {
  BeancountError,
  EditorCompletionResult,
  FileMap,
  QueryResult,
} from "./rustledger";
import type { ParsedDraft } from "./worker/protocol";

/**
 * 台帳を読み込み、画面に配る。
 *
 * 保存領域・worker・パースキャッシュを開くのはここだけ。テストからは
 * `open` を差し替えて、実 Worker を起動せずに同じ経路を通す。
 */

/** ファイルを保存して台帳を組み直す処理。読み込みが済んでから差し込まれる。 */
type Rebuild = (path: string, content: string) => Promise<void>;

/** 書きかけのテキストの誤りを見る処理。読み込みが済んでから差し込まれる。 */
type Check = (path: string, content: string) => Promise<BeancountError[]>;

/** 書きかけのテキストを読む処理。読み込みが済んでから差し込まれる。 */
type Parse = (path: string, content: string) => Promise<ParsedDraft>;

/** 補完の候補を挙げる処理。読み込みが済んでから差し込まれる。 */
type Complete = (
  source: string,
  line: number,
  character: number,
) => Promise<EditorCompletionResult>;

/** 台帳に BQL を投げる処理。読み込みが済んでから差し込まれる。 */
type Ask = (queryString: string) => Promise<QueryResult>;

/**
 * git の操作。読み込みが済んでから差し込まれる。
 *
 * 進み遅れ (`tracking`) と登録済みのリモート (`remote`) は画面に配る値なので、
 * 操作の型からは除く。
 */
type GitOps = Omit<
  LedgerContextValue["git"],
  "tracking" | "remote" | "syncing"
>;

export type LedgerProviderProps = {
  children: ReactNode;
  /** 台帳の id を受け取って開く。テストからは同じ形の別物を差し込む。 */
  open?: (id: string) => Promise<LedgerResources>;
};

export function LedgerProvider({
  children,
  open = openLedgerResources,
}: LedgerProviderProps) {
  const [state, setState] = useState<LedgerState>({ status: "loading" });
  // この端末にある台帳と、いま開いているもの。読み込みはこれが決まってから。
  const [entries, setEntries] = useState<LedgerEntry[]>([]);
  const [current, setCurrent] = useState<string | undefined>(undefined);
  const [tracking, setTracking] = useState<GitStatus["tracking"]>(undefined);
  // リモートとやり取りしている最中か。上のバーの印を回すのに使う
  const [syncing, setSyncing] = useState(false);
  // 進行中のやり取りの数。やり取りは重なることがあるので、数が 0 になってから
  // `syncing` を下ろす
  const remoteWork = useRef(0);
  // 登録済みのリモート。台帳を開くたびに読み直し、登録すると入れ替わる。
  const [remote, rememberRemote] = useState<string | undefined>(undefined);
  // 勘定科目の並び順とアイコン (`accounts.json`)。台帳の読み込みや git 更新の
  // たびに読み直す。
  const [accountSettings, setAccountSettings] = useState<AccountSettings>(
    EMPTY_ACCOUNT_SETTINGS,
  );
  // 描画を待たずに見る最新の値。並び順とアイコンの保存が続いても、後の保存が
  // 先の変更を消さないようにする
  const latestSettings = useRef<AccountSettings>(EMPTY_ACCOUNT_SETTINGS);
  const settingsWrite = useRef<Promise<void>>(Promise.resolve());
  const adoptSettings = useCallback((next: AccountSettings) => {
    latestSettings.current = next;
    setAccountSettings(next);
  }, []);
  const registry = useRef<LedgerRegistry | undefined>(undefined);
  // save と check の実体。読み込みが済むまでは undefined。
  const rebuild = useRef<Rebuild | undefined>(undefined);
  const inspect = useRef<Check | undefined>(undefined);
  const reader = useRef<Parse | undefined>(undefined);
  const suggest = useRef<Complete | undefined>(undefined);
  const ask = useRef<Ask | undefined>(undefined);
  const repository = useRef<GitOps | undefined>(undefined);
  const sideFiles = useRef<LedgerContextValue["sidecar"] | undefined>(undefined);

  /**
   * 相手とのやり取り (fetch・pull・push) を包む。押した操作も、保存のあとに
   * 自分で走った分も同じように数え、走っているあいだは印を回す。
   */
  const withRemote = useCallback(async <T,>(work: () => Promise<T>) => {
    remoteWork.current += 1;
    setSyncing(true);
    try {
      return await work();
    } finally {
      remoteWork.current -= 1;
      if (remoteWork.current === 0) setSyncing(false);
    }
  }, []);

  /**
   * 付属ファイルを読み書きする関数。ref だけを参照するので、一度作ったものを
   * 使い続ける。
   */
  const sidecar = useMemo<LedgerContextValue["sidecar"]>(() => {
    /**
     * 開いている台帳の付属ファイルの読み書き口を返す関数。台帳を開く前に呼ぶと、
     * まだ何も書いていない状態とは区別して、例外にする。
     */
    const opened = () => {
      const io = sideFiles.current;
      if (io === undefined) {
        throw new Error("The ledger is not loaded yet, so its files cannot be used");
      }
      return io;
    };

    return {
      read: async (path) => await opened().read(path),
      write: async (path, content, note) => await opened().write(path, content, note),
      readBytes: async (path) => await opened().readBytes(path),
      writeBytes: async (path, bytes, note) =>
        await opened().writeBytes(path, bytes, note),
      list: async (directory) => await opened().list(directory),
      remove: async (path, note) => await opened().remove(path, note),
    };
  }, []);

  // 登録簿を開くのは一度だけ。ここで「いまどれを開くか」が決まる。
  useEffect(() => {
    let cancelled = false;
    let opened: LedgerRegistry | undefined;

    const started = (async () => {
      const ledgers = await openLedgerRegistry();
      opened = ledgers;
      if (cancelled) return;
      registry.current = ledgers;
      setEntries(await ledgers.list());
      setCurrent(await ledgers.current());
    })();

    started.catch((error: unknown) => {
      if (!cancelled) setState({ status: "failed", message: describe(error) });
    });

    return () => {
      cancelled = true;
      registry.current = undefined;
      void started.catch(() => undefined).finally(() => opened?.close());
    };
  }, []);

  useEffect(() => {
    if (current === undefined) return;
    let cancelled = false;
    let opened: LedgerResources | undefined;
    let unlisten: (() => void) | undefined;

    const started = (async () => {
      const resources = await open(current);
      opened = resources;
      const { client, files, cache } = resources;

      // まだ何も入っていない台帳にはサンプルを入れる。初めて開いた端末が
      // ここに来る。作った台帳も clone した台帳も、開く前に中身がある
      if (Object.keys(await files.readAll()).length === 0) {
        await installSampleLedger(files);
      }

      const entryPoint = await files.getEntryPoint();
      if (entryPoint === undefined) {
        throw new Error(
          "No entry point is set. Import the ledger again.",
        );
      }

      // 直前の構築結果。指紋が合えばパースを省ける。
      let known = await cache.read();
      // 直近に読み出したテキスト。組み直しがまとめられても、画面には常に
      // 最後に読んだテキストとその結果の組を配る。
      let latest: FileMap = {};
      const readAll = async () => (latest = await files.readAll());
      const build = async (sources: FileMap, entry: string) => {
        const snapshot = await client.build(sources, entry, known);
        known = snapshot.cache;
        await cache.write(snapshot.cache);
        return snapshot;
      };

      const scheduler = createRebuildScheduler(build);
      rebuild.current = async (path, content) => {
        await files.write(path, content);
        // 組み直しの入力は、常に保存済みのテキスト全体から作り直す
        const snapshot = await scheduler.request(await readAll(), entryPoint);
        if (!cancelled) setState({ status: "ready", snapshot, files: latest });
      };

      // 書きかけのファイルだけを差し替えて組む。保存も置き換えもしない。
      inspect.current = (path, content) =>
        client.check({ ...latest, [path]: content }, entryPoint);
      reader.current = (path, content) =>
        client.parse({ ...latest, [path]: content }, entryPoint);
      suggest.current = (source, line, character) =>
        client.complete(source, line, character);
      ask.current = (queryString) => client.query(queryString);
      sideFiles.current = {
        read: async (path) => (await files.read(path))?.content,
        write: (path, content, note) => files.write(path, content, note),
        readBytes: (path) => files.readBytes(path),
        writeBytes: (path, bytes, note) => files.writeBytes(path, bytes, note),
        list: (directory) => files.pathsUnder(directory),
        remove: (path, note) => files.remove(path, note),
      };

      /**
       * 左の柱に出す進み遅れを読み直す関数。読めなくても処理は続ける (台帳
       * そのものの誤りは、git の画面が知らせる)。
       */
      const countAgain = () => {
        files.history
          .status()
          .then((status) => {
            if (!cancelled) setTracking(status.tracking);
          })
          .catch((error: unknown) => console.error(error));
      };

      // 保存も、画面の Commit も、取り込みの締めくくりも同じ経路を通るので、
      // 履歴が伸びたらここで数え直す
      unlisten = files.history.onCommitted(countAgain);

      const readAccountSettings = async () =>
        parseAccountSettings((await files.read(ACCOUNTS_FILE))?.content);

      // 働く木が動いたら、そのテキストで組み直す
      const refresh = async () => {
        const snapshot = await scheduler.request(await readAll(), entryPoint);
        const settings = await readAccountSettings();
        if (!cancelled) {
          adoptSettings(settings);
          setState({ status: "ready", snapshot, files: latest });
        }
        countAgain();
      };

      repository.current = {
        status: () => files.history.status(),
        log: () => files.history.log(),
        restore: async (oid) => {
          const at = await files.history.readLedger(oid);
          // 入口ファイルの設定 (boki.json) が読み込み時に決まるので、
          // 戻すのは台帳のテキストだけにし、boki.json は今のままにする
          const text = Object.fromEntries(
            Object.entries(at).filter(([path]) => isLedgerFile(path)),
          );
          await files.replaceAll(text, `restore ${oid.slice(0, 7)}`);
          await refresh();
        },
        commit: async (message) => {
          await files.history.stage();
          return await files.history.commit(message);
        },
        discard: async (path) => {
          await files.history.discard(path);
          await refresh();
        },
        setRemote: (url) => files.history.setRemote(url),
        fetch: () =>
          withRemote(async () => {
            const outcome = await files.history.fetch();
            countAgain();
            return outcome;
          }),
        pull: () =>
          withRemote(async () => {
            const outcome = await files.history.pull();
            await refresh();
            return outcome;
          }),
        push: () =>
          withRemote(async () => {
            const outcome = await files.history.push();
            countAgain();
            return outcome;
          }),
        mergeAbort: async () => {
          await files.history.mergeAbort();
          await refresh();
        },
      };

      const openRemote = await files.history.getRemote();
      if (!cancelled) rememberRemote(openRemote);

      const snapshot = await build(await readAll(), entryPoint);
      const settings = await readAccountSettings();
      if (!cancelled) {
        adoptSettings(settings);
        setState({ status: "ready", snapshot, files: latest });
      }
      countAgain();

      // 一覧に出す名前は、開いて分かった題名で覚え直す
      const title = snapshot.options.title;
      const ledgers = registry.current;
      if (typeof title === "string" && title !== "" && ledgers !== undefined) {
        await ledgers.rename(current, title);
        if (!cancelled) setEntries(await ledgers.list());
      }

      return scheduler;
    })();

    started.catch((error: unknown) => {
      if (!cancelled) setState({ status: "failed", message: describe(error) });
    });

    return () => {
      cancelled = true;
      unlisten?.();
      rebuild.current = undefined;
      repository.current = undefined;
      inspect.current = undefined;
      reader.current = undefined;
      suggest.current = undefined;
      ask.current = undefined;
      sideFiles.current = undefined;
      void started
        .then((scheduler) => scheduler.cancel())
        // 開けたものは、読み込みに失敗していても閉じる
        .catch(() => undefined)
        .finally(() => {
          if (opened) closeLedgerResources(opened);
        });
    };
    // withRemote と adoptSettings は作り直されない (中身は ref と setState だけ)
  }, [open, current, withRemote, adoptSettings]);

  /** 読み込みが済んでいれば git の操作。まだなら断る。 */
  const loaded = (): GitOps => {
    const ops = repository.current;
    if (ops === undefined) {
      throw new Error("The ledger is not loaded yet, so git is not available");
    }
    return ops;
  };

  /**
   * `accounts.json` の一部を差し替えて保存する関数。
   *
   * 画面には先に反映し、書き込みは呼ばれた順に一つずつ行う。書けなければ画面を
   * 元に戻して、呼んだ側に誤りを伝える。
   */
  const saveSettings = async (patch: Partial<AccountSettings>, note: string) => {
    // 待っているあいだに台帳を切り替えても、呼ばれたときの台帳に書く
    const files = sideFiles.current;
    if (files === undefined) {
      throw new Error("The ledger is not loaded yet, so nothing can be saved");
    }
    const previous = latestSettings.current;
    const next = { ...previous, ...patch };
    adoptSettings(next);

    const write = settingsWrite.current.then(() =>
      files.write(ACCOUNTS_FILE, formatAccountSettings(next), note),
    );
    // 一度の失敗で、後の保存まで止めない。失敗はこの呼び出しの `write` が伝える
    settingsWrite.current = write.catch(() => undefined);
    try {
      await write;
    } catch (error: unknown) {
      if (latestSettings.current === next) adoptSettings(previous);
      throw error;
    }
  };

  return (
    <LedgerContext
      value={{
        state,
        ledgers: {
          entries,
          current,
          select: async (id) => {
            const ledgers = registry.current;
            if (ledgers === undefined) {
              throw new Error("The ledgers are not loaded yet, so none can be opened");
            }
            await ledgers.select(id);
            // 開き直しは current の変化が引き起こす
            setState({ status: "loading" });
            setTracking(undefined);
            rememberRemote(undefined);
            adoptSettings(EMPTY_ACCOUNT_SETTINGS);
            setCurrent(id);
          },
          create: async (name) => {
            const ledgers = registry.current;
            if (ledgers === undefined) {
              throw new Error("The ledgers are not loaded yet, so none can be made");
            }

            const entry = await ledgers.add(name);
            // 作った台帳に入口ファイルを一つ置く。開くには入口が要る
            const resources = await open(entry.id);
            try {
              await startLedger(resources.files, name);
            } finally {
              closeLedgerResources(resources);
            }

            await ledgers.select(entry.id);
            setEntries(await ledgers.list());
            setState({ status: "loading" });
            setTracking(undefined);
            rememberRemote(undefined);
            adoptSettings(EMPTY_ACCOUNT_SETTINGS);
            setCurrent(entry.id);
          },
          clone: async (url) => {
            const ledgers = registry.current;
            if (ledgers === undefined) {
              throw new Error("The ledgers are not loaded yet, so none can be cloned");
            }

            const entry = await ledgers.add(nameFromUrl(url));
            const resources = await open(entry.id);
            let outcome: CloneOutcome;
            try {
              outcome = await resources.files.history.clone(url);
              // 台帳のテキストが一つも来なければ、開くことはできない
              if (
                outcome.status === "cloned" &&
                (await adoptEntryPoint(resources.files)) === undefined
              ) {
                outcome = { status: "empty" };
              }
            } finally {
              closeLedgerResources(resources);
            }

            if (outcome.status !== "cloned") {
              // 作りかけを残さない
              await ledgers.remove(entry.id);
              setEntries(await ledgers.list());
              return outcome;
            }

            await ledgers.select(entry.id);
            setEntries(await ledgers.list());
            setState({ status: "loading" });
            setTracking(undefined);
            rememberRemote(undefined);
            adoptSettings(EMPTY_ACCOUNT_SETTINGS);
            setCurrent(entry.id);
            return outcome;
          },
          remove: async (id) => {
            const ledgers = registry.current;
            if (ledgers === undefined) {
              throw new Error("The ledgers are not loaded yet, so none can be removed");
            }
            if (id === current) {
              throw new Error("The open ledger cannot be removed. Switch to another one first.");
            }

            await ledgers.remove(id);
            setEntries(await ledgers.list());
          },
        },
        save: async (path, content) => {
          const apply = rebuild.current;
          if (apply === undefined) {
            throw new Error("The ledger is not loaded yet, so nothing can be saved");
          }
          await apply(path, content);
        },
        check: async (path, content) => {
          const look = inspect.current;
          if (look === undefined) {
            throw new Error("The ledger is not loaded yet, so nothing can be checked");
          }
          return await look(path, content);
        },
        parse: async (path, content) => {
          const read = reader.current;
          if (read === undefined) {
            throw new Error("The ledger is not loaded yet, so nothing can be parsed");
          }
          return await read(path, content);
        },
        complete: async (source, line, character) => {
          const list = suggest.current;
          if (list === undefined) {
            throw new Error("The ledger is not loaded yet, so no completions can be offered");
          }
          return await list(source, line, character);
        },
        sidecar,
        accountOrder: accountSettings.order,
        saveAccountOrder: (order) =>
          saveSettings({ order }, "Update account order"),
        accountAppearance: accountSettings.appearance,
        saveAccountAppearance: (appearance) =>
          saveSettings({ appearance }, "Update account icons"),
        git: {
          tracking,
          syncing,
          status: () => loaded().status(),
          log: () => loaded().log(),
          restore: (oid) => loaded().restore(oid),
          commit: (message) => loaded().commit(message),
          discard: (path) => loaded().discard(path),
          remote,
          setRemote: async (url) => {
            await loaded().setRemote(url);
            rememberRemote(url);
          },
          fetch: () => loaded().fetch(),
          pull: () => loaded().pull(),
          push: () => loaded().push(),
          mergeAbort: () => loaded().mergeAbort(),
        },
        query: async (queryString) => {
          const run = ask.current;
          if (run === undefined) {
            throw new Error("The ledger is not loaded yet, so it cannot be queried");
          }
          return await run(queryString);
        },
      }}
    >
      {children}
    </LedgerContext>
  );
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
