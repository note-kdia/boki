import { useState } from "react";

import { useLedger } from "../ledger/ledgerContext";
import { useMessages } from "../ui/useMessages";
import { pulled, pushed } from "./outcomes";

/**
 * 上のバーの右側に置く、リモートと同期するためのボタン。
 *
 * git の画面まで行かなくても、どの画面からでも pull と push ができる。
 * 結果は git の画面と同じ一文で、ボタンの左にそのまま出す。リモートを
 * 登録するのは git の画面なので、ここには置かない。
 */

export function SyncBar() {
  const { state, git } = useLedger();
  const m = useMessages();
  // 動かしている操作。pull と push を同時には走らせない。
  const [busy, setBusy] = useState<"pull" | "push" | undefined>(undefined);
  const [notice, setNotice] = useState<string | undefined>(undefined);
  const [failure, setFailure] = useState<string | undefined>(undefined);

  const linked = git.remote !== undefined;
  const idle = busy === undefined;
  const ready = state.status === "ready";

  const run = <T,>(
    name: "pull" | "push",
    operation: () => Promise<T>,
    say: (outcome: T) => string,
  ) => {
    setBusy(name);
    setNotice(undefined);
    setFailure(undefined);
    operation()
      .then((outcome) => setNotice(say(outcome)))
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
          <p className="sync-result" title={notice}>
            {notice}
          </p>
        )
      )}
      <button
        type="button"
        // リモートが無いうちは押せない。何が足りないかは吹き出しで伝える
        title={linked ? undefined : m.git.noRemote}
        onClick={() => run("pull", () => git.pull(), (o) => pulled(o, m))}
        disabled={!ready || !linked || !idle}
      >
        {busy === "pull" ? m.git.pulling : m.git.pull}
      </button>
      <button
        type="button"
        title={linked ? undefined : m.git.noRemote}
        onClick={() => run("push", () => git.push(), (o) => pushed(o, m))}
        disabled={!ready || !linked || !idle}
      >
        {busy === "push" ? m.git.pushing : m.git.push}
      </button>
    </div>
  );
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
