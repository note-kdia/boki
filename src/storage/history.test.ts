import { describe, expect, it } from "vitest";

import { adoptEntryPoint, openFileStore } from "./fileStore";
import { openLedgerFs } from "./fs";
import { openRepository } from "./repository";

/**
 * 台帳の履歴。書き間違えても前の状態に戻れることを確かめる。
 *
 * 履歴は保存の内側で勝手に積まれる。使う人が git を意識してコミットする場面は
 * 無いので、ここでも「保存する」だけを行い、その結果として履歴を見る。
 */

let counter = 0;
const freshStore = () => openFileStore(`boki-history-${counter++}`);

const JANUARY = `2025-01-01 open Assets:Cash JPY

2025-01-05 * "スーパー" "食料品"
  Expenses:Food   1200 JPY
  Assets:Cash
`;

describe("保存が履歴になる", () => {
  it("書き足すたびに、その時点が履歴に積まれる", async () => {
    const store = await freshStore();

    await store.write("main.beancount", JANUARY);
    await store.write("main.beancount", `${JANUARY}\n2025-01-06 * "本屋" ""\n`);

    const log = await store.history.log();
    expect(log).toHaveLength(2);
    // 書き足しと、その前の作成が区別できる
    expect(log[1].message).toBe("create main.beancount");
    // 新しいものが先頭
    expect(log[0].message).toBe("modify main.beancount");
  });

  it("同じ内容で保存し直しても、履歴は伸びない", async () => {
    const store = await freshStore();

    await store.write("main.beancount", JANUARY);
    await store.write("main.beancount", JANUARY);

    expect(await store.history.log()).toHaveLength(1);
  });

  it("取り込みや削除も、何をしたかが分かる形で残る", async () => {
    const store = await freshStore();

    await store.writeAll({ "main.beancount": JANUARY }, "import main.beancount");
    await store.remove("main.beancount");

    expect((await store.history.log()).map((c) => c.message)).toEqual([
      "delete main.beancount",
      "import main.beancount",
    ]);
  });
});

describe("前の状態に戻る", () => {
  it("消してしまったファイルも、履歴の時点から取り出せる", async () => {
    const store = await freshStore();

    await store.write("main.beancount", JANUARY);
    await store.write("sub.beancount", "2025-02-01 open Assets:Bank JPY\n");
    await store.remove("sub.beancount");

    expect(Object.keys(await store.readAll())).toEqual(["main.beancount"]);

    // 消す前のコミット (削除の一つ前) には、両方そろっている
    const [, beforeDeletion] = await store.history.log();
    expect(await store.history.readLedger(beforeDeletion.oid)).toEqual({
      "main.beancount": JANUARY,
      "sub.beancount": "2025-02-01 open Assets:Bank JPY\n",
    });
  });

  it("入口ファイルの設定も一緒に残る", async () => {
    const store = await freshStore();

    await store.write("main.beancount", JANUARY);
    await store.setEntryPoint("main.beancount");

    const [latest] = await store.history.log();
    const files = await store.history.readLedger(latest.oid);
    expect(JSON.parse(files["boki.json"])).toEqual({
      entryPoint: "main.beancount",
    });
  });
});

describe("コミットされていない変更", () => {
  it("捨てれば、最後にコミットした中身に戻る", async () => {
    const name = `boki-history-${counter++}`;
    const store = await openFileStore(name);
    await store.write("main.beancount", JANUARY);

    // 保存を経ずにテキストが変わった状態 (コミットに失敗した後など)
    const fs = openLedgerFs(name);
    await fs.promises.writeFile("/main.beancount", "2025-01-01 誤り\n", "utf8");

    expect((await store.history.status()).changes).toEqual([
      { path: "main.beancount", kind: "modified" },
    ]);

    await store.history.discard("main.beancount");

    expect((await store.readAll())["main.beancount"]).toBe(JANUARY);
    expect((await store.history.status()).changes).toEqual([]);
  });
});

describe("履歴が残せなくても台帳は書ける", () => {
  it("履歴の側が壊れていても、保存は成功して知らせだけが届く", async () => {
    const failures: unknown[] = [];

    const store = await openFileStore(`boki-history-${counter++}`, {
      openHistory: (fs) => ({
        ...openRepository(fs),
        commit: () => Promise.reject(new Error("保存領域がいっぱいです")),
      }),
      onHistoryFailure: (error) => failures.push(error),
    });
    await store.write("main.beancount", JANUARY);

    expect(await store.readAll()).toEqual({ "main.beancount": JANUARY });
    expect(failures).not.toHaveLength(0);
  });
});

describe("引いてきた台帳の入口ファイル", () => {
  it("boki.json が無くても、main.beancount があればそれを入口にする", async () => {
    const store = await freshStore();
    // git の CLI で作った台帳を引いてきた状態
    await store.writeAll({
      "main.beancount": JANUARY,
      "sub.beancount": "2025-02-01 open Assets:Bank JPY\n",
    });

    expect(await adoptEntryPoint(store)).toBe("main.beancount");
    expect(await store.getEntryPoint()).toBe("main.beancount");
  });

  it("main.beancount も無ければ、名前順の先頭を入口にする", async () => {
    const store = await freshStore();
    await store.writeAll({ "zz.beancount": JANUARY, "aa.beancount": JANUARY });

    expect(await adoptEntryPoint(store)).toBe("aa.beancount");
  });

  it("台帳のテキストが一つも無ければ、入口は決まらない", async () => {
    const store = await freshStore();

    expect(await adoptEntryPoint(store)).toBeUndefined();
  });
});
