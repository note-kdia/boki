import { defineConfig } from "vite";

import { readPrecacheManifest } from "./src/pwa/precache.ts";

/**
 * `dist/sw.js` だけを作る二回目のビルド。
 *
 * 一回目の出力をすべて一覧にして埋め込むので、`vite build` のあとに動かす
 * (package.json の `build`)。
 */
export default defineConfig(async () => ({
  define: {
    __BOKI_PRECACHE__: JSON.stringify(await readPrecacheManifest("dist")),
  },
  build: {
    // 一回目の出力に書き足す
    emptyOutDir: false,
    copyPublicDir: false,
    rolldownOptions: {
      input: "src/pwa/sw.ts",
      // 登録する URL が変わらないよう、指紋は付けない
      output: { format: "iife" as const, entryFileNames: "sw.js" },
    },
  },
}));
