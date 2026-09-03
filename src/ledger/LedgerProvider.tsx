import { useEffect, useRef, useState, type ReactNode } from "react";

import { isLedgerFile, seedSampleLedger } from "../storage/fileStore";
import type {
  LedgerCommit,
  PullOutcome,
  PushOutcome,
} from "../storage/repository";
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

/**
 * 台帳を読み込み、画面に配る。
 *
 * 保存領域・worker・パースキャッシュを開くのはここだけ。テストからは
 * `open` を差し替えて、実 Worker を立てずに同じ経路を通す。
 */

/** ファイルを保存して台帳を組み直す処理。読み込みが済んでから差し込まれる。 */
type Rebuild = (path: string, content: string) => Promise<void>;

/** 書きかけのテキストの誤りを見る処理。読み込みが済んでから差し込まれる。 */
type Check = (path: string, content: string) => Promise<BeancountError[]>;

/** 補完の候補を挙げる処理。読み込みが済んでから差し込まれる。 */
type Complete = (
  source: string,
  line: number,
  character: number,
) => Promise<EditorCompletionResult>;

/** 台帳に BQL を投げる処理。読み込みが済んでから差し込まれる。 */
type Ask = (queryString: string) => Promise<QueryResult>;

/** 履歴を読み、ある時点に戻す処理。読み込みが済んでから差し込まれる。 */
type History = {
  list(): Promise<LedgerCommit[]>;
  restore(oid: string): Promise<void>;
};

/** 送り先を決め、そこへ送る処理。読み込みが済んでから差し込まれる。 */
type Remote = {
  get(): Promise<string | undefined>;
  set(url: string): Promise<void>;
  push(): Promise<PushOutcome>;
  pull(): Promise<PullOutcome>;
};

export type LedgerProviderProps = {
  children: ReactNode;
  open?: () => Promise<LedgerResources>;
};

export function LedgerProvider({
  children,
  open = openLedgerResources,
}: LedgerProviderProps) {
  const [state, setState] = useState<LedgerState>({ status: "loading" });
  // save と check の実体。読み込みが済むまでは undefined。
  const rebuild = useRef<Rebuild | undefined>(undefined);
  const inspect = useRef<Check | undefined>(undefined);
  const suggest = useRef<Complete | undefined>(undefined);
  const ask = useRef<Ask | undefined>(undefined);
  const past = useRef<History | undefined>(undefined);
  const away = useRef<Remote | undefined>(undefined);

  useEffect(() => {
    let cancelled = false;
    let opened: LedgerResources | undefined;

    const started = (async () => {
      const resources = await open();
      opened = resources;
      const { client, files, cache } = resources;

      await seedSampleLedger(files);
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
      suggest.current = (source, line, character) =>
        client.complete(source, line, character);
      ask.current = (queryString) => client.query(queryString);

      past.current = {
        list: () => files.history.log(),
        restore: async (oid) => {
          const at = await files.history.readLedger(oid);
          // 戻すのは台帳のテキストだけ。入口ファイルの設定 (ray.json) は今の
          // ままにする。読み込み時に決めたものなので、ここで変えても効かない
          const text = Object.fromEntries(
            Object.entries(at).filter(([path]) => isLedgerFile(path)),
          );
          await files.replaceAll(text, `restore ${oid.slice(0, 7)}`);
          const snapshot = await scheduler.request(await readAll(), entryPoint);
          if (!cancelled) setState({ status: "ready", snapshot, files: latest });
        },
      };

      away.current = {
        get: () => files.history.getRemote(),
        set: (url) => files.history.setRemote(url),
        push: () => files.history.push(),
        pull: async () => {
          const outcome = await files.history.pull();
          // 取り込んだテキストで組み直す。競合マーカーが入っていれば、
          // それは台帳の誤りとして誤りの画面に出る
          const snapshot = await scheduler.request(await readAll(), entryPoint);
          if (!cancelled) setState({ status: "ready", snapshot, files: latest });
          return outcome;
        },
      };

      const snapshot = await build(await readAll(), entryPoint);
      if (!cancelled) setState({ status: "ready", snapshot, files: latest });
      return scheduler;
    })();

    started.catch((error: unknown) => {
      if (!cancelled) setState({ status: "failed", message: describe(error) });
    });

    return () => {
      cancelled = true;
      rebuild.current = undefined;
      past.current = undefined;
      away.current = undefined;
      inspect.current = undefined;
      suggest.current = undefined;
      ask.current = undefined;
      void started
        .then((scheduler) => scheduler.cancel())
        // 開けたものは、読み込みに失敗していても閉じる
        .catch(() => undefined)
        .finally(() => {
          if (opened) closeLedgerResources(opened);
        });
    };
  }, [open]);

  return (
    <LedgerContext
      value={{
        state,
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
        complete: async (source, line, character) => {
          const list = suggest.current;
          if (list === undefined) {
            throw new Error("The ledger is not loaded yet, so no completions can be offered");
          }
          return await list(source, line, character);
        },
        history: {
          list: async () => {
            const past_ = past.current;
            if (past_ === undefined) {
              throw new Error("The ledger is not loaded yet, so the history cannot be read");
            }
            return await past_.list();
          },
          restore: async (oid) => {
            const past_ = past.current;
            if (past_ === undefined) {
              throw new Error("The ledger is not loaded yet, so nothing can be restored");
            }
            await past_.restore(oid);
          },
        },
        remote: {
          get: async () => {
            const away_ = away.current;
            if (away_ === undefined) {
              throw new Error("The ledger is not loaded yet, so the destination cannot be read");
            }
            return await away_.get();
          },
          set: async (url) => {
            const away_ = away.current;
            if (away_ === undefined) {
              throw new Error("The ledger is not loaded yet, so the destination cannot be set");
            }
            await away_.set(url);
          },
          push: async () => {
            const away_ = away.current;
            if (away_ === undefined) {
              throw new Error("The ledger is not loaded yet, so nothing can be sent");
            }
            return await away_.push();
          },
          pull: async () => {
            const away_ = away.current;
            if (away_ === undefined) {
              throw new Error("The ledger is not loaded yet, so nothing can be pulled");
            }
            return await away_.pull();
          },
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
