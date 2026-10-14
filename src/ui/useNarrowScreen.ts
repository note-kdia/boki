import { useSyncExternalStore } from "react";

/**
 * 柱を畳む狭さの画面 (スマホ) かどうか。
 *
 * 境目は `styles.css` の `@media (max-width: 48rem)` と同じ値にする。「柱が
 * 畳まれている画面では記入も簡易で始まる」が成り立つことを前提に、どちらかを
 * 動かすときは両方を動かす。
 *
 * 端末の種類 (UA) ではなく、見えている広さだけで決める。記入の方式は URL で
 * 上書きできる。
 */

const NARROW = "(max-width: 48rem)";

export function useNarrowScreen(): boolean {
  return useSyncExternalStore(subscribe, isNarrow);
}

function isNarrow(): boolean {
  return window.matchMedia(NARROW).matches;
}

function subscribe(changed: () => void): () => void {
  const query = window.matchMedia(NARROW);
  query.addEventListener("change", changed);
  return () => query.removeEventListener("change", changed);
}
