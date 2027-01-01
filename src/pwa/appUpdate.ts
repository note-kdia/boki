import { useSyncExternalStore } from "react";

/**
 * 適用を待っている新しい版。見つけるのは `registerServiceWorker.ts`、知らせるのは
 * `UpdateBar.tsx` で、ここは両者の受け渡しだけをする。
 */

/** 新しい版に切り替える関数。呼ぶと、このタブがリロードされる。 */
export type ApplyUpdate = () => void;

let available: ApplyUpdate | undefined;
const listeners = new Set<() => void>();

/** 新しい版が使えるようになったと知らせる。undefined で取り下げる。 */
export function announceUpdate(apply: ApplyUpdate | undefined): void {
  available = apply;
  for (const listener of listeners) listener();
}

export function useAvailableUpdate(): ApplyUpdate | undefined {
  return useSyncExternalStore(subscribe, () => available);
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
