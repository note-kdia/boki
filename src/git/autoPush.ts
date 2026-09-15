/**
 * 保存が落ち着いたら送る。
 *
 * 送るきっかけは、送っていないコミットがあること。コミットは Ctrl+S の連打でも
 * フォームの記入でも細かく積まれるので、一こまごとに送りにいかず、静かに
 * なってから一度だけまとめて送る (`rebuildScheduler` と同じ考え方)。
 *
 * ここが持つのは間合いだけで、何を送るか・送れなかったときにどうするかは
 * 渡す側 (`send` の中) が決める。送れなかったことをここから繰り返さないのは、
 * 届かない相手に押しかけても届かないため。送っていないものが残ることは点で
 * 出ているので、次の保存か、手で押したときにまた送られる。
 */

export type AutoPush = {
  /** 送るものができた。静かになってから一度だけ送る。 */
  notify(): void;
  /** もう送らない。台帳を閉じるとき、画面を離れるとき。 */
  cancel(): void;
};

export type AutoPushOptions = {
  /**
   * 送る。済むまで次は送らないので、送り終えたところで解決する約束を返す。
   * 送れなかったことの始末は、この中で付ける (ここでは繰り返さない)。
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
