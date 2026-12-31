import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  beginLogin,
  finishLogin,
  githubCredentials,
  isLoggedIn,
  logout,
} from "./githubLogin";
import { githubRemote } from "./remoteUrl";

/**
 * GitHub へのログイン。
 *
 * GitHub の画面で許可して戻ってくると、この端末から自分のリポジトリに同期
 * できるようになる。トークンの更新は使う人に意識させず、トークンは GitHub
 * 以外には渡さない。
 */

const LEDGER = githubRemote("someone/ledger") as string;
const HOUR = 3600_000;

/** Worker の代わり。頼まれるたびに、新しい番号のトークンを返す。 */
function fakeWorker(status = 200) {
  const asked: Record<string, string>[] = [];
  vi.stubGlobal("fetch", (url: string, init: RequestInit) => {
    expect(url).toBe("/github/token");
    asked.push(JSON.parse(init.body as string) as Record<string, string>);
    const n = asked.length;
    return Promise.resolve(
      status === 200
        ? Response.json({
            accessToken: `access-${n}`,
            expiresIn: 28800,
            refreshToken: `refresh-${n}`,
          })
        : new Response("bad_refresh_token", { status }),
    );
  });
  return asked;
}

/** GitHub の画面で許可して、戻ってくるところまで。 */
async function logIn(returnTo = "/git"): Promise<string> {
  let opened = "";
  await beginLogin(returnTo, (url) => {
    opened = url;
  });
  const state = new URL(opened).searchParams.get("state") ?? "";
  return await finishLogin(`?${new URLSearchParams({ code: "code", state })}`);
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  sessionStorage.clear();
});

describe("ログインする", () => {
  it("許可して戻ると、始めた画面に戻り、GitHub に同期できる", async () => {
    const asked = fakeWorker();
    expect(isLoggedIn()).toBe(false);

    expect(await logIn("/editor?file=main.beancount")).toBe(
      "/editor?file=main.beancount",
    );

    expect(isLoggedIn()).toBe(true);
    expect(asked[0].code).toBe("code");
    expect(await githubCredentials(LEDGER)).toEqual({
      username: "x-access-token",
      password: "access-1",
    });
  });

  it("GitHub で許可しなかったら、ログインしないまま理由が分かる", async () => {
    fakeWorker();
    let opened = "";
    await beginLogin("/git", (url) => {
      opened = url;
    });
    const state = new URL(opened).searchParams.get("state") ?? "";

    await expect(
      finishLogin(
        `?${new URLSearchParams({ error: "access_denied", error_description: "The user has denied access", state })}`,
      ),
    ).rejects.toThrow("The user has denied access");
    expect(isLoggedIn()).toBe(false);
  });

  it("自分で始めていないログインは受け取らない", async () => {
    // 他人のコードの付いたリンクを踏まされても、その人としてログインしない
    const asked = fakeWorker();

    await expect(finishLogin("?code=stolen&state=other")).rejects.toThrow();

    expect(asked).toHaveLength(0);
    expect(isLoggedIn()).toBe(false);
  });
});

describe("トークンを渡す相手", () => {
  it.each([
    ["自分のサーバ", "https://git.example/ledger.git"],
    ["GitHub のふりをした URL", "https://evil.example/git-proxy/github.com/someone/ledger.git"],
  ])("%s には渡さない", async (_, url) => {
    fakeWorker();
    await logIn();

    expect(await githubCredentials(url)).toBeUndefined();
  });

  it("ログアウトしたら、GitHub にも渡さない", async () => {
    fakeWorker();
    await logIn();

    logout();

    expect(await githubCredentials(LEDGER)).toBeUndefined();
  });
});

describe("トークンが切れる", () => {
  it("8 時間たっても、ログインし直さずに同期できる", async () => {
    const asked = fakeWorker();
    await logIn();

    vi.setSystemTime(Date.now() + 8 * HOUR);

    expect((await githubCredentials(LEDGER))?.password).toBe("access-2");
    expect(asked[1]).toEqual({ refreshToken: "refresh-1" });
  });

  it("同期が重なっても、更新は一度だけ", async () => {
    // 更新用のトークンは一度しか使えないので、二度目は断られてしまう
    const asked = fakeWorker();
    await logIn();
    vi.setSystemTime(Date.now() + 8 * HOUR);

    const both = await Promise.all([
      githubCredentials(LEDGER),
      githubCredentials(LEDGER),
    ]);

    expect(both.map((each) => each?.password)).toEqual(["access-2", "access-2"]);
    expect(asked).toHaveLength(2);
  });

  it("更新もできなくなっていたら、ログインし直すところに戻る", async () => {
    fakeWorker();
    await logIn();
    vi.setSystemTime(Date.now() + 200 * 24 * HOUR);
    fakeWorker(401);

    expect(await githubCredentials(LEDGER)).toBeUndefined();
    expect(isLoggedIn()).toBe(false);
  });

  it("オフラインで更新できなかっただけなら、ログインしたまま", async () => {
    fakeWorker();
    await logIn();
    vi.setSystemTime(Date.now() + 8 * HOUR);
    vi.stubGlobal("fetch", () =>
      Promise.reject(new TypeError("Failed to fetch")),
    );

    await expect(githubCredentials(LEDGER)).rejects.toThrow(TypeError);
    expect(isLoggedIn()).toBe(true);
  });
});
