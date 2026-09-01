import "fake-indexeddb/auto";

import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { beforeAll } from "vitest";

import { loadRustledger } from "../ledger/rustledger";

// Node には file: を取得できる fetch がないので、wasm はバイト列で渡す。
// ブラウザ側の既定経路 (同梱 .wasm を fetch) はここでは通らない。
const wasmPath = createRequire(import.meta.url).resolve(
  "@rustledger/wasm/rustledger_wasm_bg.wasm",
);

beforeAll(async () => {
  await loadRustledger(await readFile(wasmPath));
});
