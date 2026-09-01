import { useEffect, useState } from "react";

import { loadRustledger } from "./ledger/rustledger";

/**
 * Phase 0 の仮の画面。wasm がブラウザで実際に読み込めることを目視で確かめる。
 * Phase 3 で仕訳帳ビューに置き換える。
 */
export function App() {
  const [status, setStatus] = useState("rustledger を読み込み中…");

  useEffect(() => {
    let cancelled = false;
    loadRustledger().then(
      (rustledger) => {
        if (!cancelled) setStatus(`rustledger ${rustledger.version()}`);
      },
      (error: unknown) => {
        if (!cancelled) setStatus(`読み込みに失敗しました: ${String(error)}`);
      },
    );
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <main>
      <h1>ray</h1>
      <p>{status}</p>
    </main>
  );
}
