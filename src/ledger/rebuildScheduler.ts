import type { FileMap } from "./rustledger";
import type { LedgerSnapshot } from "./worker/protocol";

/**
 * 編集にあわせた台帳の組み直しをまとめる。
 *
 * 一文字打つたびに組み直すと wasm 側の仕事が積み上がるので、入力が止まってから
 * 最後の内容だけを組む。組んでいる最中に届いた編集は、その構築が終わってから
 * 改めて組み直すので、表示が古い内容のまま残ることはない。
 */

export type RebuildScheduler = {
  /**
   * 組み直しを予約する。返る Promise は、この予約以降に実際に走った構築の
   * 結果で解決する。
   */
  request(files: FileMap, entryPoint: string): Promise<LedgerSnapshot>;
  /** 予約済みの組み直しを取り消す。待っている Promise は解決しない。 */
  cancel(): void;
};

type Build = (files: FileMap, entryPoint: string) => Promise<LedgerSnapshot>;

type Waiter = {
  resolve(snapshot: LedgerSnapshot): void;
  reject(error: unknown): void;
};

export function createRebuildScheduler(
  build: Build,
  delayMs = 200,
): RebuildScheduler {
  let queued: { files: FileMap; entryPoint: string } | undefined;
  let waiters: Waiter[] = [];
  let timer: ReturnType<typeof setTimeout> | undefined;
  let building = false;

  function schedule() {
    if (timer !== undefined) clearTimeout(timer);
    timer = setTimeout(run, delayMs);
  }

  function run() {
    timer = undefined;
    // 構築中に来た予約は、今の構築が終わってから改めて組む
    if (building || queued === undefined) return;

    const { files, entryPoint } = queued;
    const settling = waiters;
    queued = undefined;
    waiters = [];
    building = true;

    build(files, entryPoint)
      .then(
        (snapshot) => settling.forEach((w) => w.resolve(snapshot)),
        (error: unknown) => settling.forEach((w) => w.reject(error)),
      )
      .finally(() => {
        building = false;
        if (queued !== undefined) schedule();
      });
  }

  return {
    request(files, entryPoint) {
      queued = { files, entryPoint };
      schedule();
      return new Promise((resolve, reject) => {
        waiters.push({ resolve, reject });
      });
    },

    cancel() {
      if (timer !== undefined) clearTimeout(timer);
      timer = undefined;
      queued = undefined;
      waiters = [];
    },
  };
}
