import type { GitAuth, HttpClient } from "isomorphic-git";

import type { FileMap } from "../ledger/rustledger";
import { isNotFound, type LedgerFs } from "./fs";

/**
 * 台帳の git。
 *
 * git に触るのはここだけ。isomorphic-git が保存のときにだけ要るので、
 * 動的 import で取り込む。
 *
 * API は git の操作をそのままの単位で並べる (stage・commit・fetch・merge・
 * push・pull)。それを束ねた boki の振る舞い — 保存したら stage して commit
 * する — は、一段上の `fileStore.ts` が持つ。
 *
 * 台帳のディレクトリをそのまま作業ツリーとして扱う。追跡するのはそこにある
 * ものすべて (台帳のテキストと `boki.json`) で、選り分けはしない。
 */

/**
 * isomorphic-git は node の `Buffer` を使うので、無ければ渡してやる。
 *
 * ブラウザには `Buffer` が無い。node で走るテストには在るので、ここが無いと
 * テストは通ってブラウザだけが落ちる。LightningFS のほうは browser 版に
 * TextEncoder を使う実装があるので、要るのは isomorphic-git のためだけ。
 */
async function provideBuffer(): Promise<void> {
  if ("Buffer" in globalThis) return;
  const { Buffer } = await import("buffer");
  Object.assign(globalThis, { Buffer });
}

/** 一つのコミット。ログの一覧に要る分だけ。 */
export type LedgerCommit = {
  oid: string;
  message: string;
  /** コミットした時刻 (epoch ミリ秒)。 */
  at: number;
};

/** working tree の一つのファイルが、HEAD からどう変わっているか。 */
export type FileChange = {
  path: string;
  kind: "added" | "modified" | "deleted";
};

/** いまの git の様子。画面が見るのはこれだけ。 */
export type GitStatus = {
  /** HEAD と違うファイル。stage したかどうかは分けない。 */
  changes: FileChange[];
  /**
   * 競合マーカーが残っているファイル。取り込みの途中でだけ見る。
   *
   * index の stage ではなくテキストから拾う。正は beancount のテキストで、
   * 直したかどうかもそこに出るため。直せばこの一覧から消える。
   */
  conflicts: string[];
  /** 取り込みの途中なら、相手のコミット (MERGE_HEAD)。 */
  merging: string | undefined;
  /** origin との進み遅れ。まだ一度も fetch していなければ undefined。 */
  tracking: { ahead: number; behind: number } | undefined;
};

/**
 * 相手に断られた。ログインしていないか、期限が切れたか、そのリポジトリを
 * 読み書きする権限が無い。
 */
export type Unauthorized = { status: "unauthorized" };

/**
 * 送った結果。届かなかったことも弾かれたことも、例外ではなく値で返す。文言を
 * 作るのは画面の側。
 */
export type PushOutcome =
  /** 送り先が受け取った。相手が既に持っていたときもここに来る。 */
  | { status: "pushed"; oid: string }
  /** 送り先のほうが進んでいる。先に取り込まないと送れない。 */
  | { status: "rejected" }
  /** 送り先に届かなかった (落ちている・URL が違う・CORS が返らない)。 */
  | { status: "unreachable"; reason: string }
  | Unauthorized;

/** 取ってきた結果。working tree は動かさないので、何を得たかだけ。 */
export type FetchOutcome =
  /** 取れた。`remote` は相手の枝が指すコミット (相手が空なら undefined)。 */
  | { status: "fetched"; remote: string | undefined }
  | { status: "unreachable"; reason: string }
  | Unauthorized;

/** 合わせた結果。 */
export type MergeOutcome =
  /** 合わせるものが無かった (相手が空、または既に持っている)。 */
  | { status: "up-to-date" }
  /** 手元で何も書いていなかったので、相手の履歴をそのまま繋いだ。 */
  | { status: "fast-forwarded"; oid: string }
  /** 分岐していたので 3-way で合わせ、merge のコミットを作った。 */
  | { status: "merged"; oid: string }
  /**
   * 合わせられない行があった。競合マーカーの入ったテキストが working tree に
   * 置いてあるので、直して保存すると merge のコミットになる。
   */
  | { status: "conflicted"; paths: string[] }
  /** 相手の履歴が、この台帳とは繋がっていない (共通の祖先が無い)。 */
  | { status: "unrelated" }
  /**
   * 履歴の分かれ方が入り組んでいて、合わせられない。
   *
   * 二台が互いの取り込みをしあうと、共通の祖先が二つ以上できる (criss-cross)。
   * git の既定 (recursive) はその祖先どうしを先に合わせるが、isomorphic-git は
   * 祖先がちょうど一つの場合しか扱えない。
   */
  | { status: "unsupported" }
  /**
   * 前の取り込みがまだ終わっていない。git も同じところで断る
   * (`You have not concluded your merge`)。直して保存するか、やめるかの二つ。
   */
  | { status: "unfinished-merge" };

/** 引いてきた結果。 */
export type CloneOutcome =
  /** 相手の履歴も working tree も、まるごと手元に来た。 */
  | { status: "cloned" }
  /** 相手に枝が無かった。台帳として開けるものが来ていない。 */
  | { status: "empty" }
  | { status: "unreachable"; reason: string }
  | Unauthorized;

/** 取り込みの結果。fetch して merge するので、両方の失敗が来る。 */
export type PullOutcome =
  | MergeOutcome
  | { status: "unreachable"; reason: string }
  | Unauthorized;

export type Repository = {
  /** いまの様子。画面を描くのに要るものを一度に返す。 */
  status(): Promise<GitStatus>;
  /**
   * stage する。パスを渡さなければ、変わったものすべて (`git add -A`)。
   * 消えたファイルは index からも外す。
   */
  stage(paths?: readonly string[]): Promise<void>;
  /**
   * stage したものをコミットする。何も stage されていなければ何もしない
   * (Ctrl+S を続けて押してもログは伸びない)。ただし取り込みの途中なら、
   * 中身が同じでも締めくくる (親が二つのコミットになる)。
   */
  commit(message: string): Promise<string | undefined>;
  /**
   * コミットができたら呼び出す関数を登録する関数。返り値は登録を解除する関数。
   *
   * 保存 (`fileStore`)・画面の Commit・取り込みのどれでコミットができても、
   * ここから知らせる。知らせを受けた側が何をするか (進み遅れを数え直す、送る)
   * は上の層が決め、この関数から上の層を呼び返すことはしない。
   */
  onCommitted(listener: (oid: string) => void): () => void;
  /** そのファイルの変更を捨て、HEAD の中身に戻す。 */
  discard(path: string): Promise<void>;
  /** 新しいものから順に。 */
  log(options?: { limit?: number }): Promise<LedgerCommit[]>;
  /** ある時点の台帳を丸ごと取り出す。復元と、ログの突き合わせに使う。 */
  readLedger(oid: string): Promise<FileMap>;
  /** 送り先の URL。まだ決めていなければ undefined。 */
  getRemote(): Promise<string | undefined>;
  /** 送り先を決める。`.git/config` に書く。 */
  setRemote(url: string): Promise<void>;
  /**
   * 空の保存領域に、リモートの台帳をまるごと引いてくる。
   * 送り先も一緒に覚える (`origin`)。
   */
  clone(url: string): Promise<CloneOutcome>;
  /** 相手の枝を取ってくるだけ。working tree も HEAD も動かさない。 */
  fetch(): Promise<FetchOutcome>;
  /**
   * 取ってきた枝を、いまの枝に合わせる。既定は `origin/<いまの枝>`。
   * 合わせられない行は、競合マーカーのままテキストに残す。
   */
  merge(ref?: string): Promise<MergeOutcome>;
  /** 取り込みをやめ、合わせる前に戻す (`git merge --abort`)。 */
  mergeAbort(): Promise<void>;
  /** fetch して merge する。取り込みの途中なら、git と同じく fetch もしない。 */
  pull(): Promise<PullOutcome>;
  /**
   * いまの履歴を送り先に送る。早送りできるときだけ送り、分岐していたら
   * `rejected` を返す (相手の履歴を書き換えない)。
   */
  push(): Promise<PushOutcome>;
};

/** コミットに書く名前。台帳から与えられるようにするのは `git_author` を足すとき。 */
const AUTHOR = { name: "boki", email: "boki@localhost" };

/** 履歴の枝。boki は一本しか作らない。 */
const BRANCH = "main";

/** 送り先の呼び名。boki は一つしか持たない。 */
const REMOTE = "origin";

/** 競合したときに git が入れる印。テキストから競合を見つけるのに使う。 */
const CONFLICT_MARKER = "<<<<<<<";

export type RepositoryOptions = {
  /**
   * HTTP クライアント。既定はブラウザの fetch を使うもので、送るときにだけ
   * 読み込む。テストからは、届かないクライアントや偽の送り先を差し込む。
   */
  openHttp?: () => Promise<HttpClient>;
  /**
   * 相手が認証を求めたときに、その URL に渡すもの。渡すものが無ければ
   * undefined。既定では何も渡さない。
   */
  credentials?: (url: string) => Promise<GitAuth | undefined>;
};

/** ブラウザの fetch で話す HTTP の口。isomorphic-git に同梱のもの。 */
async function loadHttp(): Promise<HttpClient> {
  return (await import("isomorphic-git/http/web")).default;
}

export function openRepository(
  fs: LedgerFs,
  dir = "/",
  {
    openHttp = loadHttp,
    credentials = () => Promise.resolve(undefined),
  }: RepositoryOptions = {},
): Repository {
  const git = async () => {
    await provideBuffer();
    return await import("isomorphic-git");
  };

  /**
   * 一度のやり取りで使う認証。`used` は、認証情報を渡したかどうか。
   *
   * 渡すものが無ければ何も返さず、isomorphic-git は 401 のまま終える。
   */
  const authenticate = () => {
    const auth = {
      used: false,
      onAuth: async (url: string): Promise<GitAuth | void> => {
        const found = await credentials(url);
        auth.used = found !== undefined;
        return found;
      },
    };
    return auth;
  };

  /** 働く木の中のパスを、fs のパスにする。 */
  const at = (path: string) => `${dir === "/" ? "" : dir}/${path}`;

  /**
   * 途中の merge の相手。競合したまま置いてあるときだけ在る。
   *
   * git 自身が同じ名前で同じことをする。isomorphic-git は書かないので boki が
   * 書き、次のコミットで両方の親を繋いでから消す。これが無いと、競合を直して
   * 保存しても相手の履歴が親に入らず、いつまでも push が弾かれる。
   */
  const mergeHead = at(".git/MERGE_HEAD");

  const readMergeHead = async (): Promise<string | undefined> => {
    try {
      return (await fs.promises.readFile(mergeHead, "utf8")).trim();
    } catch (error) {
      if (isNotFound(error)) return undefined;
      throw error;
    }
  };

  /** コミットができたことを聞いている人たち。 */
  const listeners = new Set<(oid: string) => void>();
  const announce = (oid: string) => {
    for (const listener of listeners) listener(oid);
  };

  /** 初回の保存で作る。既にあるものを init しても壊れない。 */
  let prepared: Promise<void> | undefined;
  const prepare = async () => {
    const { init } = await git();
    prepared ??= init({ fs, dir, defaultBranch: BRANCH });
    await prepared;
  };

  /** いまの枝。HEAD がまだどこも指していなければ既定の名前。 */
  const branchName = async (): Promise<string> => {
    const { currentBranch } = await git();
    const branch = await currentBranch({ fs, dir });
    return typeof branch === "string" ? branch : BRANCH;
  };

  const trackingRef = async () => `refs/remotes/${REMOTE}/${await branchName()}`;

  /** 在れば oid、無ければ undefined。まだ何も指していない ref のため。 */
  const resolve = async (ref: string): Promise<string | undefined> => {
    const { resolveRef } = await git();
    return await resolveRef({ fs, dir, ref }).catch(() => undefined);
  };

  /** その ref から辿れるコミットの oid。 */
  const reachable = async (ref: string): Promise<string[]> => {
    const { log } = await git();
    const entries = await log({ fs, dir, ref }).catch(() => []);
    return entries.map(({ oid }) => oid);
  };

  /** 競合マーカーが残っているファイル。 */
  const marked = async (rows: StatusRow[]): Promise<string[]> => {
    const found: string[] = [];

    for (const [path, , workdir] of rows) {
      if (workdir === 0) continue;
      const text = await fs.promises
        .readFile(at(path), "utf8")
        .catch(() => "");
      if (text.includes(CONFLICT_MARKER)) found.push(path);
    }

    return found;
  };

  /** origin との進み遅れ。数えるのはコミットの数で、git の ↑↓ と同じ。 */
  const tracking = async (): Promise<GitStatus["tracking"]> => {
    const branch = await branchName();
    const theirs = await trackingRef();
    if ((await resolve(theirs)) === undefined) return undefined;
    if ((await resolve(branch)) === undefined) return undefined;

    const [ours, them] = await Promise.all([
      reachable(branch),
      reachable(theirs),
    ]);
    const theirSet = new Set(them);
    const ourSet = new Set(ours);

    return {
      ahead: ours.filter((oid) => !theirSet.has(oid)).length,
      behind: them.filter((oid) => !ourSet.has(oid)).length,
    };
  };

  const fetchRemote: Repository["fetch"] = async () => {
    await prepare();
    const { fetch } = await git();
    const ref = await branchName();
    const auth = authenticate();

    try {
      await fetch({
        fs,
        http: await openHttp(),
        onAuth: auth.onAuth,
        dir,
        remote: REMOTE,
        ref,
        singleBranch: true,
      });
    } catch (error) {
      return describeReachFailure(error, auth.used);
    }

    return { status: "fetched", remote: await resolve(await trackingRef()) };
  };

  const mergeInto: Repository["merge"] = async (ref) => {
    await prepare();
    const { checkout, findMergeBase, merge, resolveRef } = await git();

    // 前の取り込みが終わっていないうちは動かさない。git と同じ
    if ((await readMergeHead()) !== undefined) {
      return { status: "unfinished-merge" };
    }

    const branch = await branchName();
    const theirs = ref ?? (await trackingRef());
    const theirOid = await resolve(theirs);
    // 相手にまだ枝が無い (誰も push していない)
    if (theirOid === undefined) return { status: "up-to-date" };

    // 祖先がちょうど一つでなければ、この先へは進めない。無ければ系統違いで、
    // 二つ以上なら入り組んだ分かれ方 (criss-cross)。どちらも手前で止める
    const ourOid = await resolveRef({ fs, dir, ref: branch });
    const base = await findMergeBase({ fs, dir, oids: [ourOid, theirOid] });
    if (base.length === 0) return { status: "unrelated" };
    if (base.length > 1) return { status: "unsupported" };

    try {
      const result = await merge({
        fs,
        dir,
        ours: branch,
        theirs,
        author: AUTHOR,
        message: `merge ${theirs}`,
        // 競合しても中断せず、マーカーの入ったテキストを working tree に残す
        abortOnConflict: false,
      });
      if (result.alreadyMerged === true) return { status: "up-to-date" };

      // merge が ref と index までしか動かさないので、working tree は
      // ここで揃える
      await checkout({ fs, dir, ref: branch, force: true });
      const oid = await resolveRef({ fs, dir, ref: branch });
      return result.fastForward === true
        ? { status: "fast-forwarded", oid }
        : { status: "merged", oid };
    } catch (error) {
      if (codeOf(error) !== "MergeConflictError") throw error;
      await fs.promises.writeFile(mergeHead, `${theirOid}\n`, "utf8");
      return { status: "conflicted", paths: conflictedPaths(error) };
    }
  };

  const operations: Repository = {
    async status() {
      await prepare();
      const { statusMatrix } = await git();

      const rows = await statusMatrix({ fs, dir });
      const merging = await readMergeHead();

      return {
        changes: rows.filter(isChanged).map(toChange),
        // 競合の印は、取り込みの途中でしか意味を持たない
        conflicts: merging === undefined ? [] : await marked(rows),
        merging,
        tracking: await tracking(),
      };
    },

    async stage(paths) {
      await prepare();
      const { add, remove, statusMatrix } = await git();

      const rows = await statusMatrix({ fs, dir });
      const targets =
        paths === undefined
          ? rows.filter(isChanged)
          : rows.filter(([path]) => paths.includes(path));

      for (const [path, , workdir] of targets) {
        if (workdir === 0) await remove({ fs, dir, filepath: path });
        else await add({ fs, dir, filepath: path });
      }
    },

    async commit(message) {
      await prepare();
      const { commit, resolveRef, statusMatrix } = await git();

      const merging = await readMergeHead();
      const rows = await statusMatrix({ fs, dir });
      if (!rows.some(isStaged) && merging === undefined) return undefined;

      // 途中の merge を締めくくるコミットは、相手の履歴も親に持つ
      const parent =
        merging === undefined
          ? undefined
          : [await resolveRef({ fs, dir, ref: "HEAD" }), merging];
      const oid = await commit({ fs, dir, message, author: AUTHOR, parent });
      if (merging !== undefined) await fs.promises.unlink(mergeHead);
      announce(oid);
      return oid;
    },

    onCommitted(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },

    async discard(path) {
      await prepare();
      const { checkout } = await git();

      try {
        await checkout({ fs, dir, ref: "HEAD", filepaths: [path], force: true });
      } catch (error) {
        // HEAD に無いファイル (足したばかり) は、捨てるとは消すこと
        if (codeOf(error) !== "NotFoundError") throw error;
        await fs.promises.unlink(at(path));
      }
    },

    async log({ limit } = {}) {
      await prepare();
      const { log } = await git();

      // 一度もコミットしていなければ、ログはまだ無い (HEAD が指す先が無い)
      const entries = await log({ fs, dir, depth: limit }).catch(() => []);
      return entries.map(({ oid, commit }) => ({
        oid,
        message: commit.message.trim(),
        at: commit.author.timestamp * 1000,
      }));
    },

    async readLedger(oid) {
      const { readBlob, readCommit, readTree } = await git();
      const decoder = new TextDecoder();

      const collect = async (treeOid: string, prefix: string) => {
        const { tree } = await readTree({ fs, dir, oid: treeOid });
        const files: FileMap = {};

        for (const entry of tree) {
          const path = `${prefix}${entry.path}`;
          if (entry.type === "tree") {
            Object.assign(files, await collect(entry.oid, `${path}/`));
          } else {
            const { blob } = await readBlob({ fs, dir, oid: entry.oid });
            files[path] = decoder.decode(blob);
          }
        }

        return files;
      };

      const { commit } = await readCommit({ fs, dir, oid });
      return await collect(commit.tree, "");
    },

    async getRemote() {
      await prepare();
      const { getConfig } = await git();

      const url: unknown = await getConfig({
        fs,
        dir,
        path: `remote.${REMOTE}.url`,
      });
      return typeof url === "string" && url !== "" ? url : undefined;
    },

    async setRemote(url) {
      await prepare();
      const { addRemote } = await git();
      // 既にあれば差し替える。送り先は一つしか持たない
      await addRemote({ fs, dir, remote: REMOTE, url, force: true });
    },

    async clone(url) {
      // ここでは prepare() を呼ばない。clone は自分で init するし、
      // 空の場所に引いてくるものだから
      const { clone } = await git();
      const auth = authenticate();

      try {
        await clone({
          fs,
          http: await openHttp(),
          onAuth: auth.onAuth,
          dir,
          url,
          remote: REMOTE,
          singleBranch: true,
        });
      } catch (error) {
        // 相手に枝が一つも無いと、取り出す先が決まらずに終わる
        if (codeOf(error) === "NotFoundError") return { status: "empty" };
        return describeReachFailure(error, auth.used);
      }

      return { status: "cloned" };
    },

    fetch: fetchRemote,
    merge: mergeInto,

    async mergeAbort() {
      await prepare();
      const { abortMerge } = await git();

      if ((await readMergeHead()) === undefined) return;
      // 競合したファイルを HEAD の中身に戻す。MERGE_HEAD は boki が書いたもの
      // なので、isomorphic-git は消さない
      await abortMerge({ fs, dir });
      await fs.promises.unlink(mergeHead);
    },

    async pull() {
      await prepare();
      // 取り込みの途中なら、fetch もしないで断る。git と同じ
      if ((await readMergeHead()) !== undefined) {
        return { status: "unfinished-merge" };
      }

      const fetched = await fetchRemote();
      if (fetched.status !== "fetched") return fetched;
      return await mergeInto();
    },

    async push() {
      await prepare();
      const { push, resolveRef } = await git();

      const ref = await branchName();
      const oid = await resolveRef({ fs, dir, ref });
      const auth = authenticate();

      try {
        await push({
          fs,
          http: await openHttp(),
          onAuth: auth.onAuth,
          dir,
          remote: REMOTE,
          ref,
        });
        return { status: "pushed", oid };
      } catch (error) {
        return describePushFailure(error, auth.used);
      }
    },
  };

  return oneAtATime(operations, () => fs.promises.flush());
}

/**
 * 書き換える操作を一列に並べる。
 *
 * isomorphic-git は index も working tree も同じ fs の上で書き換えるので、
 * 二つが重なると互いの途中を書き換えてしまう。利用者が押した操作 (取り込み・
 * 復元) と自動の送信が重なりうるので、書き換える操作を入口で一列に
 * 並べる。待たせるのは同じ台帳への次の書き換えだけで、順は来た順。前の操作が
 * 失敗しても列は止めない。
 *
 * 読むだけの操作 (status・log・readLedger・getRemote) は列に並ばせず、すぐに
 * 実行する。書き換えの途中の状態を読むことはあるが、そのときは書き換えが済んだところで
 * 画面が読み直す。git 自身も、index.lock で止めるのは書くほうだけにしている。
 *
 * 並べたものの中では、もとの操作どうしを直に呼ぶ (`pull` の中の fetch と
 * merge)。ここを通ると自分の番を待つことになり、その場で止まってしまう。
 *
 * 書き換えたものは、済んだと返す前に `persist` で保存し終える。返した直後に
 * 閉じられても残るようにするため。
 */
function oneAtATime(
  repo: Repository,
  persist: () => Promise<void>,
): Repository {
  let queue: Promise<unknown> = Promise.resolve();

  const run = <T>(work: () => Promise<T>): Promise<T> => {
    const persisted = async () => {
      const result = await work();
      await persist();
      return result;
    };
    const next = queue.then(persisted, persisted);
    queue = next.catch(() => undefined);
    return next;
  };

  return {
    ...repo,
    stage: (paths) => run(() => repo.stage(paths)),
    commit: (message) => run(() => repo.commit(message)),
    discard: (path) => run(() => repo.discard(path)),
    setRemote: (url) => run(() => repo.setRemote(url)),
    clone: (url) => run(() => repo.clone(url)),
    fetch: () => run(() => repo.fetch()),
    merge: (ref) => run(() => repo.merge(ref)),
    mergeAbort: () => run(() => repo.mergeAbort()),
    pull: () => run(() => repo.pull()),
    push: () => run(() => repo.push()),
  };
}

/** `statusMatrix` の一行。[パス, HEAD, 作業ツリー, index]。 */
type StatusRow = [string, number, number, number];

/**
 * 前のコミットから変わった行か。
 *
 * HEAD と作業ツリーがどちらも 1 なら中身が同じ、どちらも 0 ならどちらにも無い。
 */
function isChanged([, head, workdir]: StatusRow): boolean {
  return !(head === 1 && workdir === 1) && !(head === 0 && workdir === 0);
}

/** stage されて、HEAD と違うものになっている行か。 */
function isStaged([, head, , index]: StatusRow): boolean {
  return !(head === 1 && index === 1) && !(head === 0 && index === 0);
}

function toChange([path, head, workdir]: StatusRow): FileChange {
  if (head === 0) return { path, kind: "added" };
  if (workdir === 0) return { path, kind: "deleted" };
  return { path, kind: "modified" };
}

/**
 * 送れなかった理由を、画面が扱える形に読み替える。
 *
 * 名前の付いた失敗だけを値にし、それ以外はそのまま投げる。
 */
function describePushFailure(
  error: unknown,
  authenticated: boolean,
): PushOutcome {
  const code = codeOf(error);

  // 送り先が先に進んでいる。手元で気づいたとき (PushRejectedError) と、
  // 送ってみて相手に断られたとき (GitPushError) の両方がある
  if (code === "PushRejectedError" || code === "GitPushError") {
    return { status: "rejected" };
  }

  // 相手が、こちらの知らないコミットを持っている。共通の祖先を探す途中で
  // その object を引けずに終わるので、oid を見せずに分岐として扱う
  if (code === "NotFoundError" && isOid(whatOf(error))) {
    return { status: "rejected" };
  }

  return describeReachFailure(error, authenticated);
}

/** 相手に届かなかったことだけを値にする。それ以外はそのまま投げる。 */
function describeReachFailure(
  error: unknown,
  authenticated: boolean,
): { status: "unreachable"; reason: string } | Unauthorized {
  const code = codeOf(error);

  // GitHub は、認証は通っても権限の無いリポジトリを「無い」(404) と答える
  const status = code === "HttpError" ? statusOf(error) : undefined;
  if (status === 401 || status === 403 || (status === 404 && authenticated)) {
    return { status: "unauthorized" };
  }

  // HttpError は 2xx 以外の応答、SmartHttpError は git ではないものが応えた
  // とき (URL の打ち間違い)、TypeError は fetch 自体が通らなかったとき
  // (相手が落ちている、CORS のヘッダが返らない)
  if (
    code === "HttpError" ||
    code === "SmartHttpError" ||
    error instanceof TypeError
  ) {
    return { status: "unreachable", reason: messageOf(error) };
  }

  throw error;
}

function statusOf(error: unknown): number | undefined {
  if (typeof error !== "object" || error === null) return undefined;
  const { data } = error as { data?: { statusCode?: unknown } };
  return typeof data?.statusCode === "number" ? data.statusCode : undefined;
}

/** 競合したファイル。`MergeConflictError` が持っている。 */
function conflictedPaths(error: unknown): string[] {
  if (typeof error !== "object" || error === null) return [];
  const { data } = error as { data?: { filepaths?: unknown } };
  return Array.isArray(data?.filepaths)
    ? data.filepaths.filter((path): path is string => typeof path === "string")
    : [];
}

/** `NotFoundError` が引けなかったもの。object の oid か、ref の名前が入る。 */
function whatOf(error: unknown): string | undefined {
  if (typeof error !== "object" || error === null) return undefined;
  const { data } = error as { data?: { what?: unknown } };
  return typeof data?.what === "string" ? data.what : undefined;
}

function isOid(what: string | undefined): boolean {
  return what !== undefined && /^[0-9a-f]{40}$/.test(what);
}

function codeOf(error: unknown): string | undefined {
  if (typeof error !== "object" || error === null) return undefined;
  const { code } = error as { code?: unknown };
  return typeof code === "string" ? code : undefined;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
