import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

import { App } from "../App";
import { LedgerProvider } from "../ledger/LedgerProvider";
import type { LedgerResources } from "../ledger/ledgerResources";
import type { FileStoreOptions } from "../storage/fileStore";
import type { LedgerFs } from "../storage/fs";
import { openRepository } from "../storage/repository";
import { MESSAGES } from "../ui/messages";
import { openTestLedger } from "../test/ledgerHarness";
import { QUIET_MS } from "./autoPush";

/**
 * git の画面。書き間違えて保存してしまった台帳を、前のコミットに restore する
 * 場面をなぞる。
 *
 * ログにはコミットが並び、選べばその状態に戻る。
 */

const HEADER = `option "operating_currency" "JPY"

1999-01-01 custom "boki-option" "language" "ja"

2025-01-01 open Assets:Cash JPY
2025-01-01 open Expenses:Food JPY
`;

const WITH_LUNCH = `${HEADER}
2025-01-05 * "食堂" "昼食"
  Expenses:Food   800 JPY
  Assets:Cash
`;

/** 昼食を消してしまった台帳。 */
const WITHOUT_LUNCH = HEADER;

async function openGitPage(
  openHistory?: FileStoreOptions["openHistory"],
): Promise<LedgerResources> {
  const resources = await openTestLedger({
    files: { "main.beancount": WITH_LUNCH },
    entryPoint: "main.beancount",
    openHistory,
  });
  // 誤って消したものを保存してしまう
  await resources.files.write("main.beancount", WITHOUT_LUNCH);

  render(
    <MemoryRouter initialEntries={["/git"]}>
      <LedgerProvider open={() => Promise.resolve(resources)}>
        <App />
      </LedgerProvider>
    </MemoryRouter>,
  );
  await screen.findByRole("link", { name: "仕訳帳" });
  return resources;
}

describe("前のコミットに restore する", () => {
  it("誤って消してしまった記録を、前のコミットに戻して取り返せる", async () => {
    await openGitPage();

    // 保存のたびにコミットが積まれ、新しいものが上に来る。先頭は HEAD なので
    // Restore のボタンが無く、その次が「消してしまう前」にあたる
    const items = await screen.findAllByRole("listitem");
    expect(items[0].textContent).toContain("modify main.beancount");
    expect(items[0].querySelector("button")).toBeNull();

    const before = items.length;
    fireEvent.click(within(items[1]).getByRole("button"));
    const confirm = screen.getByRole("dialog");
    fireEvent.click(
      within(confirm).getByRole("button", { name: MESSAGES.ja.git.restore }),
    );

    // 戻したこと自体も履歴に積まれる
    await waitFor(async () =>
      expect(await screen.findAllByRole("listitem")).toHaveLength(before + 1),
    );

    // 仕訳帳に昼食が戻っている
    fireEvent.click(screen.getByRole("link", { name: "仕訳帳" }));
    expect(await screen.findByText("昼食")).toBeTruthy();
  });

  it("restore する前に確かめ、断れば台帳は変わらない", async () => {
    await openGitPage();

    const items = await screen.findAllByRole("listitem");
    fireEvent.click(within(items[1]).getByRole("button"));
    const confirm = screen.getByRole("dialog");
    fireEvent.click(
      within(confirm).getByRole("button", { name: MESSAGES.ja.confirm.cancel }),
    );

    fireEvent.click(screen.getByRole("link", { name: "仕訳帳" }));
    await screen.findByRole("link", { name: "Git" });
    expect(screen.queryByText("昼食")).toBeNull();
  });
});

describe("リモートリポジトリに push する", () => {
  const REMOTE = "https://ledger.example/boki.git";

  /** 入力欄に URL を書いて登録する。 */
  const register = (url: string) => {
    fireEvent.click(screen.getByRole("button", { name: "URLを指定" }));
    fireEvent.change(screen.getByLabelText("リモートリポジトリ"), {
      target: { value: url },
    });
    fireEvent.click(screen.getByRole("button", { name: "登録" }));
  };

  const syncButton = () =>
    screen.getByRole("button", { name: "同期" }) as HTMLButtonElement;

  /** 取り込むものが無く、送れば通る送り先。 */
  const quiet = (fs: LedgerFs) => ({
    ...openRepository(fs),
    pull: () => Promise.resolve({ status: "up-to-date" as const }),
    push: () => Promise.resolve({ status: "pushed" as const, oid: "0123456" }),
  });

  it("リモートリポジトリを登録してはじめて同期できる", async () => {
    await openGitPage(quiet);

    // まだリモートが無いので、同期は押せない
    await screen.findByText(MESSAGES.ja.git.noRemote);
    expect(syncButton().disabled).toBe(true);

    register(REMOTE);
    await waitFor(() => expect(syncButton().disabled).toBe(false));

    fireEvent.click(syncButton());
    // 通ったことは字ではなく、ボタンの印で出す
    expect(
      await screen.findByRole("button", { name: MESSAGES.ja.git.syncDone }),
    ).toBeTruthy();
  });

  it("通ったという印は、しばらく出てから消える", async () => {
    // 実時間は進めたまま、setTimeout だけ手で進められるようにする
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      await openGitPage(quiet);

      register(REMOTE);
      await waitFor(() => expect(syncButton().disabled).toBe(false));
      fireEvent.click(syncButton());
      await screen.findByRole("button", { name: MESSAGES.ja.git.syncDone });

      // 読めば用の済む知らせなので、そのまま置いておかない
      await act(() => vi.advanceTimersByTimeAsync(3000));
      expect(
        screen.queryByRole("button", { name: MESSAGES.ja.git.syncDone }),
      ).toBeNull();
      expect(syncButton()).toBeTruthy();
    } finally {
      vi.useRealTimers();
    }
  });

  it("取り込みで競合したら、送らずに直す場所を知らせる", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      await openGitPage((fs) => ({
        ...openRepository(fs),
        pull: () =>
          Promise.resolve({ status: "conflicted", paths: ["main.beancount"] }),
      }));

      register(REMOTE);
      await waitFor(() => expect(syncButton().disabled).toBe(false));
      fireEvent.click(syncButton());

      const message = MESSAGES.ja.git.conflicted(["main.beancount"]);
      expect(await screen.findByText(message)).toBeTruthy();

      // 直す手が要る知らせなので、置きっぱなしにする
      await act(() => vi.advanceTimersByTimeAsync(3000));
      expect(screen.queryByText(message)).toBeTruthy();
    } finally {
      vi.useRealTimers();
    }
  });

  it("git の画面では、取り込みと送りを一つずつ押せる", async () => {
    // 送らずに取り込みたいとき、競合を直してから送りたいときのために
    const push = vi.fn().mockResolvedValue({ status: "pushed", oid: "0123456" });
    await openGitPage((fs) => ({
      ...openRepository(fs),
      pull: () => Promise.resolve({ status: "fast-forwarded", oid: "abcdef0" }),
      push,
    }));

    register(REMOTE);
    const pull = () =>
      screen.getByRole("button", { name: "プル" }) as HTMLButtonElement;
    await waitFor(() => expect(pull().disabled).toBe(false));

    fireEvent.click(pull());
    expect(await screen.findByText(MESSAGES.ja.git.pulled)).toBeTruthy();
    // 取り込んだだけで、送ってはいない
    expect(push).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "プッシュ" }));
    expect(await screen.findByText(MESSAGES.ja.git.pushed)).toBeTruthy();
  });

  it("Fetch は取ってきたことだけを知らせる", async () => {
    await openGitPage((fs) => ({
      ...openRepository(fs),
      fetch: () => Promise.resolve({ status: "fetched", remote: "0123456" }),
    }));

    register(REMOTE);
    const fetch = () =>
      screen.getByRole("button", { name: "フェッチ" }) as HTMLButtonElement;
    await waitFor(() => expect(fetch().disabled).toBe(false));
    fireEvent.click(fetch());

    // 見るのは「取ってきた」という知らせが出ること。文言そのものではないので、
    // 台帳の language (ja) で引ける辞書から取る
    expect(await screen.findByText(MESSAGES.ja.git.fetched)).toBeTruthy();
  });

  it("リモートに届かないときは、そう知らせるだけで台帳はそのまま", async () => {
    // ネットワークが切れているとき、fetch は TypeError を投げる
    const offline = () =>
      Promise.resolve({
        request: () => Promise.reject(new TypeError("Failed to fetch")),
      });
    await openGitPage((fs) => openRepository(fs, "/", { openHttp: offline }));

    register(REMOTE);
    await waitFor(() => expect(syncButton().disabled).toBe(false));
    fireEvent.click(syncButton());

    // 理由の文はリモートから来るので、前半だけを見る
    expect(
      await screen.findByText(MESSAGES.ja.git.unreachable(""), {
        exact: false,
      }),
    ).toBeTruthy();
    // 送れなくても、手元に保存したものはそのまま残っている
    const items = await screen.findAllByRole("listitem");
    expect(items[0].textContent).toContain("modify main.beancount");
  });
});

describe("GitHub のリポジトリに push する", () => {
  const RELAY = `${location.origin}/git-proxy/github.com/someone/ledger.git`;

  it("リポジトリ名を書いて登録すると、GitHub として表示される", async () => {
    const { files } = await openGitPage();

    fireEvent.change(screen.getByLabelText("リポジトリ"), {
      target: { value: "someone/ledger" },
    });
    fireEvent.click(screen.getByRole("button", { name: "登録" }));

    // 登録されるのは、boki と同じドメインにある中継の URL
    await waitFor(async () =>
      expect(await files.history.getRemote()).toBe(RELAY),
    );
    const field = screen.getByLabelText("リポジトリ") as HTMLInputElement;
    expect(field.value).toBe("someone/ledger");
    // 中継を通ることは、画面には出さない
    expect(document.body.textContent).not.toContain("git-proxy");
  });

  it("GitHub の URL をそのまま書いたら、GitHub を選ぶように促す", async () => {
    await openGitPage();
    fireEvent.click(screen.getByRole("button", { name: "URLを指定" }));

    fireEvent.change(screen.getByLabelText("リモートリポジトリ"), {
      target: { value: "https://github.com/someone/ledger.git" },
    });

    expect(screen.getByText(MESSAGES.ja.remote.chooseGitHub)).toBeTruthy();
    const button = screen.getByRole("button", { name: "登録" });
    expect((button as HTMLButtonElement).disabled).toBe(true);
  });

  it("アクセスを断られたら、届かないのとは別の理由が出る", async () => {
    await openGitPage((fs) => ({
      ...openRepository(fs),
      getRemote: () => Promise.resolve(RELAY),
      pull: () => Promise.resolve({ status: "unauthorized" as const }),
      fetch: () => Promise.resolve({ status: "unauthorized" as const }),
    }));

    const button = await screen.findByRole("button", { name: "フェッチ" });
    await waitFor(() =>
      expect((button as HTMLButtonElement).disabled).toBe(false),
    );
    fireEvent.click(button);

    await waitFor(() =>
      expect(
        screen.getAllByText(MESSAGES.ja.git.unauthorized).length,
      ).toBeGreaterThan(0),
    );
  });

  it("ログイン済みならトークンは見せず、ログアウトできる", async () => {
    localStorage.setItem(
      "boki:github",
      JSON.stringify({ accessToken: "ghu_secret" }),
    );
    await openGitPage();

    expect(screen.getByText("GitHubにログイン済み")).toBeTruthy();
    expect(document.body.innerHTML).not.toContain("ghu_secret");

    fireEvent.click(screen.getByRole("button", { name: "ログアウト" }));

    expect(
      await screen.findByRole("button", { name: "GitHubでログイン" }),
    ).toBeTruthy();
    expect(localStorage.getItem("boki:github")).toBeNull();
  });
});

describe("開いたときの同期", () => {
  const REMOTE = "https://ledger.example/boki.git";

  it("まだ送っていないコミットがあれば、同期のボタンに印が出る", async () => {
    await openGitPage((fs) => ({
      ...openRepository(fs),
      getRemote: () => Promise.resolve(REMOTE),
      status: () =>
        Promise.resolve({
          changes: [],
          conflicts: [],
          merging: undefined,
          tracking: { ahead: 2, behind: 0 },
        }),
      pull: () => Promise.resolve({ status: "up-to-date" }),
      push: () => Promise.resolve({ status: "pushed", oid: "0123456" }),
    }));

    // 送り先が登録済みなので、開いた直後の同期でボタンの名前は
    // 同期 → 同期しています… → 同期完了 と変わる。どの時点でも同じボタン
    const button = await screen.findByRole("button", { name: /^同期/ });

    // 出すのは点だけ。数は左の柱の Git に ↑↓ で出ている
    await waitFor(() => expect(button.querySelector(".sync-dot")).toBeTruthy());
  });

  it("送り先が登録済みなら、開いた直後に自分で同期する", async () => {
    // 別の端末で書いたものが、黙って置いていかれないようにするため
    const push = vi.fn().mockResolvedValue({ status: "pushed", oid: "0123456" });
    await openGitPage((fs) => ({
      ...openRepository(fs),
      getRemote: () => Promise.resolve(REMOTE),
      pull: () => Promise.resolve({ status: "up-to-date" }),
      push,
    }));

    expect(
      await screen.findByRole("button", { name: MESSAGES.ja.git.syncDone }),
    ).toBeTruthy();
    expect(push).toHaveBeenCalledTimes(1);
  });

  it("あとから登録したときは、押すまで待つ", async () => {
    const push = vi.fn().mockResolvedValue({ status: "pushed", oid: "0123456" });
    await openGitPage((fs) => ({
      ...openRepository(fs),
      pull: () => Promise.resolve({ status: "up-to-date" }),
      push,
    }));

    // 登録したつもりが送ってもいた、ということにならないように
    fireEvent.click(screen.getByRole("button", { name: "URLを指定" }));
    fireEvent.change(screen.getByLabelText("リモートリポジトリ"), {
      target: { value: REMOTE },
    });
    fireEvent.click(screen.getByRole("button", { name: "登録" }));

    await waitFor(() =>
      expect(
        (screen.getByRole("button", { name: "同期" }) as HTMLButtonElement).disabled,
      ).toBe(false),
    );
    expect(push).not.toHaveBeenCalled();
  });
});

describe("merge の途中", () => {
  /** 競合したまま止まっている状態を見せる。 */
  const stuck = (mergeAbort: () => Promise<void>) => (fs: LedgerFs) => ({
    ...openRepository(fs),
    status: () =>
      Promise.resolve({
        changes: [{ path: "main.beancount", kind: "modified" as const }],
        conflicts: ["main.beancount"],
        merging: "c5dac05df99f3fd64ce86ae532921b2ac8be2a7a",
        tracking: { ahead: 1, behind: 1 },
      }),
    mergeAbort,
  });

  it("競合したファイルが並び、エディタで開ける", async () => {
    await openGitPage(stuck(() => Promise.resolve()));

    // 節の見出しと、直す場所への行き先が出ている
    await screen.findByText("マージコンフリクト");
    const link = await screen.findByRole("link", { name: "main.beancount" });
    expect(link.getAttribute("href")).toBe("/editor?file=main.beancount");
    expect(screen.getByText(MESSAGES.ja.git.conflictsLeft)).toBeTruthy();
  });

  it("merge をやめると、合わせる前に戻したことが分かる", async () => {
    const aborted = vi.fn(() => Promise.resolve());
    await openGitPage(stuck(aborted));

    fireEvent.click(
      await screen.findByRole("button", { name: "マージを中止" }),
    );
    const confirm = screen.getByRole("dialog");
    fireEvent.click(
      within(confirm).getByRole("button", { name: "マージを中止" }),
    );

    expect(await screen.findByText(MESSAGES.ja.git.aborted)).toBeTruthy();
    expect(aborted).toHaveBeenCalled();
  });
});

describe("コミットされていない変更", () => {
  it("変更を並べ、メッセージを添えてコミットできる", async () => {
    const committed = vi.fn(() => Promise.resolve("0123456"));
    await openGitPage((fs) => ({
      ...openRepository(fs),
      status: () =>
        Promise.resolve({
          changes: [{ path: "main.beancount", kind: "modified" as const }],
          conflicts: [],
          merging: undefined,
          tracking: undefined,
        }),
      commit: committed,
    }));

    await screen.findByText("変更");
    expect(screen.getByTitle("変更").textContent).toBe("M");

    fireEvent.change(screen.getByPlaceholderText("コミットメッセージ"), {
      target: { value: "fix the amount" },
    });
    fireEvent.click(screen.getByRole("button", { name: "コミット" }));

    expect(await screen.findByText(MESSAGES.ja.git.committed)).toBeTruthy();
    expect(committed).toHaveBeenCalledWith("fix the amount");
  });
});

describe("origin との進み遅れ", () => {
  it("左の柱の Git に、送っていない分と取り込んでいない分が出る", async () => {
    await openGitPage((fs) => ({
      ...openRepository(fs),
      status: () =>
        Promise.resolve({
          changes: [],
          conflicts: [],
          merging: undefined,
          tracking: { ahead: 2, behind: 0 },
        }),
    }));

    const git = await screen.findByRole("link", { name: /Git/ });
    expect(git.textContent).toContain("↑2");
    expect(git.textContent).toContain("↓0");

    // 0 でないほうだけ濃くする
    const [ahead, behind] = [...git.querySelectorAll("[data-some]")];
    expect(ahead.getAttribute("data-some")).toBe("true");
    expect(behind.getAttribute("data-some")).toBe("false");
  });
});

describe("保存したあとの進み遅れ", () => {
  it("保存すると、送っていない分がその場で増える", async () => {
    // 進み遅れを、手元に積まれたコミットの数で答える送り先
    const resources = await openGitPage((fs) => {
      const repo = openRepository(fs);
      return {
        ...repo,
        status: async () => ({
          ...(await repo.status()),
          tracking: { ahead: (await repo.log()).length, behind: 0 },
        }),
      };
    });

    const link = await screen.findByRole("link", { name: /Git/ });
    const ahead = () => Number(/↑(\d+)/.exec(link.textContent ?? "")?.[1]);
    const before = await waitFor(() => {
      const count = ahead();
      expect(count).toBeGreaterThan(0);
      return count;
    });

    // 消してしまった昼食を書き直して保存する
    await act(() => resources.files.write("main.beancount", WITH_LUNCH));

    // git の画面で何も押さなくても、送っていない分が増えている
    await waitFor(() => expect(ahead()).toBe(before + 1));
  });
});

describe("保存したら送る", () => {
  const REMOTE = "https://ledger.example/boki.git";

  it("保存すると、同期を押さなくても送り先に送られる", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      // どこまで受け取ったかを覚えている送り先。進み遅れはそこから答える
      const push = vi.fn();
      const resources = await openGitPage((fs) => {
        const repo = openRepository(fs);
        let sent = 0;
        push.mockImplementation(async () => {
          sent = (await repo.log()).length;
          return { status: "pushed", oid: "0123456" };
        });
        return {
          ...repo,
          getRemote: () => Promise.resolve(REMOTE),
          status: async () => ({
            ...(await repo.status()),
            tracking: { ahead: (await repo.log()).length - sent, behind: 0 },
          }),
          pull: () => Promise.resolve({ status: "up-to-date" }),
          push,
        };
      });

      // 開いたときの同期で、それまでの分は送り終えている
      const button = await screen.findByRole("button", { name: /^同期/ });
      await waitFor(() => expect(push).toHaveBeenCalledTimes(1));
      await waitFor(() => expect(button.querySelector(".sync-dot")).toBeNull());

      // 消してしまった昼食を書き直して保存する
      await act(() => resources.files.write("main.beancount", WITH_LUNCH));
      await waitFor(() =>
        expect(button.querySelector(".sync-dot")).toBeTruthy(),
      );

      // 押さなくても、保存が落ち着いたころに送られる
      await act(() => vi.advanceTimersByTimeAsync(QUIET_MS));

      await waitFor(() => expect(push).toHaveBeenCalledTimes(2));
      await waitFor(() => expect(button.querySelector(".sync-dot")).toBeNull());
    } finally {
      vi.useRealTimers();
    }
  });

  it("リモートが先に進んでいたら、取り込む手が要ることを知らせる", async () => {
    // 別の端末が先に送っていた場合。送れないままなので、字にして残す
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      // 開いたときは送れたが、そのあとに別の端末が送ってきた
      let moved = false;
      const resources = await openGitPage((fs) => {
        const repo = openRepository(fs);
        return {
          ...repo,
          getRemote: () => Promise.resolve(REMOTE),
          status: async () => ({
            ...(await repo.status()),
            tracking: { ahead: (await repo.log()).length, behind: 0 },
          }),
          pull: () => Promise.resolve({ status: "up-to-date" }),
          push: () => {
            if (moved) return Promise.resolve({ status: "rejected" as const });
            moved = true;
            return Promise.resolve({
              status: "pushed" as const,
              oid: "0123456",
            });
          },
        };
      });

      // 開いたときの同期は通っているので、まだ知らせは出ていない
      await screen.findByRole("button", { name: MESSAGES.ja.git.syncDone });
      expect(screen.queryByText(MESSAGES.ja.git.behind)).toBeNull();
      await act(() => resources.files.write("main.beancount", WITH_LUNCH));
      await act(() => vi.advanceTimersByTimeAsync(QUIET_MS));

      expect(await screen.findByText(MESSAGES.ja.git.behind)).toBeTruthy();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("線が切れているとき", () => {
  const REMOTE = "https://ledger.example/boki.git";

  /** 線の有無を、この端末の答えとして差し替える。 */
  const setOnline = (online: boolean) =>
    Object.defineProperty(navigator, "onLine", {
      configurable: true,
      get: () => online,
    });

  afterEach(() => setOnline(true));

  it("切れているあいだに書いたものは、線が戻ったときに送られる", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const push = vi.fn();
      const resources = await openGitPage((fs) => {
        const repo = openRepository(fs);
        let sent = 0;
        push.mockImplementation(async () => {
          sent = (await repo.log()).length;
          return { status: "pushed", oid: "0123456" };
        });
        return {
          ...repo,
          getRemote: () => Promise.resolve(REMOTE),
          status: async () => ({
            ...(await repo.status()),
            tracking: { ahead: (await repo.log()).length - sent, behind: 0 },
          }),
          pull: () => Promise.resolve({ status: "up-to-date" }),
          push,
        };
      });

      const button = await screen.findByRole("button", { name: /^同期/ });
      await waitFor(() => expect(push).toHaveBeenCalledTimes(1));

      // 電車の中で、消してしまった昼食を書き直して保存する
      setOnline(false);
      await act(() => resources.files.write("main.beancount", WITH_LUNCH));
      await waitFor(() =>
        expect(button.querySelector(".sync-dot")).toBeTruthy(),
      );
      // 待っても、届かないと分かっているので押しかけない
      await act(() => vi.advanceTimersByTimeAsync(QUIET_MS * 3));

      expect(push).toHaveBeenCalledTimes(1);
      expect(button.querySelector(".sync-dot")).toBeTruthy();

      // 駅に着いて線が戻る
      setOnline(true);
      await act(() => {
        window.dispatchEvent(new Event("online"));
        return vi.advanceTimersByTimeAsync(QUIET_MS);
      });

      await waitFor(() => expect(push).toHaveBeenCalledTimes(2));
      await waitFor(() => expect(button.querySelector(".sync-dot")).toBeNull());
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("同期の印", () => {
  const REMOTE = "https://ledger.example/boki.git";

  const syncButton = () => screen.getByRole("button", { name: /^同期/ });

  it("自分で送っているあいだも、上のバーの印は回る", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      // 開いたときの分はすぐ通り、保存のあとに自分で送る分は合図まで終わらない
      let release = () => {};
      let calls = 0;
      const resources = await openGitPage((fs) => {
        const repo = openRepository(fs);
        let sent = 0;
        const receive = async () => {
          sent = (await repo.log()).length;
          return { status: "pushed" as const, oid: "0123456" };
        };
        return {
          ...repo,
          getRemote: () => Promise.resolve(REMOTE),
          status: async () => ({
            ...(await repo.status()),
            tracking: { ahead: (await repo.log()).length - sent, behind: 0 },
          }),
          pull: () => Promise.resolve({ status: "up-to-date" }),
          push: async () => {
            calls += 1;
            if (calls > 1) {
              await new Promise<void>((resolve) => {
                release = resolve;
              });
            }
            return await receive();
          },
        };
      });

      const button = await screen.findByRole("button", { name: /^同期/ });
      await waitFor(() => expect(button.querySelector(".sync-dot")).toBeNull());

      await act(() => resources.files.write("main.beancount", WITH_LUNCH));
      await waitFor(() =>
        expect(button.querySelector(".sync-dot")).toBeTruthy(),
      );
      await act(() => vi.advanceTimersByTimeAsync(QUIET_MS));

      // 押していなくても、送っているあいだは動いていることが印で分かる
      await waitFor(() => expect(button.getAttribute("data-busy")).toBe("true"));

      await act(async () => {
        release();
        await vi.advanceTimersByTimeAsync(0);
      });

      await waitFor(() =>
        expect(button.getAttribute("data-busy")).toBe("false"),
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it("git の画面から取り込んでいるあいだも、上のバーの印は回る", async () => {
    // 印は上のバーに一つしかないので、どこから走らせても同じように出る
    let release = () => {};
    await openGitPage((fs) => ({
      ...openRepository(fs),
      pull: () =>
        new Promise((resolve) => {
          release = () => resolve({ status: "up-to-date" });
        }),
    }));

    fireEvent.click(screen.getByRole("button", { name: "URLを指定" }));
    fireEvent.change(screen.getByLabelText("リモートリポジトリ"), {
      target: { value: REMOTE },
    });
    fireEvent.click(screen.getByRole("button", { name: "登録" }));

    const pull = () =>
      screen.getByRole("button", { name: "プル" }) as HTMLButtonElement;
    await waitFor(() => expect(pull().disabled).toBe(false));
    fireEvent.click(pull());

    await waitFor(() =>
      expect(syncButton().getAttribute("data-busy")).toBe("true"),
    );

    release();

    await waitFor(() =>
      expect(syncButton().getAttribute("data-busy")).toBe("false"),
    );
  });
});
