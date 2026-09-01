import { useEffect, useRef, useState, type ReactNode } from "react";

import { seedSampleLedger } from "../storage/fileStore";
import { LedgerContext, type LedgerState } from "./ledgerContext";
import {
  closeLedgerResources,
  openLedgerResources,
  type LedgerResources,
} from "./ledgerResources";
import { createRebuildScheduler } from "./rebuildScheduler";
import type { FileMap } from "./rustledger";

/**
 * 台帳を読み込み、画面に配る。
 *
 * 保存領域・worker・パースキャッシュを開くのはここだけ。テストからは
 * `open` を差し替えて、実 Worker を立てずに同じ経路を通す。
 */

/** ファイルを保存して台帳を組み直す処理。読み込みが済んでから差し込まれる。 */
type Rebuild = (path: string, content: string) => Promise<void>;

export type LedgerProviderProps = {
  children: ReactNode;
  open?: () => Promise<LedgerResources>;
};

export function LedgerProvider({
  children,
  open = openLedgerResources,
}: LedgerProviderProps) {
  const [state, setState] = useState<LedgerState>({ status: "loading" });
  // save の実体。読み込みが済むまでは undefined。
  const rebuild = useRef<Rebuild | undefined>(undefined);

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
          "入口ファイルが決まっていません。台帳を取り込み直してください",
        );
      }

      // 直前の構築結果。指紋が合えばパースを省ける。
      let known = await cache.read();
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
        const snapshot = await scheduler.request(await files.readAll(), entryPoint);
        if (!cancelled) setState({ status: "ready", snapshot });
      };

      const snapshot = await build(await files.readAll(), entryPoint);
      if (!cancelled) setState({ status: "ready", snapshot });
      return scheduler;
    })();

    started.catch((error: unknown) => {
      if (!cancelled) setState({ status: "failed", message: describe(error) });
    });

    return () => {
      cancelled = true;
      rebuild.current = undefined;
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
            throw new Error("台帳がまだ読み込まれていないので保存できません");
          }
          await apply(path, content);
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
