// @vitest-environment node
import { describe, expect, it } from "vitest";

import { issueToken } from "./githubLogin";

/**
 * 「GitHub でログイン」の、Worker が受け持つところ。
 *
 * GitHub の画面で許可した人が boki に戻ると、boki は受け取ったコードをここで
 * トークンに換える。トークンが切れたら、更新用のトークンで新しくする。
 */

const APP = { clientId: "boki-app", clientSecret: "app-secret" };

function fakeGitHub(answer: unknown) {
  const received: Request[] = [];
  return {
    received,
    upstream: (request: Request) => {
      received.push(request);
      return Promise.resolve(Response.json(answer));
    },
  };
}

function fromBoki(body: unknown, headers: Record<string, string> = {}): Request {
  return new Request("https://boki.example/github/token", {
    method: "POST",
    body: JSON.stringify(body),
    headers: { "sec-fetch-site": "same-origin", ...headers },
  });
}

const LOGIN = {
  code: "one-time-code",
  codeVerifier: "verifier",
  redirectUri: "https://boki.example/github/callback",
};

const TOKENS = {
  access_token: "ghu_access",
  expires_in: 28800,
  refresh_token: "ghr_refresh",
  token_type: "bearer",
};

const sentTo = async (request: Request) =>
  Object.fromEntries(new URLSearchParams(await request.text()));

describe("ログインする", () => {
  it("GitHub から戻ったコードが、トークンに換わる", async () => {
    const github = fakeGitHub(TOKENS);

    const response = await issueToken(fromBoki(LOGIN), APP, github.upstream);

    expect(await response.json()).toEqual({
      accessToken: "ghu_access",
      expiresIn: 28800,
      refreshToken: "ghr_refresh",
    });
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(github.received[0].url).toBe(
      "https://github.com/login/oauth/access_token",
    );
    expect(await sentTo(github.received[0])).toEqual({
      client_id: "boki-app",
      client_secret: "app-secret",
      code: "one-time-code",
      code_verifier: "verifier",
      redirect_uri: "https://boki.example/github/callback",
    });
  });

  it("トークンが切れたら、更新用のトークンで新しくできる", async () => {
    const github = fakeGitHub(TOKENS);

    const response = await issueToken(
      fromBoki({ refreshToken: "ghr_old" }),
      APP,
      github.upstream,
    );

    expect(response.status).toBe(200);
    expect(await sentTo(github.received[0])).toMatchObject({
      grant_type: "refresh_token",
      refresh_token: "ghr_old",
    });
  });
});

describe("ログインできないとき", () => {
  it.each(["bad_verification_code", "bad_refresh_token"])(
    "期限が切れていたら (%s)、ログインし直せばよいと分かる 401 が返る",
    async (error) => {
      const response = await issueToken(
        fromBoki(LOGIN),
        APP,
        fakeGitHub({ error }).upstream,
      );

      expect(response.status).toBe(401);
    },
  );

  it("App の設定の誤りは 502 になり、secret は応答に出ない", async () => {
    const response = await issueToken(
      fromBoki(LOGIN),
      APP,
      fakeGitHub({ error: "incorrect_client_credentials" }).upstream,
    );

    expect(response.status).toBe(502);
    expect(await response.text()).not.toContain("app-secret");
  });

  it("GitHub に届かなければ 502 が返る", async () => {
    const response = await issueToken(fromBoki(LOGIN), APP, () =>
      Promise.reject(new TypeError("network")),
    );

    expect(response.status).toBe(502);
  });
});

describe("ログインのほかには使えない", () => {
  it("ほかのサイトのページからは、トークンに換えられない", async () => {
    const github = fakeGitHub(TOKENS);

    const response = await issueToken(
      fromBoki(LOGIN, { "sec-fetch-site": "cross-site" }),
      APP,
      github.upstream,
    );

    expect(response.status).toBe(403);
    expect(github.received).toHaveLength(0);
  });

  it("コードだけで、ログインを始めた証拠 (code verifier) が無ければ断る", async () => {
    const github = fakeGitHub(TOKENS);

    const response = await issueToken(
      fromBoki({ code: "stolen", redirectUri: LOGIN.redirectUri }),
      APP,
      github.upstream,
    );

    expect(response.status).toBe(400);
    expect(github.received).toHaveLength(0);
  });
});
