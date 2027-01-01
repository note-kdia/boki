// @vitest-environment node
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { memoryCaches } from "../test/memoryCaches";
import { readPrecacheManifest } from "./precache";
import { createServiceWorkerCore } from "./swCore";

/**
 * ビルドの出力から Service Worker に渡す一覧を作るところと、配信の設定
 * (wrangler.toml) との取り決め。
 */

const DIST: Record<string, string> = {
  "index.html": `<script type="module" src="/assets/index-a.js"></script>`,
  "assets/index-a.js": "app",
  "assets/isomorphic-git-a.js": "git",
  "assets/ledgerWorker-a.js": "worker",
  "assets/rustledger_wasm_bg-a.wasm": "wasm",
  "icons/icon-192.png": "icon",
  "manifest.webmanifest": "{}",
  _headers: "/*",
  "sw.js": "前のビルドの残り",
};

const made: string[] = [];

async function dist(files: Record<string, string>): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), "boki-dist-"));
  made.push(directory);
  for (const [name, content] of Object.entries(files)) {
    await mkdir(dirname(join(directory, name)), { recursive: true });
    await writeFile(join(directory, name), content);
  }
  return directory;
}

afterEach(async () => {
  for (const directory of made.splice(0)) {
    await rm(directory, { recursive: true });
  }
});

describe("端末に置くファイルの一覧", () => {
  it("画面が読むものはすべて載り、配信の設定と sw.js 自身は載らない", async () => {
    const { files, entryAssets } = await readPrecacheManifest(await dist(DIST));

    expect([...files].sort()).toEqual([
      "/",
      "/assets/index-a.js",
      "/assets/isomorphic-git-a.js",
      "/assets/ledgerWorker-a.js",
      "/assets/rustledger_wasm_bg-a.wasm",
      "/icons/icon-192.png",
      "/manifest.webmanifest",
    ]);
    expect(entryAssets).toEqual(["/assets/index-a.js"]);
  });

  it("名前に指紋の無いファイルが変わっただけでも、新しい版になる", async () => {
    const before = await readPrecacheManifest(await dist(DIST));
    const same = await readPrecacheManifest(await dist(DIST));
    const after = await readPrecacheManifest(
      await dist({ ...DIST, "icons/icon-192.png": "描き直した絵" }),
    );

    expect(same.version).toBe(before.version);
    expect(after.version).not.toBe(before.version);
  });

  it.each(["assets/ledgerWorker-a.js", "assets/rustledger_wasm_bg-a.wasm"])(
    "%s が無ければ、オフラインで台帳を組めないのでビルドを止める",
    async (missing) => {
      const files = Object.fromEntries(
        Object.entries(DIST).filter(([name]) => name !== missing),
      );
      await expect(readPrecacheManifest(await dist(files))).rejects.toThrow(
        "Cannot build the service worker",
      );
    },
  );
});

it("Cloudflare Worker に渡す URL には、Service Worker は触れない", async () => {
  const toml = await readFile(resolve(process.cwd(), "wrangler.toml"), "utf8");
  const listed = /^run_worker_first = \[(.*)\]$/m.exec(toml)?.[1] ?? "";
  const paths = [...listed.matchAll(/"([^"]+)"/g)].map(([, path]) =>
    path.replace("*", "github.com/me/ledger.git/info/refs"),
  );
  expect(paths.length).toBeGreaterThan(0);

  const unreachable = () => Promise.reject(new Error("must not be fetched"));
  const worker = createServiceWorkerCore({
    manifest: { version: "a", files: ["/"], entryAssets: [] },
    caches: memoryCaches(),
    origin: "https://boki.example",
    download: unreachable,
    forward: unreachable,
    now: () => 0,
  });
  for (const path of paths) {
    const url = `https://boki.example${path}`;
    expect(worker.respond({ method: "GET", url, mode: "cors" })).toBeUndefined();
    expect(worker.respond({ method: "GET", url, mode: "navigate" })).toBeUndefined();
  }
});
