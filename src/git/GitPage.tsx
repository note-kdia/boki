import { useCallback, useEffect, useState, type FormEvent } from "react";

import { useLedger } from "../ledger/ledgerContext";
import { useRayOptions } from "../ledger/useRayOptions";
import type {
  LedgerCommit,
  PullOutcome,
  PushOutcome,
} from "../storage/repository";
import type { Messages } from "../ui/messages";
import { useMessages } from "../ui/useMessages";

/**
 * git の画面。保存のたびに積まれた時点を並べ、選んだ時点に戻す。リモート
 * リポジトリを登録して push するのもここ。
 *
 * git の用語をそのまま出す。ログの行はコミットで、頭には短い oid が付き、
 * 先頭は HEAD。restore もコミットになるので、戻しすぎたらまた戻せる。
 */

export function GitPage() {
  const { state, history, remote } = useLedger();
  const { options } = useRayOptions();
  const m = useMessages();

  const [commits, setCommits] = useState<LedgerCommit[] | undefined>(undefined);
  const [failure, setFailure] = useState<string | undefined>(undefined);
  const [restoring, setRestoring] = useState<string | undefined>(undefined);
  // 登録済みのリモートと、入力欄の中身。登録するまで push は押せない。
  const [registered, setRegistered] = useState<string | undefined>(undefined);
  const [draft, setDraft] = useState("");
  // push と pull は同時に走らせない。結果はどちらも同じ一行に出す。
  const [working, setWorking] = useState<"push" | "pull" | undefined>(undefined);
  const [result, setResult] = useState<string | undefined>(undefined);

  const ready = state.status === "ready";
  const load = useCallback(() => {
    if (!ready) return;
    history
      .list()
      .then(setCommits)
      .catch((error: unknown) => setFailure(describe(error)));
  }, [history, ready]);

  useEffect(load, [load]);

  const loadRemote = useCallback(() => {
    if (!ready) return;
    remote
      .get()
      .then((url) => {
        setRegistered(url);
        setDraft(url ?? "");
      })
      .catch((error: unknown) => setFailure(describe(error)));
  }, [remote, ready]);

  useEffect(loadRemote, [loadRemote]);

  if (state.status === "loading") {
    return <p className="notice">{m.status.loading}</p>;
  }
  if (state.status === "failed") {
    return <p className="notice error">{state.message}</p>;
  }

  const restore = (commit: LedgerCommit) => {
    if (!window.confirm(m.git.confirm(short(commit.oid), commit.message)))
      return;
    setRestoring(commit.oid);
    history
      .restore(commit.oid)
      .then(load)
      .catch((error: unknown) => setFailure(describe(error)))
      .finally(() => setRestoring(undefined));
  };

  const register = (event: FormEvent) => {
    event.preventDefault();
    const url = draft.trim();
    setResult(undefined);
    remote
      .set(url)
      .then(() => setRegistered(url))
      .catch((error: unknown) => setFailure(describe(error)));
  };

  /** push と pull は形が同じ。結果を文言にして、ログを読み直す。 */
  const run = <T,>(
    which: "push" | "pull",
    operation: () => Promise<T>,
    say: (outcome: T) => string,
  ) => {
    setWorking(which);
    setResult(undefined);
    operation()
      .then((outcome) => {
        setResult(say(outcome));
        load();
      })
      .catch((error: unknown) => setFailure(describe(error)))
      .finally(() => setWorking(undefined));
  };

  // push と pull の結果。まだリモートが無いうちは、登録を促すだけ。
  const notice =
    result ?? (registered === undefined ? m.git.noRemote : undefined);

  return (
    <>
      {failure !== undefined && <p className="notice error">{failure}</p>}

      <form className="remote" onSubmit={register}>
        <label>
          {m.git.remote}
          <input
            type="url"
            value={draft}
            placeholder="https://…"
            onChange={(event) => setDraft(event.target.value)}
          />
        </label>
        <button
          type="submit"
          disabled={draft.trim() === "" || draft.trim() === registered}
        >
          {m.git.registerRemote}
        </button>
        <button
          type="button"
          onClick={() => run("pull", () => remote.pull(), (o) => told(o, m))}
          disabled={registered === undefined || working !== undefined}
        >
          {working === "pull" ? m.git.pulling : m.git.pull}
        </button>
        <button
          type="button"
          onClick={() => run("push", () => remote.push(), (o) => tell(o, m))}
          disabled={registered === undefined || working !== undefined}
        >
          {working === "push" ? m.git.pushing : m.git.push}
        </button>
      </form>
      {notice !== undefined && <p className="notice">{notice}</p>}

      {commits === undefined ? (
        <p className="notice">{m.status.loading}</p>
      ) : commits.length === 0 ? (
        <p className="notice">{m.git.empty}</p>
      ) : (
        <ol className="history">
          {commits.map((commit, index) => (
            <li key={commit.oid} className="history-item">
              <div>
                <p className="history-message">{commit.message}</p>
                <p className="where">
                  {short(commit.oid)} ·{" "}
                  {new Date(commit.at).toLocaleString(options.language)}
                  {index === 0 && ` · ${m.git.current}`}
                </p>
              </div>
              {index > 0 && (
                <button
                  type="button"
                  onClick={() => restore(commit)}
                  disabled={restoring !== undefined}
                >
                  {restoring === commit.oid
                    ? m.git.restoring
                    : m.git.restore}
                </button>
              )}
            </li>
          ))}
        </ol>
      )}
    </>
  );
}

/** 取り込んだ結果を、そのまま見せられる一文にする。 */
function told(outcome: PullOutcome, m: Messages): string {
  switch (outcome.status) {
    case "up-to-date":
      return m.git.upToDate;
    case "fast-forwarded":
      return m.git.pulled;
    case "merged":
      return m.git.merged;
    case "conflicted":
      return m.git.conflicted(outcome.paths);
    case "unrelated":
      return m.git.unrelated;
    case "unfinished-merge":
      return m.git.unfinishedMerge;
    case "unreachable":
      return m.git.unreachable(outcome.reason);
  }
}

/** ログに出す短い oid。git log --oneline と同じ七桁。 */
function short(oid: string): string {
  return oid.slice(0, 7);
}

/** push の結果を、そのまま見せられる一文にする。 */
function tell(outcome: PushOutcome, m: Messages): string {
  switch (outcome.status) {
    case "pushed":
      return m.git.pushed;
    case "rejected":
      return m.git.behind;
    case "unreachable":
      return m.git.unreachable(outcome.reason);
  }
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
