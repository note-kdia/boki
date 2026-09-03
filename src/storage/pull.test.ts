import type { HttpClient } from "isomorphic-git";
import * as git from "isomorphic-git";
import { describe, expect, it } from "vitest";

import type { FileMap } from "../ledger/rustledger";
import { openLedgerFs, type LedgerFs } from "./fs";
import { openFileStore, type FileStore } from "./fileStore";
import { openRepository } from "./repository";

/**
 * リモートの履歴を取り込む。二台目の端末で書いたものを、こちらに合わせる。
 *
 * 相手の履歴は、同じ fs のうえに plumbing で組んでおき、偽の upload-pack が
 * その oid を広告する。fetch はその object を既に持っている状態で走るので、
 * 運ぶところ以外 — 早送りか 3-way か競合かの判断と、その後始末 — は本物が動く。
 */

const HEADER = `2025-01-01 open Assets:Cash JPY
2025-01-01 open Expenses:Food JPY
`;

const OURS = `${HEADER}
2025-01-05 * "スーパー" "食料品"
  Expenses:Food   1200 JPY
  Assets:Cash
`;

const REMOTE_URL = "https://ledger.example/boki.git";

let counter = 0;

/** リモートの main。テストの途中で進める。 */
type Remote = { tip: string | undefined };

async function openStore(
  remote: Remote,
): Promise<{ store: FileStore; fs: LedgerFs }> {
  const name = `boki-pull-${counter++}`;
  const fs = openLedgerFs(name);
  const store = await openFileStore(name, {
    openHistory: (opened) =>
      openRepository(opened, "/", {
        openHttp: () => Promise.resolve(advertising(remote)),
      }),
  });
  await store.write("main.beancount", OURS);
  await store.history.setRemote(REMOTE_URL);
  return { store, fs };
}

/**
 * 相手が書いたことにするコミットを、働く木に触らずに積む。
 * 二台目の端末が push した状態を作るためのもの。
 */
async function theirCommit(
  fs: LedgerFs,
  files: FileMap,
  parents: string[],
  message: string,
): Promise<string> {
  const tree = [];
  for (const [path, content] of Object.entries(files)) {
    const oid = await git.writeBlob({
      fs,
      dir: "/",
      blob: new TextEncoder().encode(content),
    });
    tree.push({ mode: "100644", path, oid, type: "blob" as const });
  }

  const author = {
    name: "someone",
    email: "someone@example",
    timestamp: Math.floor(Date.now() / 1000),
    timezoneOffset: 0,
  };
  return await git.writeCommit({
    fs,
    dir: "/",
    commit: {
      tree: await git.writeTree({ fs, dir: "/", tree }),
      parent: parents,
      message,
      author,
      committer: author,
    },
  });
}

/** いまの台帳を、コミットに書ける形で読む。 */
async function contents(store: FileStore): Promise<FileMap> {
  const [head] = await store.history.log();
  return await store.history.readLedger(head.oid);
}

const headOf = async (store: FileStore) => (await store.history.log())[0].oid;

/** 同じ行を二人が別々に直した状態を作る。 */
async function bothEdited() {
  const remote: Remote = { tip: undefined };
  const { store, fs } = await openStore(remote);
  const base = await headOf(store);

  remote.tip = await theirCommit(
    fs,
    { ...(await contents(store)), "main.beancount": OURS.replace("1200", "1500") },
    [base],
    "fix the amount",
  );
  await store.write("main.beancount", OURS.replace("1200", "1800"));

  return { store, remote, fs };
}

describe("リモートの変更を取り込む", () => {
  it("手元で何も書いていなければ、相手の履歴をそのまま繋ぐ", async () => {
    const remote: Remote = { tip: undefined };
    const { store, fs } = await openStore(remote);
    const theirs = { ...(await contents(store)), "main.beancount": `${OURS}\n2025-01-06 * "本屋" "文庫"\n  Expenses:Food   700 JPY\n  Assets:Cash\n` };
    remote.tip = await theirCommit(fs, theirs, [await headOf(store)], "add a book");

    const outcome = await store.history.pull();

    expect(outcome.status).toBe("fast-forwarded");
    // 相手の書いたものが、そのまま台帳になっている
    expect((await store.readAll())["main.beancount"]).toContain("本屋");
  });

  it("相手が何も持っていなければ、取り込むものは無い", async () => {
    const remote: Remote = { tip: undefined };
    const { store } = await openStore(remote);

    expect(await store.history.pull()).toEqual({ status: "up-to-date" });
  });

  it("既に持っている履歴なら、取り込むものは無い", async () => {
    const remote: Remote = { tip: undefined };
    const { store } = await openStore(remote);
    remote.tip = await headOf(store);

    expect(await store.history.pull()).toEqual({ status: "up-to-date" });
  });

  it("別々のファイルを直していたら、両方を残して merge する", async () => {
    const remote: Remote = { tip: undefined };
    const { store, fs } = await openStore(remote);
    const base = await headOf(store);

    // 相手は別のファイルを足した
    remote.tip = await theirCommit(
      fs,
      { ...(await contents(store)), "sub.beancount": "2025-02-01 open Assets:Bank JPY\n" },
      [base],
      "add sub.beancount",
    );
    // こちらは元のファイルに書き足した
    await store.write("main.beancount", `${OURS}\n2025-01-07 * "喫茶" "珈琲"\n  Expenses:Food   500 JPY\n  Assets:Cash\n`);

    const outcome = await store.history.pull();

    expect(outcome.status).toBe("merged");
    const files = await store.readAll();
    expect(files["sub.beancount"]).toContain("Assets:Bank");
    expect(files["main.beancount"]).toContain("珈琲");
  });

  it("互いに取り込みあって分かれた履歴は、合わせられないと知らせる", async () => {
    const remote: Remote = { tip: undefined };
    const { store, fs } = await openStore(remote);
    const base = await headOf(store);

    // 二台が別々に書き、こちらは相手のものを取り込んだ
    remote.tip = await theirCommit(
      fs,
      { ...(await contents(store)), "sub.beancount": "2025-02-01 open Assets:Bank JPY\n" },
      [base],
      "theirs",
    );
    await store.write("main.beancount", `${OURS}; ours\n`);
    const ours = await headOf(store);
    const theirs = remote.tip;
    expect((await store.history.pull()).status).toBe("merged");

    // 相手も同じころに、こちらのものを取り込んでいた。これで共通の祖先が
    // 二つになる (criss-cross)
    remote.tip = await theirCommit(
      fs,
      await contents(store),
      [theirs, ours],
      "theirs merge",
    );

    expect(await store.history.pull()).toEqual({ status: "unsupported" });
  });

  it("系統の違う履歴は取り込まない", async () => {
    const remote: Remote = { tip: undefined };
    const { store, fs } = await openStore(remote);
    // 別々に始めた台帳。共通の祖先が無い
    remote.tip = await theirCommit(fs, { "main.beancount": HEADER }, [], "start");

    expect(await store.history.pull()).toEqual({ status: "unrelated" });
  });

  it("リモートに届かなければ、値で返って台帳はそのまま", async () => {
    const name = `boki-pull-${counter++}`;
    const store = await openFileStore(name, {
      openHistory: (opened) =>
        openRepository(opened, "/", {
          openHttp: () =>
            Promise.resolve({
              request: () => Promise.reject(new TypeError("Failed to fetch")),
            }),
        }),
    });
    await store.write("main.beancount", OURS);
    await store.history.setRemote(REMOTE_URL);

    expect((await store.history.pull()).status).toBe("unreachable");
    expect(await store.readAll()).toEqual({ "main.beancount": OURS });
  });
});

describe("同じところを直していたら", () => {
  it("競合マーカーの入ったテキストが、そのまま台帳に残る", async () => {
    const { store } = await bothEdited();

    const outcome = await store.history.pull();

    expect(outcome).toEqual({
      status: "conflicted",
      paths: ["main.beancount"],
    });
    // 直すのはエディタ。boki は壊れた台帳でも画面を描ける
    const text = (await store.readAll())["main.beancount"];
    expect(text).toContain("<<<<<<<");
    expect(text).toContain("1800");
    expect(text).toContain("1500");
  });

  it("直して保存すると、相手の履歴も親に持つコミットになる", async () => {
    const { store, remote, fs } = await bothEdited();
    await store.history.pull();

    // 人が競合を直して、いつもどおり保存する
    await store.write("main.beancount", OURS.replace("1200", "1500"));

    const { commit } = await git.readCommit({
      fs,
      dir: "/",
      oid: await headOf(store),
    });
    expect(commit.parent).toHaveLength(2);
    expect(commit.parent).toContain(remote.tip);
  });
});

describe("取り込みの途中は先へ進めない", () => {
  it("競合したまま Pull しても断られ、テキストは書き換わらない", async () => {
    const { store } = await bothEdited();
    await store.history.pull();
    const conflicted = (await store.readAll())["main.beancount"];

    // git も同じところで断る (fetch もしない)
    expect(await store.history.pull()).toEqual({ status: "unfinished-merge" });
    expect((await store.readAll())["main.beancount"]).toBe(conflicted);
  });

  it("いまの様子として、途中であることと競合したファイルが分かる", async () => {
    const { store, remote } = await bothEdited();
    await store.history.pull();

    const status = await store.history.status();

    expect(status.merging).toBe(remote.tip);
    expect(status.conflicts).toEqual(["main.beancount"]);
  });

  it("取り込みをやめると、合わせる前の台帳に戻り、また取り込める", async () => {
    const { store } = await bothEdited();
    await store.history.pull();

    await store.history.mergeAbort();

    expect((await store.readAll())["main.beancount"]).toBe(
      OURS.replace("1200", "1800"),
    );
    expect((await store.history.status()).merging).toBeUndefined();
    expect((await store.history.pull()).status).toBe("conflicted");
  });
});

describe("取ってくるだけ", () => {
  it("Fetch は台帳を動かさず、進み遅れだけが分かるようになる", async () => {
    const remote: Remote = { tip: undefined };
    const { store, fs } = await openStore(remote);
    const base = await headOf(store);
    remote.tip = await theirCommit(
      fs,
      { ...(await contents(store)), "sub.beancount": "2025-02-01 open Assets:Bank JPY\n" },
      [base],
      "add sub.beancount",
    );
    await store.write("main.beancount", `${OURS}; ours\n`);

    const fetched = await store.history.fetch();

    expect(fetched).toEqual({ status: "fetched", remote: remote.tip });
    // 働く木は触られていない
    expect(Object.keys(await store.readAll())).toEqual(["main.beancount"]);
    // 一つ進んでいて、一つ遅れている
    expect((await store.history.status()).tracking).toEqual({
      ahead: 1,
      behind: 1,
    });
  });
});

/** 相手の main を広告するだけの upload-pack。object は既に手元にある。 */
function advertising(remote: Remote): HttpClient {
  const capabilities = "ofs-delta symref=HEAD:refs/heads/main";

  return {
    request: ({ url, method = "GET" }) => {
      const asked = url.endsWith("/git-upload-pack") && method === "POST";
      const tip = remote.tip;
      const advertisement =
        tip === undefined
          ? [packet("# service=git-upload-pack\n"), FLUSH, FLUSH].join("")
          : [
              packet("# service=git-upload-pack\n"),
              FLUSH,
              packet(`${tip} HEAD\0${capabilities}\n`),
              packet(`${tip} refs/heads/main\n`),
              FLUSH,
            ].join("");

      return Promise.resolve({
        url,
        method,
        statusCode: 200,
        statusMessage: "OK",
        headers: {
          "content-type": asked
            ? "application/x-git-upload-pack-result"
            : "application/x-git-upload-pack-advertisement",
        },
        body: (async function* () {
          // 運ぶ object は無いので、返すのは「これ以上は要らない」だけ
          yield new TextEncoder().encode(asked ? "0008NAK\n" : advertisement);
        })(),
      });
    },
  };
}

/** pkt-line 一つ。長さを四桁の十六進で頭に付ける git の決まり。 */
function packet(payload: string): string {
  const length = new TextEncoder().encode(payload).length + 4;
  return `${length.toString(16).padStart(4, "0")}${payload}`;
}

/** pkt-line の切れ目。 */
const FLUSH = "0000";
