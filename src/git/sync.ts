import type { PullOutcome, PushOutcome } from "../storage/repository";

/**
 * 取り込んでから送る、をひとまとめにしたもの。
 *
 * 手元と送り先を揃えるのに要るのはこの二つで、順も決まっている (先に取り込ま
 * ないと、分岐したまま送って断られる)。押す側がその順を覚えなくて済むように、
 * ここで束ねる。
 *
 * 取り込みが済まなかったときは送らない。競合はまず直すものだし、届かなかった
 * のなら送るほうも届かない。二つ目の失敗を重ねて見せても、することは増えない。
 */

export type SyncOutcome = {
  pull: PullOutcome;
  /** 取り込みが済まなかったときは無い。 */
  push?: PushOutcome;
};

/** 同期に要る操作。台帳の口 (`git`) をそのまま渡せる形にしてある。 */
export type SyncGit = {
  pull(): Promise<PullOutcome>;
  push(): Promise<PushOutcome>;
};

export async function sync(git: SyncGit): Promise<SyncOutcome> {
  const pull = await git.pull();
  if (!settledPull(pull)) return { pull };
  return { pull, push: await git.push() };
}

/** 取り込みが済んだか。競合など、こちらの手が要るものは済んでいない。 */
export function settledPull(outcome: PullOutcome): boolean {
  return (
    outcome.status === "up-to-date" ||
    outcome.status === "fast-forwarded" ||
    outcome.status === "merged"
  );
}

/** 同期が済んだか。送るところまで届いたときだけ。 */
export function settledSync(outcome: SyncOutcome): boolean {
  return outcome.push?.status === "pushed";
}
