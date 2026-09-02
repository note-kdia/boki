import type { FileMap } from "../ledger/rustledger";
import type { LedgerFs } from "./fs";

/**
 * 台帳の履歴。保存のたびにコミットし、あとから前の状態に戻せるようにする。
 *
 * git に触るのはここだけ。isomorphic-git は保存のときにだけ要るので、
 * 動的 import で取り込む (初期表示のバンドルに入れないため)。
 *
 * 台帳のディレクトリをそのまま作業ツリーとして扱う。追跡するのはそこにある
 * ものすべて (台帳のテキストと `ray.json`) で、選り分けはしない。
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
};

/** コミットに書く名前。台帳から与えられるようにするのは `git_author` を足すとき。 */
const AUTHOR = { name: "ray", email: "ray@localhost" };

export function openRepository(fs: LedgerFs, dir = "/"): Repository {
  const git = async () => {
    await provideBuffer();
    return await import("isomorphic-git");
  };

  /** 初回の保存で作る。既にあるものを init しても壊れない。 */
  let prepared: Promise<void> | undefined;
  const prepare = async () => {
    const { init } = await git();
    prepared ??= init({ fs, dir, defaultBranch: "main" });
    await prepared;
  };

  return {
    async commit(message) {
      await prepare();
      const { add, remove, commit, statusMatrix } = await git();

      const status = await statusMatrix({ fs, dir });
      if (!status.some(isChanged)) return undefined;

      for (const [path, head, workdir] of status) {
        if (workdir === 0) await remove({ fs, dir, filepath: path });
        else if (head !== 1 || workdir !== 1) await add({ fs, dir, filepath: path });
      }

      return await commit({ fs, dir, message, author: AUTHOR });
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
  };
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
