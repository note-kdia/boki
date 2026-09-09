import { useSyncExternalStore } from "react";

/**
 * 柱を畳む狭さの画面 (スマホ) かどうか。
 *
 * 境目は `styles.css` の `@media (max-width: 48rem)` と同じ値にする。「柱が
 * 畳まれている画面では記入も簡易で始まる」と一言で言い切れる状態を保つため、
 * どちらかを動かすときは両方を動かす。
 *
 * 端末の種類 (UA) は見ない。見えている広さだけで決め、外れても人が選び直せる
 * ようにしておく (記入の方式は URL で上書きできる)。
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
