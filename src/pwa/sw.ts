import type { PrecacheManifest } from "./manifest";
import { createServiceWorkerCore } from "./swCore";

/**
 * Service Worker の入口。イベントを `swCore.ts` に繋ぐだけにする。
 *
 * 新しい版は、利用者が「更新」を押すか、すべてのタブが閉じるまで待つ。
 * 自分から `skipWaiting` は呼ばない。
 */

declare const self: ServiceWorkerGlobalScope;
/** ビルド時に `vite.sw.config.ts` が埋め込む。 */
declare const __BOKI_PRECACHE__: PrecacheManifest;

const core = createServiceWorkerCore<Request>({
  manifest: __BOKI_PRECACHE__,
  caches: self.caches,
  origin: self.location.origin,
  download: (path, init) => self.fetch(path, init),
  forward: (request) => self.fetch(request),
  now: () => Date.now(),
});

self.addEventListener("install", (event) => event.waitUntil(core.install()));

self.addEventListener("activate", (event) =>
  event.waitUntil(core.activate().then(() => self.clients.claim())),
);

self.addEventListener("fetch", (event) => {
  const response = core.respond(event.request);
  if (response !== undefined) event.respondWith(response);
});

self.addEventListener("message", (event) => {
  const message: unknown = event.data;
  if (message === "skip-waiting") event.waitUntil(self.skipWaiting());
});
