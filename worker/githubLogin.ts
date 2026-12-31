import { fromBokiItself, PRIVATE_HEADERS, refuse, type Upstream } from "./http";

/**
 * 「GitHub でログイン」のうち、ブラウザだけではできないところ。
 *
 * ログイン後のコードをトークンに換えるのにも、切れたトークンを更新するのにも、
 * GitHub App の client secret が要る。secret はここから出さない。
 * トークンは boki に返すだけで、保存もログへの出力もしない。
 */

export const TOKEN_PATH = "/github/token";

const GITHUB_TOKEN_URL = "https://github.com/login/oauth/access_token";

export type GitHubApp = { clientId: string; clientSecret: string };

export async function issueToken(
  request: Request,
  app: GitHubApp,
  upstream: Upstream,
): Promise<Response> {
  if (!fromBokiItself(request)) {
    return refuse(403, "Only boki itself can log in here");
  }
  if (request.method !== "POST") {
    return refuse(405, "Use POST", { allow: "POST" });
  }

  const grant = grantOf(await request.json().catch(() => undefined));
  if (grant === undefined) return refuse(400, "Not a login request");

  let answer: unknown;
  try {
    const response = await upstream(
      new Request(GITHUB_TOKEN_URL, {
        method: "POST",
        headers: { accept: "application/json", "user-agent": "boki" },
        body: new URLSearchParams({
          client_id: app.clientId,
          client_secret: app.clientSecret,
          ...grant,
        }),
      }),
    );
    answer = await response.json();
  } catch {
    return refuse(502, "Could not reach GitHub");
  }

  // GitHub は、断るときも 200 で { error } を返す
  const error = textOf(answer, "error");
  if (error !== undefined) {
    // コードや更新用のトークンが無効なら 401 (ログインし直せば済む)。
    // それ以外は App の設定の誤りなど、利用者には直せないもの
    return refuse(EXPIRED.includes(error) ? 401 : 502, error);
  }

  const accessToken = textOf(answer, "access_token");
  if (accessToken === undefined) {
    return refuse(502, "GitHub returned no token");
  }

  return Response.json(
    {
      accessToken,
      expiresIn: numberOf(answer, "expires_in"),
      refreshToken: textOf(answer, "refresh_token"),
    },
    { headers: PRIVATE_HEADERS },
  );
}

const EXPIRED = ["bad_verification_code", "bad_refresh_token"];

/** boki からの頼みを、GitHub に送る値にする。どちらでもなければ undefined。 */
function grantOf(body: unknown): Record<string, string> | undefined {
  const refreshToken = textOf(body, "refreshToken");
  if (refreshToken !== undefined) {
    return { grant_type: "refresh_token", refresh_token: refreshToken };
  }

  const code = textOf(body, "code");
  const codeVerifier = textOf(body, "codeVerifier");
  const redirectUri = textOf(body, "redirectUri");
  if (
    code === undefined ||
    codeVerifier === undefined ||
    redirectUri === undefined
  ) {
    return undefined;
  }
  return { code, code_verifier: codeVerifier, redirect_uri: redirectUri };
}

function fieldOf(value: unknown, name: string): unknown {
  return typeof value === "object" && value !== null
    ? (value as Record<string, unknown>)[name]
    : undefined;
}

function textOf(value: unknown, name: string): string | undefined {
  const field = fieldOf(value, name);
  return typeof field === "string" && field !== "" ? field : undefined;
}

function numberOf(value: unknown, name: string): number | undefined {
  const field = fieldOf(value, name);
  return typeof field === "number" ? field : undefined;
}
