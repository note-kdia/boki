import { useSyncExternalStore } from "react";

/**
 * タッチ端末のソフトウェアキーボード表示状態の推定 (Loam 準拠)。
 *
 * ブラウザはキーボード開閉イベントを持たないため、入力要素にフォーカスがあり、
 * かつ visualViewport の高さがキーボード1つ分以上縮んだ状態から推定する。
 */

const MIN_KEYBOARD_HEIGHT_PX = 120;
const KEYBOARD_HEIGHT_RATIO = 0.18;

function isTypingElement(element: Element | null): boolean {
  if (!(element instanceof HTMLElement)) return false;
  if (element.isContentEditable) return true;
  if (element instanceof HTMLTextAreaElement) return !element.readOnly;
  if (element instanceof HTMLInputElement) {
    const nonTyping = new Set([
      "button",
      "checkbox",
      "color",
      "file",
      "hidden",
      "image",
      "radio",
      "range",
      "reset",
      "submit",
    ]);
    return !element.readOnly && !nonTyping.has(element.type);
  }
  return false;
}

class SoftKeyboardDetector {
  private width: number | null = null;
  private fullHeight = 0;

  observe(width: number, height: number, typing: boolean): boolean {
    if (width !== this.width) {
      this.width = width;
      this.fullHeight = 0;
    }
    this.fullHeight = Math.max(this.fullHeight, height);
    const threshold = Math.max(
      MIN_KEYBOARD_HEIGHT_PX,
      this.fullHeight * KEYBOARD_HEIGHT_RATIO,
    );
    return typing && this.fullHeight - height >= threshold;
  }
}

let visible = false;
const listeners = new Set<() => void>();
let stopWatching: (() => void) | null = null;

function notify(next: boolean): void {
  if (next === visible) return;
  visible = next;
  for (const listener of listeners) listener();
}

function startWatching(): () => void {
  const viewport = window.visualViewport;
  if (!viewport) return () => undefined;
  const detector = new SoftKeyboardDetector();

  const read = () => {
    const scale =
      Number.isFinite(viewport.scale) && viewport.scale > 0
        ? viewport.scale
        : 1;
    const width = Math.round(viewport.width * scale);
    const height = Math.min(
      Math.round(viewport.height * scale),
      window.innerHeight,
    );
    notify(detector.observe(width, height, isTypingElement(document.activeElement)));
  };
  const readAfterFocus = () => queueMicrotask(read);

  read();
  viewport.addEventListener("resize", read);
  viewport.addEventListener("scroll", read);
  window.addEventListener("resize", read);
  document.addEventListener("focusin", read);
  document.addEventListener("focusout", readAfterFocus);

  return () => {
    viewport.removeEventListener("resize", read);
    viewport.removeEventListener("scroll", read);
    window.removeEventListener("resize", read);
    document.removeEventListener("focusin", read);
    document.removeEventListener("focusout", readAfterFocus);
    visible = false;
  };
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  stopWatching ??= startWatching();
  return () => {
    listeners.delete(listener);
    if (listeners.size > 0) return;
    stopWatching?.();
    stopWatching = null;
  };
}

export function useSoftKeyboardVisible(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => visible,
    () => false,
  );
}

function subscribeViewport(listener: () => void): () => void {
  const viewport = window.visualViewport;
  viewport?.addEventListener("resize", listener);
  window.addEventListener("resize", listener);
  return () => {
    viewport?.removeEventListener("resize", listener);
    window.removeEventListener("resize", listener);
  };
}

/**
 * 拡大率によらない、いま見えている範囲の高さ (px)。
 *
 * `interactive-widget=resizes-content` 下では `window.innerHeight` がキーボード
 * 上端の実寸になる。Android 端末で `visualViewport.height` が下部バー分だけ大きく
 * 報告される場合でもはみ出さないよう、小さいほうを採る。
 */
function viewportHeight(): number | undefined {
  const viewport = window.visualViewport;
  if (!viewport) return undefined;
  const scale =
    Number.isFinite(viewport.scale) && viewport.scale > 0 ? viewport.scale : 1;
  return Math.min(Math.round(viewport.height * scale), window.innerHeight);
}

/**
 * ソフトウェアキーボードの上に残っている高さ (px)。出ていなければ undefined。
 *
 * `dvh` はキーボードが出ても縮まないので、キーボードを避けて収めたい画面は
 * この値を使う。
 */
export function useHeightAboveKeyboard(): number | undefined {
  const keyboard = useSoftKeyboardVisible();
  const height = useSyncExternalStore(
    subscribeViewport,
    viewportHeight,
    () => undefined,
  );
  return keyboard ? height : undefined;
}
