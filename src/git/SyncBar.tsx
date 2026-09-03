import { useEffect, useState } from "react";

import { useLedger } from "../ledger/ledgerContext";
import type { PullOutcome, PushOutcome } from "../storage/repository";
import { useMessages } from "../ui/useMessages";
import { pulled, pushed } from "./outcomes";

/**
 * 上のバーの右側に置く、リモートと同期するためのボタン。
 *
 * git の画面まで行かなくても、どの画面からでも pull と push ができる。
 * 結果は git の画面と同じ一文で、ボタンの左にそのまま出す。リモートを
 * 登録するのは git の画面なので、ここには置かない。
 *
 * 済んだという知らせは少し出してから消す。読めば用は済むし、次に押すまで
 * 残っていると、いま押した結果なのか前のものなのか分からなくなる。手が要る
 * 知らせ (競合・リモートが先・届かない) と失敗は、消さずに残す。
 */

/** 済んだ知らせを出しておく長さ。 */
const SETTLED_MS = 3000;

export function SyncBar() {
  const { state, git } = useLedger();
  const m = useMessages();
  // 動かしている操作。pull と push を同時には走らせない。
  const [busy, setBusy] = useState<"pull" | "push" | undefined>(undefined);
  // 結果の一文と、それが手を要さない (済んだ) ものかどうか
  const [notice, setNotice] = useState<
    { text: string; settled: boolean } | undefined
  >(undefined);
  const [failure, setFailure] = useState<string | undefined>(undefined);

  // 済んだ知らせは、しばらく出してから引っ込める
  useEffect(() => {
    if (notice === undefined || !notice.settled) return;
    const timer = setTimeout(() => setNotice(undefined), SETTLED_MS);
    return () => clearTimeout(timer);
  }, [notice]);

  const linked = git.remote !== undefined;
  const idle = busy === undefined;
  const ready = state.status === "ready";

  const run = <T,>(
    name: "pull" | "push",
    operation: () => Promise<T>,
    say: (outcome: T) => string,
    done: (outcome: T) => boolean,
  ) => {
    setBusy(name);
    setNotice(undefined);
    setFailure(undefined);
    operation()
      .then((outcome) =>
        setNotice({ text: say(outcome), settled: done(outcome) }),
      )
      .catch((error: unknown) => setFailure(describe(error)))
      .finally(() => setBusy(undefined));
  };

  return (
    <div className="sync-bar">
      {failure !== undefined ? (
        <p className="sync-result error" title={failure}>
          {failure}
        </p>
      ) : (
        notice !== undefined && (
          <p className="sync-result" title={notice.text}>
            {notice.text}
          </p>
        )
      )}
      <button
        type="button"
        // リモートが無いうちは押せない。何が足りないかは吹き出しで伝える
        title={linked ? undefined : m.git.noRemote}
        onClick={() =>
          run("pull", () => git.pull(), (o) => pulled(o, m), settledPull)
        }
        disabled={!ready || !linked || !idle}
      >
        {busy === "pull" ? m.git.pulling : m.git.pull}
      </button>
      <button
        type="button"
        title={linked ? undefined : m.git.noRemote}
        onClick={() =>
          run("push", () => git.push(), (o) => pushed(o, m), settledPush)
        }
        disabled={!ready || !linked || !idle}
      >
        {busy === "push" ? m.git.pushing : m.git.push}
      </button>
    </div>
  );
}

/** 取り込みが済んだか。競合など、こちらの手が要るものは済んでいない。 */
function settledPull(outcome: PullOutcome): boolean {
  return (
    outcome.status === "up-to-date" ||
    outcome.status === "fast-forwarded" ||
    outcome.status === "merged"
  );
}

/** 送れたか。断られたものと届かなかったものは残す。 */
function settledPush(outcome: PushOutcome): boolean {
  return outcome.status === "pushed";
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
