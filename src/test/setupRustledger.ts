import "fake-indexeddb/auto";

import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { cleanup } from "@testing-library/react";
import { afterEach, beforeAll } from "vitest";

import { loadRustledger } from "../ledger/rustledger";

// Node には file: を取得できる fetch がないので、wasm はバイト列で渡す。
// ブラウザ側の既定経路 (同梱 .wasm を fetch) はここでは通らない。
const wasmPath = createRequire(import.meta.url).resolve(
  "@note-kdia/rustledger-wasm/rustledger_wasm_bg.wasm",
);

beforeAll(async () => {
  await loadRustledger(await readFile(wasmPath));
});

// vitest の globals を切ってあるので、testing-library の自動片付けは働かない。
// 前のテストの DOM が残ると getByText が二つ見つけて落ちるため、明示的に外す。
afterEach(cleanup);

// 画面は閲覧者の都合 (前回の絞り込み、前回の書き込み先) を localStorage に
// 覚える。テストのあいだで持ち越すと、前のテストの条件で次が始まってしまう。
// Worker のテストは Node の環境で動き、localStorage が無い。
afterEach(() => globalThis.localStorage?.clear());
