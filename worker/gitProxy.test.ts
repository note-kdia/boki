// @vitest-environment node
import { describe, expect, it } from "vitest";

import { proxyGit } from "./gitProxy";

/**
 * GitHub への中継。boki の画面から、GitHub の private リポジトリに置いた帳簿を
 * clone・fetch・push できるようにする。
 *
 * 帳簿とトークンが通る場所なので、決めた相手と決めた通信だけを通すことを
 * 確かめる。
 */

const LEDGER = "https://boki.example/git-proxy/github.com/someone/ledger.git";
const TOKEN = `Basic ${btoa("x-access-token:secret")}`;

/** 届いたリクエストを覚えておく、偽の GitHub。 */
function fakeGitHub(respond: () => Response = () => new Response("ok")) {
  const received: Request[] = [];
  return {
    received,
    upstream: (request: Request) => {
      received.push(request);
      return Promise.resolve(respond());
    },
  };
}

/** boki の画面から送る。ブラウザは sec-fetch-site を自分で付ける。 */
function fromBoki(
  url: string,
  { headers, ...init }: { method?: string; body?: string; headers?: Record<string, string> } = {},
): Request {
  return new Request(url, {
    ...init,
    headers: { "sec-fetch-site": "same-origin", ...headers },
  });
}

describe("帳簿を同期する", () => {
  it("リモートの様子を尋ねると、GitHub の同じリポジトリの答えが返る", async () => {
    const github = fakeGitHub(
      () =>
        new Response("001e# service=git-upload-pack\n", {
          headers: {
            "content-type": "application/x-git-upload-pack-advertisement",
          },
        }),
    );

    const response = await proxyGit(
      fromBoki(`${LEDGER}/info/refs?service=git-upload-pack`, {
        headers: { authorization: TOKEN },
      }),
      github.upstream,
    );

    expect(github.received[0].url).toBe(
      "https://github.com/someone/ledger.git/info/refs?service=git-upload-pack",
    );
    expect(github.received[0].headers.get("authorization")).toBe(TOKEN);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe(
      "application/x-git-upload-pack-advertisement",
    );
    expect(await response.text()).toBe("001e# service=git-upload-pack\n");
  });

  it.each(["git-upload-pack", "git-receive-pack"])(
    "%s の中身は、手を加えずに GitHub へ届く",
    async (service) => {
      const github = fakeGitHub();

      await proxyGit(
        fromBoki(`${LEDGER}/${service}`, {
          method: "POST",
          body: "0032want 0123\n",
          headers: { "content-type": `application/x-${service}-request` },
        }),
        github.upstream,
      );

      const [sent] = github.received;
      expect(sent.method).toBe("POST");
      expect(sent.url).toBe(`https://github.com/someone/ledger.git/${service}`);
      expect(sent.headers.get("content-type")).toBe(
        `application/x-${service}-request`,
      );
      expect(await sent.text()).toBe("0032want 0123\n");
    },
  );

  it("帳簿の中身は、途中のキャッシュに残らない", async () => {
    const response = await proxyGit(
      fromBoki(`${LEDGER}/info/refs?service=git-upload-pack`),
      fakeGitHub().upstream,
    );

    expect(response.headers.get("cache-control")).toBe("no-store");
  });
});

describe("同期できないとき", () => {
  it("トークンが無効なら 401 が返り、ブラウザのログイン画面は出ない", async () => {
    const github = fakeGitHub(
      () =>
        new Response("Bad credentials", {
          status: 401,
          headers: { "www-authenticate": 'Basic realm="GitHub"' },
        }),
    );

    const response = await proxyGit(
      fromBoki(`${LEDGER}/info/refs?service=git-upload-pack`),
      github.upstream,
    );

    expect(response.status).toBe(401);
    // このヘッダがあると、ブラウザが自前のログイン画面を出す
    expect(response.headers.has("www-authenticate")).toBe(false);
  });

  it("GitHub に届かなければ 502 が返る", async () => {
    const response = await proxyGit(
      fromBoki(`${LEDGER}/info/refs?service=git-upload-pack`),
      () => Promise.reject(new TypeError("network")),
    );

    expect(response.status).toBe(502);
  });

  it("リポジトリが移っていても、移った先へトークンを送らない", async () => {
    const github = fakeGitHub(
      () =>
        new Response(null, {
          status: 301,
          headers: { location: "https://elsewhere.example/ledger.git" },
        }),
    );

    const response = await proxyGit(
      fromBoki(`${LEDGER}/info/refs?service=git-upload-pack`, {
        headers: { authorization: TOKEN },
      }),
      github.upstream,
    );

    expect(github.received).toHaveLength(1);
    expect(github.received[0].redirect).toBe("manual");
    expect(response.status).toBe(502);
    expect(response.headers.has("location")).toBe(false);
  });
});

describe("帳簿の同期のほかには使えない", () => {
  it.each([
    ["GitHub 以外の相手", "/git-proxy/evil.example/someone/ledger.git/info/refs?service=git-upload-pack"],
    ["GitHub のふりをした相手", "/git-proxy/github.com.evil.example/someone/ledger.git/info/refs?service=git-upload-pack"],
    ["GitHub の普通のページ", "/git-proxy/github.com/someone/ledger"],
    ["リポジトリの設定", "/git-proxy/github.com/someone/ledger.git/settings"],
    ["上の階層へ抜ける URL", "/git-proxy/github.com/someone/ledger.git/%2e%2e/info/refs?service=git-upload-pack"],
    ["git に無いサービス", "/git-proxy/github.com/someone/ledger.git/info/refs?service=other"],
    ["サービスを言わない問い合わせ", "/git-proxy/github.com/someone/ledger.git/info/refs"],
  ])("%s には転送しない", async (_, path) => {
    const github = fakeGitHub();

    const response = await proxyGit(
      fromBoki(`https://boki.example${path}`),
      github.upstream,
    );

    expect(response.status).toBe(404);
    expect(github.received).toHaveLength(0);
  });

  it.each(["cross-site", "same-site", "none"])(
    "ほかの場所から開いた通信 (%s) は転送しない",
    async (site) => {
      const github = fakeGitHub();

      const response = await proxyGit(
        fromBoki(`${LEDGER}/info/refs?service=git-upload-pack`, {
          headers: { "sec-fetch-site": site },
        }),
        github.upstream,
      );

      expect(response.status).toBe(403);
      expect(github.received).toHaveLength(0);
    },
  );

  it("決まったメソッドのほかは受けない", async () => {
    const github = fakeGitHub();

    const response = await proxyGit(
      fromBoki(`${LEDGER}/git-receive-pack`),
      github.upstream,
    );

    expect(response.status).toBe(405);
    expect(github.received).toHaveLength(0);
  });

  it("Cookie は GitHub に渡さない", async () => {
    const github = fakeGitHub();

    await proxyGit(
      fromBoki(`${LEDGER}/info/refs?service=git-upload-pack`, {
        headers: { cookie: "session=1" },
      }),
      github.upstream,
    );

    expect(github.received[0].headers.has("cookie")).toBe(false);
  });
});
