import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  // rustledger の wasm は wasm-bindgen の `--target web` 出力で、.wasm を
  // `new URL("...", import.meta.url)` で参照する。esbuild の依存事前バンドルを
  // 通すとこの URL がバンドル後の位置に書き換わり .wasm を取り逃がすため除外する。
  optimizeDeps: { exclude: ["@note-kdia/rustledger-wasm"] },
  // Ledger worker は ES module として読む (wasm の動的読み込みのため)
  worker: { format: "es" },
  test: {
    environment: "happy-dom",
    setupFiles: ["./src/test/setupRustledger.ts"],
  },
});
