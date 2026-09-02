import { useCallback, useEffect, useState } from "react";

import { useLedger } from "../ledger/ledgerContext";
import { useRayOptions } from "../ledger/useRayOptions";
import type { LedgerCommit } from "../storage/repository";
import { useMessages } from "../ui/useMessages";

/**
 * 台帳の履歴。保存のたびに積まれた時点を並べ、選んだ時点に戻す。
 *
 * git の言葉は出さない。使う人にとっては「いつ何を保存したか」の一覧で、
 * 戻すことも保存の一種なので、戻しすぎたらまた戻せる。
 */

export function HistoryPage() {
  const { state, history } = useLedger();
  const { options } = useRayOptions();
  const m = useMessages();

  const [commits, setCommits] = useState<LedgerCommit[] | undefined>(undefined);
  const [failure, setFailure] = useState<string | undefined>(undefined);
  const [restoring, setRestoring] = useState<string | undefined>(undefined);

  const ready = state.status === "ready";
  const load = useCallback(() => {
    if (!ready) return;
    history
      .list()
      .then(setCommits)
      .catch((error: unknown) => setFailure(describe(error)));
  }, [history, ready]);

  useEffect(load, [load]);

  if (state.status === "loading") {
    return <p className="notice">{m.status.loading}</p>;
  }
  if (state.status === "failed") {
    return <p className="notice error">{state.message}</p>;
  }

  const restore = (commit: LedgerCommit) => {
    if (!window.confirm(m.history.confirm(commit.message))) return;
    setRestoring(commit.oid);
    history
      .restore(commit.oid)
      .then(load)
      .catch((error: unknown) => setFailure(describe(error)))
      .finally(() => setRestoring(undefined));
  };

  return (
    <>
      {failure !== undefined && <p className="notice error">{failure}</p>}

      {commits === undefined ? (
        <p className="notice">{m.status.loading}</p>
      ) : commits.length === 0 ? (
        <p className="notice">{m.history.empty}</p>
      ) : (
        <ol className="history">
          {commits.map((commit, index) => (
            <li key={commit.oid} className="history-item">
              <div>
                <p className="history-message">{commit.message}</p>
                <p className="where">
                  {new Date(commit.at).toLocaleString(options.language)}
                  {index === 0 && ` · ${m.history.current}`}
                </p>
              </div>
              {index > 0 && (
                <button
                  type="button"
                  onClick={() => restore(commit)}
                  disabled={restoring !== undefined}
                >
                  {restoring === commit.oid
                    ? m.history.restoring
                    : m.history.restore}
                </button>
              )}
            </li>
          ))}
        </ol>
      )}
    </>
  );
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
