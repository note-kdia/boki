import type { HttpClient } from "isomorphic-git";
import { describe, expect, it } from "vitest";

import { openFileStore, type FileStore } from "./fileStore";
import { openRepository } from "./repository";

/**
 * 送り先。端末を失っても台帳が残るように、手元の履歴をサーバへ送る。
 *
 * 送り先とのやり取りそのもの (smart HTTP) は isomorphic-git の受け持ちで、
 * ここで確かめるのは boki が受け持つところ — 送り先を覚えていること、そして
 * 送れなかったときに保存した台帳が巻き添えにならないこと。
 */

const LEDGER = `2025-01-01 open Assets:Cash JPY

2025-01-05 * "スーパー" "食料品"
  Expenses:Food   1200 JPY
  Assets:Cash
`;

const DESTINATION = "https://ledger.example/boki.git";

let counter = 0;
const freshName = () => `boki-remote-${counter++}`;

/** 送り先との口を差し替えた台帳を開く。同じ名前で開き直せば再起動になる。 */
function openStore(name: string, http?: HttpClient): Promise<FileStore> {
  return openFileStore(name, {
    openHistory: (fs) =>
      openRepository(fs, "/", {
        openHttp: () =>
          http === undefined
            ? Promise.reject(new Error("この台帳は送らない"))
            : Promise.resolve(http),
      }),
  });
}

describe("送り先を覚える", () => {
  it("決めた送り先は、アプリを開き直しても残っている", async () => {
    const name = freshName();

    const store = await openStore(name);
    await store.history.setRemote(DESTINATION);
    store.close();

    const reopened = await openStore(name);
    expect(await reopened.history.getRemote()).toBe(DESTINATION);
  });

  it("決めるまでは送り先が無い", async () => {
    const store = await openStore(freshName());
    expect(await store.history.getRemote()).toBeUndefined();
  });

  it("決め直すと、新しいほうに送るようになる", async () => {
    const store = await openStore(freshName());

    await store.history.setRemote(DESTINATION);
    await store.history.setRemote("https://ledger.example/moved.git");

    expect(await store.history.getRemote()).toBe(
      "https://ledger.example/moved.git",
    );
  });
});

describe("送り先に届かないとき", () => {
  it("送れなかったことは値で返り、書いた台帳はそのまま残る", async () => {
    // ネットワークが切れているとき、fetch は TypeError を投げる
    const offline: HttpClient = {
      request: () => Promise.reject(new TypeError("Failed to fetch")),
    };
    const store = await openStore(freshName(), offline);
    await store.write("main.beancount", LEDGER);
    await store.history.setRemote(DESTINATION);

    const outcome = await store.history.push();

    expect(outcome.status).toBe("unreachable");
    expect(await store.readAll()).toEqual({ "main.beancount": LEDGER });
    // 送れなくても、手元の履歴は積まれたまま
    expect(await store.history.log()).toHaveLength(1);
  });

  it("git ではないものが応えたときも、届かなかったこととして返る", async () => {
    // URL を打ち間違えて、ただの Web ページに当たった場合
    const store = await openStore(
      freshName(),
      serving("<html>boki</html>", "text/html"),
    );
    await store.write("main.beancount", LEDGER);
    await store.history.setRemote("https://ledger.example/");

    const outcome = await store.history.push();

    expect(outcome).toEqual({
      status: "unreachable",
      reason: expect.stringContaining("git") as string,
    });
  });
});

describe("認証の要る送り先", () => {
  const TOKEN = { username: "x-access-token", password: "secret" };

  /** 認証情報が無ければ 401、あれば `status` を返す送り先。 */
  function guarded(status: number) {
    const seen: (string | undefined)[] = [];
    const http: HttpClient = {
      request: ({ url, headers }) => {
        const given = headers?.Authorization;
        seen.push(given);
        return Promise.resolve({
          url,
          method: "GET",
          headers: {},
          body: [new Uint8Array()][Symbol.iterator]() as never,
          statusCode: given === undefined ? 401 : status,
          statusMessage: "",
        });
      },
    };
    return { http, seen };
  }

  const openGuarded = async (
    http: HttpClient,
    credentials?: () => Promise<typeof TOKEN | undefined>,
  ) => {
    const store = await openFileStore(freshName(), {
      openHistory: (fs) =>
        openRepository(fs, "/", {
          openHttp: () => Promise.resolve(http),
          credentials,
        }),
    });
    await store.write("main.beancount", LEDGER);
    await store.history.setRemote(DESTINATION);
    return store;
  };

  it("ログインしていなければ、断られたことが値で返り、台帳は残る", async () => {
    const { http, seen } = guarded(200);
    const store = await openGuarded(http);

    expect(await store.history.push()).toEqual({ status: "unauthorized" });
    expect(await store.history.pull()).toEqual({ status: "unauthorized" });
    expect(seen.every((given) => given === undefined)).toBe(true);
    expect(await store.readAll()).toEqual({ "main.beancount": LEDGER });
  });

  it.each([
    [401, "期限の切れたトークン"],
    [403, "書き込めないリポジトリ"],
    [404, "アクセスを許可していないリポジトリ"],
  ])("渡しても %i なら (%s)、断られたことになる", async (status) => {
    const { http, seen } = guarded(status);
    const store = await openGuarded(http, () => Promise.resolve(TOKEN));

    expect(await store.history.push()).toEqual({ status: "unauthorized" });
    expect(seen.at(-1)).toBe(`Basic ${btoa("x-access-token:secret")}`);
  });
});

describe("リモートが先に進んでいるとき", () => {
  it("こちらの知らないコミットを持っていたら、push は弾かれたことになる", async () => {
    // 別の端末が既に push したあと。そのコミットは手元の履歴には無い
    const store = await openStore(
      freshName(),
      advertising("54cd2a2f699a64f050088361f359cb931736ed2c"),
    );
    await store.write("main.beancount", LEDGER);
    await store.history.setRemote(DESTINATION);

    // oid をそのまま見せるのではなく、分岐として扱う
    expect(await store.history.push()).toEqual({ status: "rejected" });
  });
});

/** 手元の知らないコミットを main に持っているリモートを演じる口。 */
function advertising(oid: string): HttpClient {
  const capabilities = "report-status side-band-64k object-format=sha1";
  const advertisement = [
    packet("# service=git-receive-pack\n"),
    FLUSH,
    packet(`${oid} refs/heads/main\0${capabilities}\n`),
    FLUSH,
  ].join("");

  return serving(
    advertisement,
    "application/x-git-receive-pack-advertisement",
  );
}

/** pkt-line 一つ。長さを四桁の十六進で頭に付ける git の決まり。 */
function packet(payload: string): string {
  const length = new TextEncoder().encode(payload).length + 4;
  return `${length.toString(16).padStart(4, "0")}${payload}`;
}

/** pkt-line の切れ目。 */
const FLUSH = "0000";

/** 決まった中身をそのまま返す口。 */
function serving(body: string, contentType: string): HttpClient {
  return {
    request: ({ url, method = "GET" }) =>
      Promise.resolve({
        url,
        method,
        statusCode: 200,
        statusMessage: "OK",
        headers: { "content-type": contentType },
        body: (async function* () {
          yield new TextEncoder().encode(body);
        })(),
      }),
  };
}
