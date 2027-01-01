import { useEffect, useState, useSyncExternalStore } from "react";

/**
 * 保存していない入力があるかを、画面をまたいで一か所に集める。
 *
 * 入力を持つ画面は `useUnsavedWork` で申告し、一つでも申告があるあいだは、
 * タブを閉じるときに引き止め (beforeunload)、アプリの更新も適用させない。
 */

const holders = new Set<symbol>();
const listeners = new Set<() => void>();

const warn = (event: BeforeUnloadEvent) => event.preventDefault();

function changed(): void {
  // 申告があるあいだだけ登録する (同じ関数の二重登録は無視される)
  if (holders.size > 0) window.addEventListener("beforeunload", warn);
  else window.removeEventListener("beforeunload", warn);
  for (const listener of listeners) listener();
}

/** `active` のあいだ、保存していない入力があると申告する。 */
export function useUnsavedWork(active: boolean): void {
  useEffect(() => {
    if (!active) return;
    const holder = Symbol("unsaved work");
    holders.add(holder);
    changed();
    return () => {
      holders.delete(holder);
      changed();
    };
  }, [active]);
}

/**
 * 開いたときの値から変わっているあいだ、保存していない入力があると申告する。
 * 保存か取り消しで閉じるフォームに使う。
 */
export function useUnsavedChanges(value: unknown): void {
  const now = JSON.stringify(value);
  const [opened] = useState(now);
  useUnsavedWork(now !== opened);
}

/** どこかの画面に、保存していない入力があるか。 */
export function useHasUnsavedWork(): boolean {
  return useSyncExternalStore(subscribe, () => holders.size > 0);
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
