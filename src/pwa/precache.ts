import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { join, relative, sep } from "node:path";

import type { PrecacheManifest } from "./manifest.ts";

/**
 * `dist` の中身から、Service Worker に埋め込む一覧を作る (ビルド時だけ動く)。
 *
 * 出力されたものをすべて載せる。欠けるとオフラインで台帳を組めなくなるものが
 * 見当たらなければ、黙って進まずにビルドを止める。
 */

/** 配信の設定と Service Worker 自身は、画面が読むファイルではない。 */
const EXCLUDED = new Set(["_headers", "sw.js"]);

const REQUIRED: readonly { name: string; pattern: RegExp }[] = [
  { name: "index.html", pattern: /^\/$/ },
  { name: "the ledger worker", pattern: /^\/assets\/ledgerWorker-[^/]+\.js$/ },
  { name: "the rustledger wasm", pattern: /^\/assets\/rustledger_wasm_bg-[^/]+\.wasm$/ },
];

export async function readPrecacheManifest(
  directory: string,
): Promise<PrecacheManifest> {
  const found = await readdir(directory, { recursive: true, withFileTypes: true });
  const names = found
    .filter((entry) => entry.isFile())
    .map((entry) =>
      relative(directory, join(entry.parentPath, entry.name)).split(sep).join("/"),
    )
    .filter((name) => !EXCLUDED.has(name))
    .sort();

  const files = names.map((name) => (name === "index.html" ? "/" : `/${name}`));
  for (const { name, pattern } of REQUIRED) {
    if (!files.some((file) => pattern.test(file))) {
      throw new Error(`Cannot build the service worker: ${name} is not in ${directory}`);
    }
  }

  const contents = await Promise.all(
    names.map((name) => readFile(join(directory, name))),
  );
  const hash = createHash("sha256");
  contents.forEach((content, index) => {
    hash.update(`${files[index]}\n${content.length}\n`).update(content);
  });

  const html = contents[files.indexOf("/")].toString("utf8");
  return {
    version: hash.digest("hex").slice(0, 16),
    files,
    entryAssets: files.filter(
      (file) => file.startsWith("/assets/") && html.includes(file),
    ),
  };
}
