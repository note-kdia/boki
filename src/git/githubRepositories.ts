import {
  githubAccessToken,
  isLoggedIn,
  logout,
  onLoginChange,
} from "./githubLogin";

/**
 * ログイン中のユーザーが boki の GitHub App にアクセスを許可している
 * リポジトリ一覧を GitHub REST API から取得する。
 *
 * GitHub App のユーザートークンでは `/user/installations` と
 * `/user/installations/{id}/repositories` が実際に push / pull できる
 * リポジトリだけを返す。`api.github.com` は CORS 対応のためブラウザから
 * 直接呼び出せる。
 */

export type GitHubRepository = {
  fullName: string;
  private: boolean;
  pushedAt?: string;
};

const API_BASE = "https://api.github.com";
const MAX_PAGES = 5;

/** 画面を行き来するたびに通信し直さないためのメモリキャッシュ。 */
let cached: GitHubRepository[] | undefined;

onLoginChange(() => {
  if (!isLoggedIn()) cached = undefined;
});

/** テストや再取得のためにキャッシュを破棄する。 */
export function clearGitHubRepositoriesCache(): void {
  cached = undefined;
}

export function cachedGitHubRepositories(): GitHubRepository[] | undefined {
  return cached;
}

export async function listGitHubRepositories(options?: {
  force?: boolean;
  signal?: AbortSignal;
  fetcher?: typeof fetch;
}): Promise<GitHubRepository[]> {
  if (!options?.force && cached !== undefined) return cached;

  const token = await githubAccessToken();
  if (token === undefined) {
    cached = undefined;
    return [];
  }

  const fetcher = options?.fetcher ?? fetch;
  const signal = options?.signal;

  const installations = await fetchInstallations(token, fetcher, signal);
  const byName = new Map<string, GitHubRepository>();

  for (const installationId of installations) {
    const repos = await fetchInstallationRepos(
      installationId,
      token,
      fetcher,
      signal,
    );
    for (const repo of repos) {
      byName.set(repo.fullName, repo);
    }
  }

  const sorted = [...byName.values()].sort(compareRepositories);
  if (!signal?.aborted) cached = sorted;
  return sorted;
}

async function fetchInstallations(
  token: string,
  fetcher: typeof fetch,
  signal: AbortSignal | undefined,
): Promise<number[]> {
  const ids: number[] = [];
  let url: string | undefined = `${API_BASE}/user/installations?per_page=100`;

  for (let page = 0; page < MAX_PAGES && url !== undefined; page++) {
    const response = await requestGitHub(url, token, fetcher, signal);
    const body = (await response.json()) as {
      installations?: Array<{ id?: unknown }>;
    };
    for (const item of body.installations ?? []) {
      if (typeof item.id === "number") ids.push(item.id);
    }
    url = nextPageUrl(response.headers.get("link"));
  }

  return ids;
}

async function fetchInstallationRepos(
  installationId: number,
  token: string,
  fetcher: typeof fetch,
  signal: AbortSignal | undefined,
): Promise<GitHubRepository[]> {
  const repos: GitHubRepository[] = [];
  let url: string | undefined =
    `${API_BASE}/user/installations/${installationId}/repositories?per_page=100`;

  for (let page = 0; page < MAX_PAGES && url !== undefined; page++) {
    const response = await requestGitHub(url, token, fetcher, signal);
    const body = (await response.json()) as {
      repositories?: Array<{
        full_name?: unknown;
        private?: unknown;
        pushed_at?: unknown;
      }>;
    };
    for (const item of body.repositories ?? []) {
      if (typeof item.full_name !== "string" || item.full_name === "") continue;
      repos.push({
        fullName: item.full_name,
        private: item.private === true,
        pushedAt:
          typeof item.pushed_at === "string" ? item.pushed_at : undefined,
      });
    }
    url = nextPageUrl(response.headers.get("link"));
  }

  return repos;
}

async function requestGitHub(
  url: string,
  token: string,
  fetcher: typeof fetch,
  signal: AbortSignal | undefined,
): Promise<Response> {
  const response = await fetcher(url, {
    headers: {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${token}`,
      "X-GitHub-Api-Version": "2022-11-28",
    },
    signal,
  });

  if (response.status === 401) {
    cached = undefined;
    logout();
    throw new Error("GitHub authentication expired. Please log in again.");
  }
  if (!response.ok) {
    throw new Error(`GitHub API error (${response.status})`);
  }
  return response;
}

/** GitHub REST API の Link ヘッダから次ページの URL を抜き出す。 */
function nextPageUrl(linkHeader: string | null): string | undefined {
  if (linkHeader === null) return undefined;
  for (const part of linkHeader.split(",")) {
    const match = /<([^>]+)>;\s*rel="next"/.exec(part);
    if (match?.[1] !== undefined) return match[1];
  }
  return undefined;
}

/** 最近プッシュされたリポジトリを先頭に、同率なら名前の昇順で並べる。 */
function compareRepositories(a: GitHubRepository, b: GitHubRepository): number {
  const aTime = a.pushedAt ?? "";
  const bTime = b.pushedAt ?? "";
  if (aTime !== bTime) return bTime.localeCompare(aTime);
  return a.fullName.localeCompare(b.fullName);
}
