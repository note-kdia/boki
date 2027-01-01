// @vitest-environment node
import { describe, expect, it } from "vitest";

import { memoryCaches } from "../test/memoryCaches";
import type { PrecacheManifest } from "./manifest";
import { createServiceWorkerCore, type RoutedRequest } from "./swCore";

/**
 * ホーム画面に置いた boki を、電波の無いところで開いて記帳する。
 *
 * 一度開けば画面も台帳の構築もオフラインで動くこと、GitHub との通信には触れない
 * こと、新しい版への切り替えで開いたままのタブを壊さないことを確かめる。
 */

const ORIGIN = "https://boki.example";
const WASM = "/assets/rustledger_wasm_bg-same.wasm";

/** ある版のサーバー。中身は版の名前で見分ける。 */
type Release = { manifest: PrecacheManifest; files: Record<string, string> };

function release(version: string): Release {
  const app = `/assets/index-${version}.js`;
  const files = {
    "/": `<script src="${app}"></script>`,
    [app]: `app ${version}`,
    [`/assets/isomorphic-git-${version}.js`]: `git ${version}`,
    [`/assets/ledgerWorker-${version}.js`]: `worker ${version}`,
    // wasm は版が変わっても同じ
    [WASM]: "wasm",
    "/manifest.webmanifest": "{}",
  };
  return {
    files,
    manifest: { version, files: Object.keys(files), entryAssets: [app] },
  };
}

const html = (body: string) =>
  new Response(body, { headers: { "content-type": "text/html; charset=utf-8" } });

/** 一台の端末と、その端末から見えるサーバー。 */
function device(initial: Release) {
  const caches = memoryCaches();
  const server = { release: initial, online: true };
  const downloaded: string[] = [];
  let clock = 0;

  const serve = (path: string) => {
    if (!server.online) return Promise.reject(new TypeError("Failed to fetch"));
    const body = server.release.files[path];
    // 無い URL にも index.html を 200 で返す (wrangler.toml の SPA の設定)
    if (body === undefined || path === "/") {
      return Promise.resolve(html(server.release.files["/"]));
    }
    return Promise.resolve(
      new Response(body, { headers: { "content-type": "application/octet-stream" } }),
    );
  };

  return {
    server,
    downloaded,
    /** その版の Service Worker。 */
    worker: ({ manifest }: Release) =>
      createServiceWorkerCore<RoutedRequest>({
        manifest,
        caches,
        origin: ORIGIN,
        download: (path) => {
          downloaded.push(path);
          return serve(path);
        },
        forward: ({ url }) => serve(new URL(url).pathname),
        now: () => ++clock,
      }),
  };
}

const get = (path: string, mode: RequestMode = "cors"): RoutedRequest => ({
  method: "GET",
  url: new URL(path, ORIGIN).href,
  mode,
});
const open = (path: string) => get(path, "navigate");

async function textOf(response: Promise<Response> | undefined) {
  if (response === undefined) throw new Error("The service worker did not respond");
  return await (await response).text();
}

/** 一度オンラインで開いて、使い始めた端末。 */
async function openedOnce() {
  const v1 = release("v1");
  const phone = device(v1);
  const worker = phone.worker(v1);
  await worker.install();
  await worker.activate();
  return { v1, phone, worker };
}

describe("オフラインで開く", () => {
  it.each([
    "/",
    "/journal",
    "/new",
    "/balance-sheet",
    "/editor",
    "/journal?group=day",
    "/editor?file=main.beancount&line=10",
    "/new?form=simple&step=details",
  ])("一度開いた端末なら、%s がそのまま開く", async (path) => {
    const { v1, phone, worker } = await openedOnce();
    phone.server.online = false;

    expect(await textOf(worker.respond(open(path)))).toBe(v1.files["/"]);
  });

  it("台帳を組む worker と wasm、履歴を書く git も端末から読める", async () => {
    const { phone, worker } = await openedOnce();
    phone.server.online = false;

    expect(await textOf(worker.respond(get("/assets/ledgerWorker-v1.js")))).toBe(
      "worker v1",
    );
    expect(await textOf(worker.respond(get(WASM)))).toBe("wasm");
    expect(await textOf(worker.respond(get("/assets/isomorphic-git-v1.js")))).toBe(
      "git v1",
    );
  });
});

describe("Service Worker が触れない通信", () => {
  it.each([
    ["git の中継からの取得", get("/git-proxy/github.com/me/ledger.git/info/refs?service=git-upload-pack")],
    ["git の中継への送信", { ...get("/git-proxy/github.com/me/ledger.git/git-receive-pack"), method: "POST" }],
    ["トークンの交換", { ...get("/github/token"), method: "POST" }],
    ["GitHub からの戻り", open("/github/callback?code=secret&state=abc")],
    ["GitHub API", get("https://api.github.com/user/installations?per_page=100")],
  ])("%s は、そのままネットワークへ出る", async (_, request) => {
    const { worker } = await openedOnce();
    expect(worker.respond(request)).toBeUndefined();
  });
});

describe("新しい版に切り替える", () => {
  it("使い始めるまでは、いまの版の画面が出続ける", async () => {
    const { v1, phone, worker } = await openedOnce();
    const v2 = release("v2");
    phone.server.release = v2;
    const next = phone.worker(v2);

    await next.install();
    expect(await textOf(worker.respond(open("/journal")))).toBe(v1.files["/"]);

    await next.activate();
    expect(await textOf(next.respond(open("/journal")))).toBe(v2.files["/"]);
  });

  it("切り替えたあとも、前の版を開いたままのタブは台帳を切り替えられる", async () => {
    const { phone } = await openedOnce();
    const v2 = release("v2");
    phone.server.release = v2;
    const next = phone.worker(v2);
    await next.install();
    await next.activate();

    // 台帳を切り替えると worker を起動し直す。サーバーにはもう前の版が無い
    expect(await textOf(next.respond(get("/assets/ledgerWorker-v1.js")))).toBe(
      "worker v1",
    );
  });

  it("使われないまま次の版に抜かれた版ではなく、直前まで使っていた版を残す", async () => {
    const { phone } = await openedOnce();
    const [v2, v3] = [release("v2"), release("v3")];
    phone.server.release = v2;
    await phone.worker(v2).install();
    phone.server.release = v3;
    const next = phone.worker(v3);
    await next.install();
    await next.activate();

    expect(await textOf(next.respond(get("/assets/ledgerWorker-v1.js")))).toBe(
      "worker v1",
    );
    // v2 は片付いているので、サーバーの答え (index.html) がそのまま返る
    expect(await textOf(next.respond(get("/assets/ledgerWorker-v2.js")))).toBe(
      v3.files["/"],
    );
  });

  it("中身の変わらない wasm は、もう一度ダウンロードしない", async () => {
    const { phone } = await openedOnce();
    const v2 = release("v2");
    phone.server.release = v2;
    phone.downloaded.length = 0;
    await phone.worker(v2).install();

    expect(phone.downloaded).toContain("/assets/index-v2.js");
    expect(phone.downloaded).not.toContain(WASM);
  });
});

describe("新しい版が揃わなかったとき", () => {
  it("デプロイの途中で asset の代わりに HTML が返ったら、いまの版を使い続ける", async () => {
    const { v1, phone, worker } = await openedOnce();
    const v2 = release("v2");
    const missing = "/assets/ledgerWorker-v2.js";
    phone.server.release = {
      ...v2,
      files: Object.fromEntries(
        Object.entries(v2.files).filter(([path]) => path !== missing),
      ),
    };

    await expect(phone.worker(v2).install()).rejects.toThrow(missing);

    phone.server.online = false;
    expect(await textOf(worker.respond(open("/journal")))).toBe(v1.files["/"]);
  });

  it("index.html だけがまだ前の版なら、混ざった版を作らない", async () => {
    const { v1, phone } = await openedOnce();
    const v2 = release("v2");
    phone.server.release = { ...v2, files: { ...v2.files, "/": v1.files["/"] } };

    await expect(phone.worker(v2).install()).rejects.toThrow("Could not precache /");
  });

  it("途中で回線が切れても、つながってからやり直せば揃う", async () => {
    const { phone } = await openedOnce();
    const v2 = release("v2");
    phone.server.release = v2;
    const next = phone.worker(v2);

    phone.server.online = false;
    await expect(next.install()).rejects.toThrow("Failed to fetch");

    phone.server.online = true;
    await next.install();
    await next.activate();
    phone.server.online = false;
    expect(await textOf(next.respond(open("/journal")))).toBe(v2.files["/"]);
  });
});
