import type { HttpClient } from "isomorphic-git";
import { describe, expect, it } from "vitest";

import { openFileStore } from "./fileStore";
import { openRepository } from "./repository";

/**
 * 重なった git の操作。
 *
 * 保存が落ち着いたら自分で送るようになったので、送っている最中に人が git の
 * 画面で取り込みを押す、という重なりが普通に起きる。isomorphic-git は index も
 * working tree も同じ fs の上で書き換えるため、二つが同時に動くと互いの途中を
 * 踏む。
 *
 * 操作は入口で一列に並べ、あとから来たほうは前のが済んでから動く。
 */

const LEDGER = `2025-01-01 open Assets:Cash JPY
`;

const DESTINATION = "https://ledger.example/boki.git";

let counter = 0;

/** しばらく先を待つ。実際の網とのやり取りが遅いのと同じ。 */
const settle = () => new Promise((resolve) => setTimeout(resolve, 10));

describe("重なった操作", () => {
  it("送っている最中に押した取り込みは、送り終えてから相手に届く", async () => {
    // 相手に当たったところを順に控える。合図するまで応えない
    const reached: string[] = [];
    let release = () => {};
    const waited = new Promise<void>((resolve) => {
      release = resolve;
    });
    const http: HttpClient = {
      request: async ({ url }) => {
        reached.push(url.includes("receive-pack") ? "送る" : "取り込む");
        await waited;
        // 終わり方は問わない。ここで見るのは順だけ
        throw new TypeError("Failed to fetch");
      },
    };

    const store = await openFileStore(`boki-serial-${counter++}`, {
      openHistory: (fs) =>
        openRepository(fs, "/", { openHttp: () => Promise.resolve(http) }),
    });
    await store.write("main.beancount", LEDGER);
    await store.history.setRemote(DESTINATION);

    // 保存が落ち着いたので、自分で送り始めた
    const sending = store.history.push();
    // まだ送り終えていないうちに、人が取り込みを押す
    const pulling = store.history.pull();
    await settle();

    // 送っている最中は、取り込みは相手に触りにいかない
    expect(reached).toEqual(["送る"]);

    release();
    await Promise.all([sending, pulling]);

    expect(reached).toEqual(["送る", "取り込む"]);
  });
});
