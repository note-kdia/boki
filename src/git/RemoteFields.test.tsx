import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  LedgerContext,
  type LedgerContextValue,
} from "../ledger/ledgerContext";
import { beginLogin, finishLogin, logout } from "./githubLogin";
import { clearGitHubRepositoriesCache } from "./githubRepositories";
import { RemoteFields } from "./RemoteFields";
import { githubRemote } from "./remoteUrl";

const STUB_LEDGER = { state: { status: "loading" } } as LedgerContextValue;

function renderFields(onChange: (url: string | undefined) => void = vi.fn()) {
  return render(
    <MemoryRouter initialEntries={["/git"]}>
      <LedgerContext.Provider value={STUB_LEDGER}>
        <RemoteFields urlLabel="Remote URL" onChange={onChange} />
      </LedgerContext.Provider>
    </MemoryRouter>,
  );
}

async function logInWithRepos(
  repos: Array<{ full_name: string; private: boolean; pushed_at?: string }>,
) {
  const fetchMock = vi.fn((url: string | URL | Request) => {
    const target = typeof url === "string" ? url : url.toString();
    if (target === "/github/token") {
      return Promise.resolve(
        Response.json({
          accessToken: "ghu_live",
          expiresIn: 28800,
          refreshToken: "ghr_live",
        }),
      );
    }
    if (target.includes("/user/installations?")) {
      return Promise.resolve(Response.json({ installations: [{ id: 1 }] }));
    }
    if (target.includes("/user/installations/1/repositories")) {
      return Promise.resolve(Response.json({ repositories: repos }));
    }
    return Promise.reject(new Error(`unexpected fetch: ${target}`));
  });
  vi.stubGlobal("fetch", fetchMock);

  let opened = "";
  await beginLogin("/git", (url) => {
    opened = url;
  });
  const state = new URL(opened).searchParams.get("state") ?? "";
  await finishLogin(`?${new URLSearchParams({ code: "code", state })}`);
  return fetchMock;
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

describe("RemoteFields の GitHub リポジトリコンボボックス", () => {
  it("ログイン済みのとき候補から絞り込んで選択でき、URL として親へ渡る", async () => {
    await logInWithRepos([
      { full_name: "kdia/kakeibo", private: true, pushed_at: "2026-12-01T00:00:00Z" },
      { full_name: "kdia/notes", private: false, pushed_at: "2026-10-01T00:00:00Z" },
    ]);
    const onChange = vi.fn();
    renderFields(onChange);

    const combo = screen.getByRole("combobox", { name: "Repository" });
    fireEvent.focus(combo);

    expect(await screen.findByRole("option", { name: /kdia\/kakeibo/ })).toBeTruthy();
    expect(screen.getByRole("option", { name: /kdia\/notes/ })).toBeTruthy();

    // 絞り込み入力
    fireEvent.change(combo, { target: { value: "kake" } });
    expect(screen.getByRole("option", { name: /kdia\/kakeibo/ })).toBeTruthy();
    expect(screen.queryByRole("option", { name: /kdia\/notes/ })).toBeNull();

    // Enter で確定
    fireEvent.keyDown(combo, { key: "Enter" });
    expect((combo as HTMLInputElement).value).toBe("kdia/kakeibo");
    expect(onChange).toHaveBeenLastCalledWith(githubRemote("kdia/kakeibo"));

    // 選択済みから再度開くと、別リポジトリへ切り替えられるよう全件表示される
    fireEvent.click(combo);
    expect(screen.getByRole("option", { name: /kdia\/notes/ })).toBeTruthy();
  });

  it("一覧にない公開リポジトリも直接入力できる", async () => {
    await logInWithRepos([]);
    const onChange = vi.fn();
    renderFields(onChange);

    await waitFor(() => {
      expect(screen.getByText(/No accessible repositories/)).toBeTruthy();
    });

    const combo = screen.getByRole("combobox", { name: "Repository" });
    fireEvent.change(combo, { target: { value: "someone/public-ledger" } });
    expect(onChange).toHaveBeenLastCalledWith(
      githubRemote("someone/public-ledger"),
    );
  });

  it("更新ボタンでリポジトリ一覧を再取得できる", async () => {
    let list = [{ full_name: "kdia/first", private: true }];
    vi.stubGlobal(
      "fetch",
      vi.fn((url: string | URL | Request) => {
        const target = typeof url === "string" ? url : url.toString();
        if (target === "/github/token") {
          return Promise.resolve(
            Response.json({ accessToken: "ghu_live", expiresIn: 28800 }),
          );
        }
        if (target.includes("/user/installations?")) {
          return Promise.resolve(Response.json({ installations: [{ id: 1 }] }));
        }
        return Promise.resolve(Response.json({ repositories: list }));
      }),
    );

    let opened = "";
    await beginLogin("/git", (url) => {
      opened = url;
    });
    const state = new URL(opened).searchParams.get("state") ?? "";
    await finishLogin(`?${new URLSearchParams({ code: "code", state })}`);

    renderFields();

    const combo = screen.getByRole("combobox", { name: "Repository" });
    fireEvent.focus(combo);
    expect(await screen.findByRole("option", { name: /kdia\/first/ })).toBeTruthy();

    list = [
      { full_name: "kdia/first", private: true },
      { full_name: "kdia/second", private: false },
    ];
    fireEvent.click(screen.getByRole("button", { name: "Refresh repository list" }));
    fireEvent.focus(combo);
    expect(await screen.findByRole("option", { name: /kdia\/second/ })).toBeTruthy();
  });
});
