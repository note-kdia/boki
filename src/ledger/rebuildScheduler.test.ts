import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { FileMap } from "./rustledger";
import { createRebuildScheduler } from "./rebuildScheduler";
import { DEFAULT_ACCOUNT_ROOTS } from "./accountRoots";
import type { LedgerSnapshot } from "./worker/protocol";

/**
 * エディタで台帳を編集しているあいだの、組み直しのまとめ方を確かめる。
 *
 * 打鍵のたびに組み直さないこと、そして最後に表示される結果が必ず最新の
 * テキストのものであること、の両立が要件。
 */

/** 組んだ結果の代わり。どのテキストから組まれたかだけが分かればよい。 */
const snapshotOf = (files: FileMap): LedgerSnapshot => ({
  entryPoint: "main.beancount",
  directives: [],
  errors: [],
  options: { operating_currencies: [], title: Object.values(files).join() },
  accountRoots: DEFAULT_ACCOUNT_ROOTS,
  cache: { hash: "", bytes: new Uint8Array() },
  source: "parsed",
});

const contentOf = (snapshot: LedgerSnapshot) => snapshot.options.title ?? "";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("編集中の組み直し", () => {
  it("打鍵が続いているあいだは組み直さず、止まってから最後の内容だけを組む", async () => {
    const build = vi.fn((files: FileMap) => Promise.resolve(snapshotOf(files)));
    const scheduler = createRebuildScheduler(build, 200);

    scheduler.request({ "main.beancount": "2" }, "main.beancount");
    await vi.advanceTimersByTimeAsync(150);
    scheduler.request({ "main.beancount": "20" }, "main.beancount");
    await vi.advanceTimersByTimeAsync(150);
    const last = scheduler.request({ "main.beancount": "202" }, "main.beancount");

    expect(build).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(200);

    expect(build).toHaveBeenCalledTimes(1);
    expect(contentOf(await last)).toBe("202");
  });

  it("止まるまでに出した予約は、すべて同じ最新の結果を受け取る", async () => {
    const scheduler = createRebuildScheduler(
      (files: FileMap) => Promise.resolve(snapshotOf(files)),
      200,
    );

    const first = scheduler.request({ "main.beancount": "2" }, "main.beancount");
    const second = scheduler.request(
      { "main.beancount": "2025" },
      "main.beancount",
    );
    await vi.advanceTimersByTimeAsync(200);

    expect(contentOf(await first)).toBe("2025");
    expect(contentOf(await second)).toBe("2025");
  });

  it("組んでいる最中の編集は、その構築が終わってから組み直される", async () => {
    const finished: string[] = [];
    let releaseFirst!: () => void;
    const build = vi.fn((files: FileMap) => {
      const content = Object.values(files).join();
      if (content === "前半") {
        return new Promise<LedgerSnapshot>((resolve) => {
          releaseFirst = () => resolve(snapshotOf(files));
        });
      }
      return Promise.resolve(snapshotOf(files));
    });
    const scheduler = createRebuildScheduler(build, 200);

    const first = scheduler.request({ "main.beancount": "前半" }, "main.beancount");
    await vi.advanceTimersByTimeAsync(200);
    expect(build).toHaveBeenCalledTimes(1);

    // 構築が終わらないうちに編集が進む
    const second = scheduler.request({ "main.beancount": "前半と後半" }, "main.beancount");
    await vi.advanceTimersByTimeAsync(200);
    expect(build).toHaveBeenCalledTimes(1);

    releaseFirst();
    finished.push(contentOf(await first));
    await vi.advanceTimersByTimeAsync(200);
    finished.push(contentOf(await second));

    // 表示は最新のテキストで終わる
    expect(build).toHaveBeenCalledTimes(2);
    expect(finished).toEqual(["前半", "前半と後半"]);
  });

  it("組み直しが失敗したら、待っている側にも失敗が伝わる", async () => {
    const scheduler = createRebuildScheduler(
      () => Promise.reject(new Error("入口ファイルが台帳に含まれていません")),
      200,
    );

    const pending = scheduler.request({ "main.beancount": "" }, "main.beancount");
    const assertion = expect(pending).rejects.toThrow("入口ファイル");
    await vi.advanceTimersByTimeAsync(200);
    await assertion;
  });

  it("取り消したあとは組み直さない", async () => {
    const build = vi.fn((files: FileMap) => Promise.resolve(snapshotOf(files)));
    const scheduler = createRebuildScheduler(build, 200);

    scheduler.request({ "main.beancount": "2025" }, "main.beancount");
    scheduler.cancel();
    await vi.advanceTimersByTimeAsync(1000);

    expect(build).not.toHaveBeenCalled();
  });
});
