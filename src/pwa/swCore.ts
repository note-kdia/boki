import type { PrecacheManifest } from "./manifest";

/**
 * Service Worker の中身。`sw.ts` はイベントをここに繋ぐだけにし、キャッシュと
 * 通信は外から受け取る (`ledgerWorkerCore.ts` と同じ分け方)。
 *
 * ビルドの出力をすべて端末に置き、画面と台帳の構築をオフラインでも動かす。
 * 台帳そのものは IndexedDB にあり、ここでは触れない。
 */

const CACHE_PREFIX = "boki-app-";

/** キャッシュが使われ始めた時刻を控えるキー。ファイルの URL とは重ならない。 */
const ACTIVATED_KEY = "/__boki_activated__";

const ASSETS = "/assets/";

/**
 * Service Worker が触れない URL。git の中継、トークンの交換、GitHub からの戻り
 * (認可コードが URL に載る)、Cloudflare 自身の URL。
 */
const BYPASS = ["/git-proxy/", "/github/", "/cdn-cgi/"];

type AppCache = {
  match(path: string): Promise<Response | undefined>;
  put(path: string, response: Response): Promise<void>;
};

/** `CacheStorage` のうち使うところ。 */
export type AppCaches = {
  has(name: string): Promise<boolean>;
  keys(): Promise<string[]>;
  delete(name: string): Promise<boolean>;
  open(name: string): Promise<AppCache>;
};

/** 経路を決めるのに見るところ。 */
export type RoutedRequest = Pick<Request, "method" | "url" | "mode">;

export type ServiceWorkerCoreOptions<R extends RoutedRequest> = {
  manifest: PrecacheManifest;
  caches: AppCaches;
  /** このアプリのオリジン。 */
  origin: string;
  /** 一覧のファイルを取ってくる。 */
  download(path: string, init?: { cache: "reload" }): Promise<Response>;
  /** 来た要求を、そのままネットワークへ出す。 */
  forward(request: R): Promise<Response>;
  now(): number;
};

export type ServiceWorkerCore<R extends RoutedRequest> = {
  /** 一覧のファイルを揃える。一つでも揃わなければ例外にし、旧版を使い続けさせる。 */
  install(): Promise<void>;
  /** この版を使い始める。直前の版だけを残して、古いキャッシュを消す。 */
  activate(): Promise<void>;
  /** 要求に応える。触れない要求なら undefined を返し、ブラウザに任せる。 */
  respond(request: R): Promise<Response> | undefined;
};

export function createServiceWorkerCore<R extends RoutedRequest>({
  manifest,
  caches,
  origin,
  download,
  forward,
  now,
}: ServiceWorkerCoreOptions<R>): ServiceWorkerCore<R> {
  const cacheName = `${CACHE_PREFIX}${manifest.version}`;
  const files = new Set(manifest.files);

  const appCacheNames = async () =>
    (await caches.keys()).filter((name) => name.startsWith(CACHE_PREFIX));

  /** この版のファイル。 */
  const current = async (path: string) =>
    (await caches.has(cacheName))
      ? await (await caches.open(cacheName)).match(path)
      : undefined;

  /**
   * どれかの版が持っている asset。名前に指紋が入っているので、どの版から
   * 取り出しても中身は同じ。
   */
  const anyAsset = async (path: string) => {
    for (const name of await appCacheNames()) {
      const found = await (await caches.open(name)).match(path);
      if (found !== undefined) return found;
    }
    return undefined;
  };

  /**
   * 取得した応答がそのファイルか。サーバーは無い URL にも `index.html` を 200 で
   * 返すので、状態だけでは見分けられない。
   */
  const isExpected = async (path: string, response: Response) => {
    if (!response.ok || response.redirected) return false;
    const html = (response.headers.get("content-type") ?? "").includes("text/html");
    if (path !== "/") return !html;
    if (!html) return false;
    // デプロイの途中では、別の版の HTML が返ることがある
    const text = await response.clone().text();
    return manifest.entryAssets.every((asset) => text.includes(asset));
  };

  const fetchFile = async (path: string) => {
    if (path.startsWith(ASSETS)) {
      // 開いている画面が読んだばかりなので、まず HTTP キャッシュを使う
      const response = await download(path);
      if (await isExpected(path, response)) return response;
    }
    const response = await download(path, { cache: "reload" });
    if (await isExpected(path, response)) return response;
    throw new Error(
      `Could not precache ${path}: got ${response.status} ${response.headers.get("content-type") ?? ""}`,
    );
  };

  /** 足りないファイルだけを揃える。変わっていない asset は前の版から写す。 */
  const fill = async () => {
    const cache = await caches.open(cacheName);
    const results = await Promise.allSettled(
      manifest.files.map(async (path) => {
        if ((await cache.match(path)) !== undefined) return;
        const known = path.startsWith(ASSETS) ? await anyAsset(path) : undefined;
        await cache.put(path, known ?? (await fetchFile(path)));
      }),
    );
    const failed = results.find((result) => result.status === "rejected");
    if (failed !== undefined) throw failed.reason;
  };

  /** 使い始めた時刻。まだ使われていないキャッシュなら undefined。 */
  const activatedAt = async (name: string) => {
    const mark = await (await caches.open(name)).match(ACTIVATED_KEY);
    return mark === undefined ? undefined : Number(await mark.text());
  };

  const removeOldCaches = async () => {
    const others = (await appCacheNames()).filter((name) => name !== cacheName);
    const used = await Promise.all(
      others.map(async (name) => ({ name, at: (await activatedAt(name)) ?? -1 })),
    );
    // 直前の版は残す。開いたままのタブが、あとから読む asset を取り出せるように
    const previous = used
      .filter(({ at }) => at >= 0)
      .sort((left, right) => right.at - left.at)[0]?.name;
    await Promise.all(
      others.filter((name) => name !== previous).map((name) => caches.delete(name)),
    );
  };

  return {
    install: async () => {
      // 同じ版のキャッシュが既にあれば、使用中かもしれないので消さない
      const existed = await caches.has(cacheName);
      try {
        await fill();
      } catch (error: unknown) {
        if (!existed) await caches.delete(cacheName);
        throw error;
      }
    },

    activate: async () => {
      // 待っているあいだに消されていたら、揃え直す。揃わなくても、足りない分は
      // ネットワークから取れるので使い始める
      await fill().catch((error: unknown) =>
        console.error("Could not complete the app cache", error),
      );
      const cache = await caches.open(cacheName);
      await cache.put(ACTIVATED_KEY, new Response(String(now())));
      await removeOldCaches();
    },

    respond: (request) => {
      const url = new URL(request.url);
      if (request.method !== "GET" || url.origin !== origin) return undefined;
      const { pathname } = url;
      if (BYPASS.some((prefix) => pathname.startsWith(prefix))) return undefined;

      if (pathname !== "/" && files.has(pathname)) {
        return current(pathname).then((found) => found ?? forward(request));
      }
      if (pathname.startsWith(ASSETS)) {
        return anyAsset(pathname).then((found) => found ?? forward(request));
      }
      // 画面の行き先は react-router が決める。パスもクエリも見ずに同じ HTML を返す
      if (request.mode === "navigate") {
        return current("/").then((found) => found ?? forward(request));
      }
      return undefined;
    },
  };
}
