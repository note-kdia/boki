import { useEffect, useState } from "react";

import { spawnLedgerClient } from "./ledger/worker/ledgerClient";
import { openFileStore, seedSampleLedger } from "./storage/fileStore";
import { openLedgerCache } from "./storage/ledgerCache";

/**
 * Phase 2 時点の仮の画面。保存層から worker 経由で台帳を読むところまでが
 * 通っていることを目視で確かめる。Phase 3 で仕訳帳ビューに置き換える。
 */
export function App() {
  const [status, setStatus] = useState("台帳を読み込み中…");

  useEffect(() => {
    let cancelled = false;
    const client = spawnLedgerClient();

    (async () => {
      const store = await openFileStore();
      await seedSampleLedger(store);
      const entryPoint = await store.getEntryPoint();
      if (entryPoint === undefined) {
        throw new Error("入口ファイルが決まっていません");
      }

      const cacheStore = await openLedgerCache();
      const snapshot = await client.build(
        await store.readAll(),
        entryPoint,
        await cacheStore.read(),
      );
      // 次の起動でパースを省けるよう、組んだ結果を残す
      await cacheStore.write(snapshot.cache);
      return snapshot;
    })().then(
      (snapshot) => {
        if (cancelled) return;
        const transactions = snapshot.directives.filter(
          (d) => d.type === "transaction",
        ).length;
        setStatus(
          `${snapshot.options.title ?? snapshot.entryPoint}: 仕訳 ${transactions} 件 / 誤り ${snapshot.errors.length} 件 (${snapshot.source === "cache" ? "キャッシュから" : "パースして"}読み込み)`,
        );
      },
      (error: unknown) => {
        if (!cancelled) setStatus(`読み込みに失敗しました: ${String(error)}`);
      },
    );

    return () => {
      cancelled = true;
      client.close();
    };
  }, []);

  return (
    <main>
      <h1>ray</h1>
      <p>{status}</p>
    </main>
  );
}
