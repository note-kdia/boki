import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { beginLogin, finishLogin, isLoggedIn, logout } from "./githubLogin";
import {
  clearGitHubRepositoriesCache,
  listGitHubRepositories,
} from "./githubRepositories";

async function logIn(token = "ghu_test_token"): Promise<void> {
  vi.stubGlobal("fetch", () =>
    Promise.resolve(
      Response.json({
        accessToken: token,
        expiresIn: 28800,
        refreshToken: "ghr_refresh",
      }),
    ),
  );
  let opened = "";
  await beginLogin("/git", (url) => {
    opened = url;
  });
  const state = new URL(opened).searchParams.get("state") ?? "";
  await finishLogin(`?${new URLSearchParams({ code: "code", state })}`);
}

beforeEach(() => {
  clearGitHubRepositoriesCache();
  logout();
});

afterEach(() => {
  vi.unstubAllGlobals();
  clearGitHubRepositoriesCache();
  logout();
  sessionStorage.clear();
});

describe("listGitHubRepositories", () => {
  it("未ログインのときは API を呼ばず空配列を返す", async () => {
    const fetcher = vi.fn();
    expect(await listGitHubRepositories({ fetcher })).toEqual([]);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("インストール済みリポジトリを取得し、重複排除・最終プッシュ日降順で並べてキャッシュする", async () => {
    await logIn("ghu_abc");
    const calls: string[] = [];

    const fetcher = vi.fn((url: string | URL | Request, init?: RequestInit) => {
      const target = typeof url === "string" ? url : url.toString();
      calls.push(target);
      expect((init?.headers as Record<string, string>).Authorization).toBe(
        "Bearer ghu_abc",
      );

      if (target.endsWith("/user/installations?per_page=100")) {
        return Promise.resolve(
          Response.json({ installations: [{ id: 10 }, { id: 20 }] }),
        );
      }
      if (target.endsWith("/user/installations/10/repositories?per_page=100")) {
        return Promise.resolve(
          Response.json(
            {
              repositories: [
                {
                  full_name: "alice/old-ledger",
                  private: true,
                  pushed_at: "2025-01-01T00:00:00Z",
                },
              ],
            },
            {
              headers: {
                link: '<https://api.github.com/user/installations/10/repositories?per_page=100&page=2>; rel="next"',
              },
            },
          ),
        );
      }
      if (target.endsWith("/user/installations/10/repositories?per_page=100&page=2")) {
        return Promise.resolve(
          Response.json({
            repositories: [
              {
                full_name: "alice/recent-ledger",
                private: false,
                pushed_at: "2026-12-01T00:00:00Z",
              },
            ],
          }),
        );
      }
      if (target.endsWith("/user/installations/20/repositories?per_page=100")) {
        return Promise.resolve(
          Response.json({
            repositories: [
              // 重複するリポジトリは一つにまとまる
              {
                full_name: "alice/recent-ledger",
                private: false,
                pushed_at: "2026-12-01T00:00:00Z",
              },
              {
                full_name: "org/family-budget",
                private: true,
                pushed_at: "2026-06-15T00:00:00Z",
              },
            ],
          }),
        );
      }
      throw new Error(`unexpected url: ${target}`);
    }) as unknown as typeof fetch;

    const first = await listGitHubRepositories({ fetcher });
    expect(first).toEqual([
      {
        fullName: "alice/recent-ledger",
        private: false,
        pushedAt: "2026-12-01T00:00:00Z",
      },
      {
        fullName: "org/family-budget",
        private: true,
        pushedAt: "2026-06-15T00:00:00Z",
      },
      {
        fullName: "alice/old-ledger",
        private: true,
        pushedAt: "2025-01-01T00:00:00Z",
      },
    ]);
    expect(calls).toHaveLength(4);

    // 2回目はキャッシュが使われる
    const second = await listGitHubRepositories({ fetcher });
    expect(second).toEqual(first);
    expect(calls).toHaveLength(4);

    // force: true で再取得できる
    await listGitHubRepositories({ force: true, fetcher });
    expect(calls).toHaveLength(8);
  });

  it("401 が返ったらログアウト扱いにする", async () => {
    await logIn("ghu_expired");
    const fetcher = vi.fn(() =>
      Promise.resolve(new Response("Unauthorized", { status: 401 })),
    ) as unknown as typeof fetch;

    await expect(listGitHubRepositories({ fetcher })).rejects.toThrow();
    expect(isLoggedIn()).toBe(false);
  });
});
