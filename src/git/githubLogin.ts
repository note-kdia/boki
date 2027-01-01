import { readLocal, removeLocal, writeLocal } from "../ui/localMemory";
import { GITHUB_CLIENT_ID } from "./githubApp";
import { githubRepository } from "./remoteUrl";

/**
 * GitHub へのログイン。
 *
 * トークンはこの端末の localStorage にだけ置き、台帳にも `.git/config` にも
 * 書かない。渡す相手は boki の中継だけで、ほかのリモートには送らない
 * (`githubCredentials`)。
 *
 * トークンは 8 時間で切れるので、使うときに更新する。client secret が要る
 * ところは Worker (`worker/githubLogin.ts`) が受け持つ。
 */

const SESSION_KEY = "boki:github";
const PENDING_KEY = "boki:github-login";
const TOKEN_URL = "/github/token";
export const CALLBACK_PATH = "/github/callback";

/** 切れる直前のトークンで通信を始めないための余裕。 */
const MARGIN_MS = 60_000;

type Session = {
  accessToken: string;
  /** 切れる時刻 (epoch ミリ秒)。切れないトークンなら無い。 */
  expiresAt?: number;
  refreshToken?: string;
};

/** ログインを始めたときに控え、戻ってきたときに突き合わせるもの。 */
type Pending = { state: string; codeVerifier: string; returnTo: string };

const listeners = new Set<() => void>();
const announce = () => {
  for (const listener of listeners) listener();
};

/** ログインの有無が変わったら呼ぶ。ほかのタブで変わったときも知らせる。 */
export function onLoginChange(listener: () => void): () => void {
  listeners.add(listener);
  window.addEventListener("storage", listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", listener);
  };
}

export function isLoggedIn(): boolean {
  return readSession() !== undefined;
}

export function logout(): void {
  removeLocal(SESSION_KEY);
  announce();
}

/** GitHub の画面へ移る。許可すると `CALLBACK_PATH` に戻ってくる。 */
export async function beginLogin(
  returnTo: string,
  go: (url: string) => void = (url) => location.assign(url),
): Promise<void> {
  const pending: Pending = {
    state: randomText(),
    codeVerifier: randomText(),
    returnTo,
  };
  sessionStorage.setItem(PENDING_KEY, JSON.stringify(pending));

  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(pending.codeVerifier),
  );
  const query = new URLSearchParams({
    client_id: GITHUB_CLIENT_ID,
    redirect_uri: redirectUri(),
    state: pending.state,
    code_challenge: base64Url(new Uint8Array(digest)),
    code_challenge_method: "S256",
  });
  go(`https://github.com/login/oauth/authorize?${query}`);
}

/** GitHub から戻ってきたところ。返すのは、ログインを始めた画面。 */
export async function finishLogin(search: string): Promise<string> {
  const pending = readPending();
  sessionStorage.removeItem(PENDING_KEY);

  const answer = new URLSearchParams(search);
  // 自分が始めたログインでなければ、受け取らない
  if (pending === undefined || answer.get("state") !== pending.state) {
    throw new Error("This login was not started here. Log in again.");
  }
  const code = answer.get("code");
  if (code === null) {
    throw new Error(
      answer.get("error_description") ?? "GitHub did not allow the login.",
    );
  }

  const response = await requestToken({
    code,
    codeVerifier: pending.codeVerifier,
    redirectUri: redirectUri(),
  });
  if (!response.ok) throw await failureOf(response);

  writeSession(await sessionFrom(response));
  if (!isLoggedIn()) {
    throw new Error("The browser did not keep the login. Check its site data settings.");
  }
  announce();
  return pending.returnTo;
}

/**
 * そのリモートに渡す認証情報。渡してよいのは中継の URL だけで、ほかには
 * undefined を返す。
 */
export async function githubCredentials(
  url: string,
): Promise<{ username: string; password: string } | undefined> {
  if (githubRepository(url) === undefined) return undefined;
  const token = await currentToken();
  return token === undefined
    ? undefined
    : { username: "x-access-token", password: token };
}

/**
 * GitHub API (`api.github.com`) に渡すアクセストークン。
 * 期限切れが近ければ更新し、未ログインなら undefined を返す。
 */
export async function githubAccessToken(): Promise<string | undefined> {
  return await currentToken();
}

async function currentToken(): Promise<string | undefined> {
  const session = readSession();
  if (session === undefined || isFresh(session)) return session?.accessToken;

  // 更新用のトークンは一度しか使えない。ほかのタブと重ならないように並び、
  // 待っているあいだに更新されていれば、それを使う
  return await exclusively(async () => {
    const latest = readSession();
    if (latest === undefined || isFresh(latest)) return latest?.accessToken;
    if (latest.refreshToken === undefined) {
      logout();
      return undefined;
    }

    const response = await requestToken({ refreshToken: latest.refreshToken });
    if (response.status === 401) {
      logout();
      return undefined;
    }
    if (!response.ok) throw await failureOf(response);

    const renewed = await sessionFrom(response);
    writeSession(renewed);
    return renewed.accessToken;
  });
}

const isFresh = ({ expiresAt }: Session) =>
  expiresAt === undefined || Date.now() < expiresAt - MARGIN_MS;

let queue: Promise<unknown> = Promise.resolve();

/** 一つずつ動かす。Web Locks が無いブラウザでは、このタブの中だけで並べる。 */
function exclusively<T>(work: () => Promise<T>): Promise<T> {
  const locks = navigator.locks as LockManager | null | undefined;
  if (locks) return locks.request(SESSION_KEY, work) as Promise<T>;

  const next = queue.then(work, work);
  queue = next.catch(() => undefined);
  return next;
}

function requestToken(body: Record<string, string>): Promise<Response> {
  return fetch(TOKEN_URL, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

async function failureOf(response: Response): Promise<Error> {
  return new Error(`Could not log in to GitHub: ${(await response.text()).trim()}`);
}

async function sessionFrom(response: Response): Promise<Session> {
  const body = (await response.json()) as {
    accessToken?: unknown;
    expiresIn?: unknown;
    refreshToken?: unknown;
  };
  if (typeof body.accessToken !== "string") {
    throw new Error("Could not log in to GitHub: no token was returned");
  }
  return {
    accessToken: body.accessToken,
    expiresAt:
      typeof body.expiresIn === "number"
        ? Date.now() + body.expiresIn * 1000
        : undefined,
    refreshToken:
      typeof body.refreshToken === "string" ? body.refreshToken : undefined,
  };
}

const writeSession = (session: Session) =>
  writeLocal(SESSION_KEY, JSON.stringify(session));

function readSession(): Session | undefined {
  const value = parse(readLocal(SESSION_KEY)) as Partial<Session> | undefined;
  return typeof value?.accessToken === "string" ? (value as Session) : undefined;
}

function readPending(): Pending | undefined {
  const text = sessionStorage.getItem(PENDING_KEY) ?? undefined;
  const value = parse(text) as Partial<Pending> | undefined;
  return typeof value?.state === "string" ? (value as Pending) : undefined;
}

/** 書いたのは boki 自身。読めなければ、無いものとして扱う (ログインし直せる)。 */
function parse(text: string | undefined): object | undefined {
  if (text === undefined) return undefined;
  try {
    const value: unknown = JSON.parse(text);
    return typeof value === "object" && value !== null ? value : undefined;
  } catch {
    return undefined;
  }
}

const redirectUri = () => `${location.origin}${CALLBACK_PATH}`;

const randomText = () => base64Url(crypto.getRandomValues(new Uint8Array(32)));

const base64Url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
