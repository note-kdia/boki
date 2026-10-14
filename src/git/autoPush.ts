/**
 * 保存が止まってしばらくしたら、未送信のコミットを送るスケジューラ。
 *
 * 送るきっかけは、未送信のコミットがあること。コミットが Ctrl+S の連打や
 * フォームの記入で細かく積まれることを前提に、コミットごとには送らず、保存が
 * 止まってから一度だけまとめて送る (`rebuildScheduler` と同じ考え方)。
 *
 * このスケジューラが決めるのは送る時機だけで、何を送るか・送れなかったときに
 * どうするかは `send` が決める。送れなかったときも、ここでは再送しない。
 * 未送信のコミットは次の保存か、利用者が同期を押したときにまた送る。
 */

export type AutoPush = {
  /** 送るものができた。静かになってから一度だけ送る。 */
  notify(): void;
  /** もう送らない。台帳を閉じるとき、画面を離れるとき。 */
  cancel(): void;
};

export type AutoPushOptions = {
  /**
   * 送る関数。送り終えたところで解決する Promise を返し、解決するまで次は
   * 送らない。送れなかったときの処理は、この関数の中で行う。
   */
  send: () => Promise<void>;
  /** 最後の知らせからこれだけ静かなら送る。 */
  quietMs?: number;
};

/** 保存が続いているあいだは送らずに待つ長さ。 */
export const QUIET_MS = 3000;

export function createAutoPush({
  send,
  quietMs = QUIET_MS,
}: AutoPushOptions): AutoPush {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let sending = false;
  let cancelled = false;

  const wait = () => {
    if (cancelled) return;
    if (timer !== undefined) clearTimeout(timer);
    timer = setTimeout(start, quietMs);
  };

  const start = () => {
    timer = undefined;
    if (cancelled) return;
    // 送っている最中に積まれた分は、送り終えてからまとめて送る
    if (sending) {
      wait();
      return;
    }
    sending = true;
    void send()
      .catch(() => undefined)
      .finally(() => {
        sending = false;
      });
  };

  return {
    notify: wait,
    cancel() {
      cancelled = true;
      if (timer !== undefined) clearTimeout(timer);
      timer = undefined;
    },
  };
}
