import type { HttpClient } from "isomorphic-git";

import type { FileMap } from "../ledger/rustledger";
import { isNotFound, type LedgerFs } from "./fs";

/**
 * 台帳の履歴。保存のたびにコミットし、あとから前の状態に戻せるようにする。
 *
 * git に触るのはここだけ。isomorphic-git は保存のときにだけ要るので、
 * 動的 import で取り込む (初期表示のバンドルに入れないため)。
 *
 * 台帳のディレクトリをそのまま作業ツリーとして扱う。追跡するのはそこにある
 * ものすべて (台帳のテキストと `ray.json`) で、選り分けはしない。
 *
 * 送り先 (リモート) もここが持つ。push は commit と同じ working tree と HEAD を
 * 動かすので、分けると git の状態を二箇所から触ることになる。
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

/** 一つのコミット。履歴の一覧に要る分だけ。 */
export type LedgerCommit = {
  oid: string;
  message: string;
  /** コミットした時刻 (epoch ミリ秒)。 */
  at: number;
};

/**
 * 送った結果。届かなかったことも弾かれたことも普通に起きるので、例外ではなく
 * 値で返す。文言を作るのは画面の側。
 */
export type PushOutcome =
  /** 送り先が受け取った。相手が既に持っていたときもここに来る。 */
  | { status: "pushed"; oid: string }
  /** 送り先のほうが進んでいる。先に取り込まないと送れない。 */
  | { status: "rejected" }
  /** 送り先に届かなかった (落ちている・URL が違う・CORS が返らない)。 */
  | { status: "unreachable"; reason: string };

/**
 * 取り込んだ結果。競合もネットワークの失敗も普通に起きるので、例外ではなく
 * 値で返す。文言を作るのは画面の側。
 */
export type PullOutcome =
  /** 取り込むものが無かった (相手が空、または既に持っている)。 */
  | { status: "up-to-date" }
  /** 手元に何も無かったので、相手の履歴をそのまま繋いだ。 */
  | { status: "fast-forwarded"; oid: string }
  /** 分岐していたので 3-way で合わせ、merge のコミットを作った。 */
  | { status: "merged"; oid: string }
  /**
   * 合わせられない行があった。競合マーカーの入ったテキストが working tree に
   * 置いてあるので、エディタで直して保存すると merge のコミットになる。
   */
  | { status: "conflicted"; paths: string[] }
  /** 相手の履歴が、この台帳とは繋がっていない (共通の祖先が無い)。 */
  | { status: "unrelated" }
  /** 送り先に届かなかった。 */
  | { status: "unreachable"; reason: string };

export type Repository = {
  /**
   * いまの台帳をコミットする。前と変わっていなければ何もしない
   * (Ctrl+S を続けて押しても履歴は伸びない)。
   */
  commit(message: string): Promise<string | undefined>;
  /** 新しいものから順に。 */
  log(options?: { limit?: number }): Promise<LedgerCommit[]>;
  /** ある時点の台帳を丸ごと取り出す。復元と、履歴の突き合わせに使う。 */
  readLedger(oid: string): Promise<FileMap>;
  /** 送り先の URL。まだ決めていなければ undefined。 */
  getRemote(): Promise<string | undefined>;
  /** 送り先を決める。`.git/config` に書くので、台帳と一緒には運ばれない。 */
  setRemote(url: string): Promise<void>;
  /**
   * いまの履歴を送り先に送る。早送りできるときだけ送り、分岐していたら
   * `rejected` を返す (相手の履歴を書き換えない)。
   */
  push(): Promise<PushOutcome>;
  /**
   * 送り先の履歴を取り込む。早送りできるならそのまま繋ぎ、分岐していたら
   * 3-way で合わせる。合わせられない行は、競合マーカーのままテキストに残す。
   */
  pull(): Promise<PullOutcome>;
};

/** コミットに書く名前。台帳から与えられるようにするのは `git_author` を足すとき。 */
const AUTHOR = { name: "ray", email: "ray@localhost" };

/** 履歴の枝。ray は一本しか作らない。 */
const BRANCH = "main";

/** 送り先の呼び名。ray は一つしか持たない。 */
const REMOTE = "origin";

export type RepositoryOptions = {
  /**
   * HTTP の口。既定はブラウザの fetch を使うもので、送るときにだけ読み込む。
   * テストからは、届かない口や偽の送り先を差し込む。
   */
  openHttp?: () => Promise<HttpClient>;
};

/** ブラウザの fetch で話す HTTP の口。isomorphic-git に同梱のもの。 */
async function loadHttp(): Promise<HttpClient> {
  return (await import("isomorphic-git/http/web")).default;
}

export function openRepository(
  fs: LedgerFs,
  dir = "/",
  { openHttp = loadHttp }: RepositoryOptions = {},
): Repository {
  const git = async () => {
    await provideBuffer();
    return await import("isomorphic-git");
  };

  /**
   * 途中の merge の相手。競合したまま置いてあるときだけ在る。
   *
   * git 自身が同じ名前で同じことをする。isomorphic-git は書かないので ray が
   * 書き、次のコミットで両方の親を繋いでから消す。これが無いと、競合を直して
   * 保存しても相手の履歴が親に入らず、いつまでも push が弾かれる。
   */
  const mergeHead = `${dir === "/" ? "" : dir}/.git/MERGE_HEAD`;

  const readMergeHead = async (): Promise<string | undefined> => {
    try {
      return (await fs.promises.readFile(mergeHead, "utf8")).trim();
    } catch (error) {
      if (isNotFound(error)) return undefined;
      throw error;
    }
  };

  /** 初回の保存で作る。既にあるものを init しても壊れない。 */
  let prepared: Promise<void> | undefined;
  const prepare = async () => {
    const { init } = await git();
    prepared ??= init({ fs, dir, defaultBranch: BRANCH });
    await prepared;
  };

  return {
    async commit(message) {
      await prepare();
      const { add, remove, commit, resolveRef, statusMatrix } = await git();

      const merging = await readMergeHead();
      const status = await statusMatrix({ fs, dir });
      // 中身が同じでも、途中の merge は締めくくる (親が二つのコミットになる)
      if (!status.some(isChanged) && merging === undefined) return undefined;

      for (const [path, head, workdir] of status) {
        if (workdir === 0) await remove({ fs, dir, filepath: path });
        else if (head !== 1 || workdir !== 1) await add({ fs, dir, filepath: path });
      }

      const parent =
        merging === undefined
          ? undefined
          : [await resolveRef({ fs, dir, ref: "HEAD" }), merging];
      const oid = await commit({ fs, dir, message, author: AUTHOR, parent });
      if (merging !== undefined) await fs.promises.unlink(mergeHead);
      return oid;
    },

    async log({ limit } = {}) {
      await prepare();
      const { log } = await git();

      // 一度もコミットしていなければ、履歴はまだ無い (HEAD が指す先が無い)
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

    async push() {
      await prepare();
      const { currentBranch, push, resolveRef } = await git();

      const branch = await currentBranch({ fs, dir });
      const ref = typeof branch === "string" ? branch : BRANCH;
      const oid = await resolveRef({ fs, dir, ref });

      try {
        await push({ fs, http: await openHttp(), dir, remote: REMOTE, ref });
        return { status: "pushed", oid };
      } catch (error) {
        return describePushFailure(error);
      }
    },

    async pull() {
      await prepare();
      const {
        checkout,
        currentBranch,
        fetch,
        findMergeBase,
        merge,
        resolveRef,
      } = await git();

      const branch = await currentBranch({ fs, dir });
      const ref = typeof branch === "string" ? branch : BRANCH;

      try {
        await fetch({
          fs,
          http: await openHttp(),
          dir,
          remote: REMOTE,
          ref,
          singleBranch: true,
        });
      } catch (error) {
        return describeReachFailure(error);
      }

      const theirs = `refs/remotes/${REMOTE}/${ref}`;
      const theirOid = await resolveRef({ fs, dir, ref: theirs }).catch(
        // 相手にまだ枝が無い (誰も push していない)
        () => undefined,
      );
      if (theirOid === undefined) return { status: "up-to-date" };

      // 共通の祖先が無い履歴は、繋いでも台帳にならない。手前で止める
      const ourOid = await resolveRef({ fs, dir, ref });
      const base = await findMergeBase({ fs, dir, oids: [ourOid, theirOid] });
      if (base.length === 0) return { status: "unrelated" };

      try {
        const result = await merge({
          fs,
          dir,
          ours: ref,
          theirs,
          author: AUTHOR,
          message: `merge ${REMOTE}/${ref}`,
          // 競合しても中断せず、マーカーの入ったテキストを working tree に残す
          abortOnConflict: false,
        });
        if (result.alreadyMerged === true) return { status: "up-to-date" };

        // merge は ref と index までしか動かさないので、働く木は自分で揃える
        await checkout({ fs, dir, ref, force: true });
        const oid = await resolveRef({ fs, dir, ref });
        return result.fastForward === true
          ? { status: "fast-forwarded", oid }
          : { status: "merged", oid };
      } catch (error) {
        if (codeOf(error) !== "MergeConflictError") throw error;
        await fs.promises.writeFile(mergeHead, `${theirOid}\n`, "utf8");
        return { status: "conflicted", paths: conflictedPaths(error) };
      }
    },
  };
}

/** 競合したファイル。`MergeConflictError` が持っている。 */
function conflictedPaths(error: unknown): string[] {
  if (typeof error !== "object" || error === null) return [];
  const { data } = error as { data?: { filepaths?: unknown } };
  return Array.isArray(data?.filepaths)
    ? data.filepaths.filter((path): path is string => typeof path === "string")
    : [];
}

/** 相手に届かなかったことだけを値にする。それ以外はそのまま投げる。 */
function describeReachFailure(error: unknown): PullOutcome {
  const code = codeOf(error);
  if (
    code === "HttpError" ||
    code === "SmartHttpError" ||
    error instanceof TypeError
  ) {
    return { status: "unreachable", reason: messageOf(error) };
  }
  throw error;
}

/**
 * 送れなかった理由を、画面が扱える形に読み替える。
 *
 * 名前の付いた失敗だけを値にし、それ以外はそのまま投げる。台帳の誤りを例外に
 * しないのと同じ切り分けで、こちらが解せない失敗を握りつぶさないため。
 */
function describePushFailure(error: unknown): PushOutcome {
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

/**
 * 前のコミットから変わった行か。
 *
 * `statusMatrix` の行は [パス, HEAD, 作業ツリー, インデックス] で、HEAD と
 * 作業ツリーがどちらも 1 なら中身が同じ、どちらも 0 ならどちらにも無い。
 */
function isChanged([, head, workdir]: [string, number, number, number]): boolean {
  return !(head === 1 && workdir === 1) && !(head === 0 && workdir === 0);
}
