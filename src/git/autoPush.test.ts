import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createAutoPush } from "./autoPush";

/**
 * 保存が落ち着いたら送る、その間合い。
 *
 * 保存は連打される (Ctrl+S、フォームの記入、取り込み)。そのたびに送りに
 * いかず、静かになってから一度だけ送ることと、送っている最中に積まれた分を
 * 落とさないことの両立が要件。
 */

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("保存が落ち着いたら送る", () => {
  it("続けて保存しても、静かになってから一度だけ送る", async () => {
    const send = vi.fn(() => Promise.resolve());
    const auto = createAutoPush({ send, quietMs: 3000 });

    // 三こま書いて保存する。そのあいだは送りにいかない
    auto.notify();
    await vi.advanceTimersByTimeAsync(2000);
    auto.notify();
    await vi.advanceTimersByTimeAsync(2000);
    auto.notify();
    expect(send).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(3000);

    expect(send).toHaveBeenCalledTimes(1);
  });

  it("送っている最中の保存は、送り終えてからまとめて送る", async () => {
    let finish = () => {};
    const send = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    );
    const auto = createAutoPush({ send, quietMs: 3000 });

    auto.notify();
    await vi.advanceTimersByTimeAsync(3000);
    expect(send).toHaveBeenCalledTimes(1);

    // まだ送っているあいだに、二こま書いて保存する
    auto.notify();
    await vi.advanceTimersByTimeAsync(3000);
    auto.notify();
    // 送りが重ならない。二本目の送りは開始しない
    expect(send).toHaveBeenCalledTimes(1);

    finish();
    await vi.advanceTimersByTimeAsync(3000);

    // 待っていた分は、一度にまとめて送られる
    expect(send).toHaveBeenCalledTimes(2);
  });

  it("送れなかったときは、自分からは送り直さない", async () => {
    // 届かない相手に押しかけても届かない。次の保存か、手で押すまで待つ
    const send = vi.fn(() => Promise.reject(new Error("Failed to fetch")));
    const auto = createAutoPush({ send, quietMs: 3000 });

    auto.notify();
    await vi.advanceTimersByTimeAsync(3000);
    expect(send).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(60000);
    expect(send).toHaveBeenCalledTimes(1);

    // 次に保存すれば、また送りにいく
    auto.notify();
    await vi.advanceTimersByTimeAsync(3000);
    expect(send).toHaveBeenCalledTimes(2);
  });

  it("やめたあとは送らない", async () => {
    // 台帳を閉じた、別の台帳に切り替えた
    const send = vi.fn(() => Promise.resolve());
    const auto = createAutoPush({ send, quietMs: 3000 });

    auto.notify();
    auto.cancel();
    await vi.advanceTimersByTimeAsync(60000);

    expect(send).not.toHaveBeenCalled();
    // やめたあとの知らせも拾わない
    auto.notify();
    await vi.advanceTimersByTimeAsync(60000);
    expect(send).not.toHaveBeenCalled();
  });
});
