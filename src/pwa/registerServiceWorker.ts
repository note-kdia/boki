import { announceUpdate } from "./appUpdate";

/**
 * Service Worker を登録し、新しい版が揃ったら知らせる。
 *
 * 切り替えるのは利用者が「更新」を押したときだけで、リロードするのも押した
 * タブだけ。ほかのタブは、書きかけがあるかもしれないので触らない。
 */

/** 画面に戻るたびに更新を確かめるときの、最短の間隔。 */
export const CHECK_INTERVAL_MS = 60 * 60 * 1000;

export async function registerServiceWorker(
  container: ServiceWorkerContainer,
  reload: () => void,
  now: () => number = Date.now,
): Promise<void> {
  const registration = await container.register("/sw.js", {
    updateViaCache: "none",
  });

  const apply = () => {
    const { waiting } = registration;
    // 別のタブが先に切り替えていれば、読み直すだけで新しい版になる
    if (waiting === null) {
      reload();
      return;
    }
    container.addEventListener("controllerchange", reload, { once: true });
    waiting.postMessage("skip-waiting");
  };
  const offer = () => {
    // 初めて登録したときは、置き換える版が無いので知らせない
    if (registration.waiting === null || registration.active === null) return;
    // 版ごとに別の関数を渡し、閉じた知らせも次の版ではまた出るようにする
    announceUpdate(() => apply());
  };

  const watch = (worker: ServiceWorker | null) =>
    worker?.addEventListener("statechange", () => {
      if (worker.state === "installed") offer();
    });

  offer();
  watch(registration.installing);
  registration.addEventListener("updatefound", () =>
    watch(registration.installing),
  );

  // ホーム画面から開いたアプリは何日も開いたままになるので、戻ってきたときに
  // 確かめる
  let checked = now();
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState !== "visible" || !navigator.onLine) return;
    if (now() - checked < CHECK_INTERVAL_MS) return;
    checked = now();
    registration.update().catch((error: unknown) => {
      console.warn("Could not check for an app update", error);
    });
  });
}
