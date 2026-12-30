/**
 * GitHub への git の通信を中継する。
 *
 * GitHub の git の URL は CORS のヘッダを返さないので、ブラウザから直接は
 * 通信できない。boki と同じドメインで受けて、そのまま転送する。
 *
 * 通すのは clone・fetch・push に要る三つの URL だけ。中身 (pack) は読まず、
 * ログにも残さない。トークンは転送するだけで、ここには保存しない。
 */

/** 転送先への通信。テストからは偽の GitHub を渡す。 */
export type Upstream = (request: Request) => Promise<Response>;

const REPOSITORY_URL =
  /^\/git-proxy\/github\.com\/([A-Za-z0-9-]+)\/([\w.-]+)\.git\/(info\/refs|git-upload-pack|git-receive-pack)$/;

const SERVICES = ["git-upload-pack", "git-receive-pack"];

/** 転送するリクエストヘッダ。Cookie など、ほかのものは GitHub に渡さない。 */
const FORWARDED_HEADERS = [
  "accept",
  "authorization",
  "content-type",
  "git-protocol",
];

export async function proxyGit(
  request: Request,
  upstream: Upstream,
): Promise<Response> {
  // ほかのサイトのページから、この中継を使わせない
  if (request.headers.get("sec-fetch-site") !== "same-origin") {
    return refuse(403, "Only boki itself can use this proxy");
  }

  const target = targetOf(new URL(request.url));
  if (target === undefined) return refuse(404, "Not a Git URL on GitHub");
  if (request.method !== target.method) {
    return refuse(405, `Use ${target.method}`, { allow: target.method });
  }

  const headers = new Headers({ "user-agent": "git/boki" });
  for (const name of FORWARDED_HEADERS) {
    const value = request.headers.get(name);
    if (value !== null) headers.set(name, value);
  }

  // Node の Request は、流しながら送る本文に duplex を求める (DOM の型には無い)
  const init: RequestInit & { duplex: "half" } = {
    method: target.method,
    headers,
    body: request.body,
    // 転送先を決めるのはこの中継なので、GitHub の外へ続くリダイレクトは追わない
    redirect: "manual",
    duplex: "half",
  };

  let response: Response;
  try {
    response = await upstream(new Request(target.url, init));
  } catch {
    return refuse(502, "Could not reach GitHub");
  }

  if (response.status >= 300 && response.status < 400) {
    return refuse(502, "GitHub redirected the request; the repository may have moved");
  }

  // www-authenticate は返さない。返すと、ブラウザが自前のログイン画面を出す
  return new Response(response.body, {
    status: response.status,
    headers: {
      "content-type": response.headers.get("content-type") ?? "text/plain",
      ...PRIVATE_HEADERS,
    },
  });
}

/** 転送先の URL とメソッド。git の通信でなければ undefined。 */
function targetOf(url: URL): { url: string; method: string } | undefined {
  const match = REPOSITORY_URL.exec(url.pathname);
  if (match === null) return undefined;

  const [, owner, name, operation] = match;
  const base = `https://github.com/${owner}/${name}.git/${operation}`;
  if (operation !== "info/refs") return { url: base, method: "POST" };

  const service = url.searchParams.get("service");
  if (service === null || !SERVICES.includes(service)) return undefined;
  return { url: `${base}?service=${service}`, method: "GET" };
}

/** 帳簿の中身を、途中のキャッシュに残さない。`_headers` は Worker の応答には付かない。 */
const PRIVATE_HEADERS = {
  "cache-control": "no-store",
  "x-content-type-options": "nosniff",
};

function refuse(
  status: number,
  message: string,
  headers: Record<string, string> = {},
): Response {
  return new Response(`${message}\n`, {
    status,
    headers: { "content-type": "text/plain", ...PRIVATE_HEADERS, ...headers },
  });
}
