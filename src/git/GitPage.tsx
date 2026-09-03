import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";

import { useLedger } from "../ledger/ledgerContext";
import { useRayOptions } from "../ledger/useRayOptions";
import type {
  FetchOutcome,
  GitStatus,
  LedgerCommit,
  PullOutcome,
  PushOutcome,
} from "../storage/repository";
import type { Messages } from "../ui/messages";
import { useMessages } from "../ui/useMessages";

/**
 * git の画面。VS Code の Source Control と同じ並びで、リモート・merge の
 * 競合・変更・ログを上から順に置く。
 *
 * git の用語をそのまま出す。ログの行はコミットで、頭には短い oid が付き、
 * 先頭は HEAD。保存がそのままコミットになるので、通常は競合と変更の節が
 * 空のままで、見えるのはリモートの様子とログだけになる。
 */

export function GitPage() {
  const { state, git } = useLedger();
  const { options } = useRayOptions();
  const m = useMessages();

  const [commits, setCommits] = useState<LedgerCommit[] | undefined>(undefined);
  const [status, setStatus] = useState<GitStatus | undefined>(undefined);
  const [failure, setFailure] = useState<string | undefined>(undefined);
  // 登録済みのリモートと、入力欄の中身。登録するまで fetch も push もできない。
  const [registered, setRegistered] = useState<string | undefined>(undefined);
  const [draft, setDraft] = useState("");
  const [message, setMessage] = useState("");
  // 動かしている操作。二つ同時には走らせない。
  const [busy, setBusy] = useState<string | undefined>(undefined);
  const [result, setResult] = useState<string | undefined>(undefined);

  const ready = state.status === "ready";
  const load = useCallback(() => {
    if (!ready) return;
    const fail = (error: unknown) => setFailure(describe(error));
    git.log().then(setCommits).catch(fail);
    git.status().then(setStatus).catch(fail);
    git
      .getRemote()
      .then((url) => {
        setRegistered(url);
        setDraft((current) => (current === "" ? (url ?? "") : current));
      })
      .catch(fail);
  }, [git, ready]);

  useEffect(load, [load]);

  if (state.status === "loading") {
    return <p className="notice">{m.status.loading}</p>;
  }
  if (state.status === "failed") {
    return <p className="notice error">{state.message}</p>;
  }

  /** 動かして、結果を一行にして、画面を読み直す。 */
  const run = <T,>(
    name: string,
    operation: () => Promise<T>,
    say: (outcome: T) => string,
  ) => {
    setBusy(name);
    setResult(undefined);
    operation()
      .then((outcome) => {
        setResult(say(outcome));
        load();
      })
      .catch((error: unknown) => setFailure(describe(error)))
      .finally(() => setBusy(undefined));
  };

  const register = (event: FormEvent) => {
    event.preventDefault();
    const url = draft.trim();
    setResult(undefined);
    git
      .setRemote(url)
      .then(() => setRegistered(url))
      .catch((error: unknown) => setFailure(describe(error)));
  };

  const commit = (event: FormEvent) => {
    event.preventDefault();
    setBusy("commit");
    setResult(undefined);
    git
      .commit(message.trim())
      .then((oid) => {
        setMessage("");
        setResult(oid === undefined ? m.git.nothingToCommit : m.git.committed);
        load();
      })
      .catch((error: unknown) => setFailure(describe(error)))
      .finally(() => setBusy(undefined));
  };

  const restore = (commit: LedgerCommit) => {
    if (!window.confirm(m.git.confirm(short(commit.oid), commit.message)))
      return;
    run(`restore:${commit.oid}`, () => git.restore(commit.oid), () =>
      m.git.restored,
    );
  };

  const discard = (path: string) => {
    if (!window.confirm(m.git.confirmDiscard(path))) return;
    run(`discard:${path}`, () => git.discard(path), () => m.git.discarded);
  };

  const abortMerge = () => {
    if (!window.confirm(m.git.confirmAbort)) return;
    run("abort", () => git.mergeAbort(), () => m.git.aborted);
  };

  // 競合しているファイルは競合の節にだけ出す。git も unmerged と modified を
  // 分けて数えるし、同じ行が二つの節に並ぶと直す場所が二つあるように見える
  const changes = (status?.changes ?? []).filter(
    (change) => !(status?.conflicts ?? []).includes(change.path),
  );
  const idle = busy === undefined;
  const linked = registered !== undefined;
  // 操作の結果。まだリモートが無いうちは、登録を促すだけ。
  const notice = result ?? (linked ? undefined : m.git.noRemote);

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
            // パスワードマネージャに拾わせない (`LedgerSwitcher` と同じ)
            autoComplete="off"
            data-1p-ignore
            data-lpignore="true"
            data-form-type="other"
            onChange={(event) => setDraft(event.target.value)}
          />
        </label>
        <button
          type="submit"
          disabled={draft.trim() === "" || draft.trim() === registered}
        >
          {m.git.registerRemote}
        </button>
      </form>

      <div className="git-bar">
        <button
          type="button"
          onClick={() => run("fetch", () => git.fetch(), (o) => fetched(o, m))}
          disabled={!linked || !idle}
        >
          {busy === "fetch" ? m.git.fetching : m.git.fetch}
        </button>
        <button
          type="button"
          onClick={() => run("pull", () => git.pull(), (o) => pulled(o, m))}
          disabled={!linked || !idle}
        >
          {busy === "pull" ? m.git.pulling : m.git.pull}
        </button>
        <button
          type="button"
          onClick={() => run("push", () => git.push(), (o) => pushed(o, m))}
          disabled={!linked || !idle}
        >
          {busy === "push" ? m.git.pushing : m.git.push}
        </button>
        {status?.tracking !== undefined && (
          <span
            className="where"
            title={m.git.trackingLabel(
              status.tracking.ahead,
              status.tracking.behind,
            )}
          >
            ↑{status.tracking.ahead} ↓{status.tracking.behind}
          </span>
        )}
      </div>

      {notice !== undefined && <p className="notice">{notice}</p>}

      {status?.merging !== undefined && (
        <section className="git-section">
          <h2>{m.git.mergeHeading}</h2>
          {status.conflicts.length === 0 ? (
            <p className="notice">{m.git.conflictsResolved}</p>
          ) : (
            <>
              <ul className="file-changes">
                {status.conflicts.map((path) => (
                  <li key={path}>
                    <Link to={`/editor?file=${encodeURIComponent(path)}`}>
                      {path}
                    </Link>
                  </li>
                ))}
              </ul>
              <p className="notice">{m.git.conflictsLeft}</p>
            </>
          )}
          <button type="button" onClick={abortMerge} disabled={!idle}>
            {m.git.abortMerge}
          </button>
        </section>
      )}

      {changes.length > 0 && (
        <section className="git-section">
          <h2>{m.git.changesHeading}</h2>
          <ul className="file-changes">
            {changes.map((change) => (
              <li key={change.path}>
                <span className="change-kind" title={m.git.kind[change.kind]}>
                  {m.git.kindMark[change.kind]}
                </span>
                <Link to={`/editor?file=${encodeURIComponent(change.path)}`}>
                  {change.path}
                </Link>
                <button
                  type="button"
                  onClick={() => discard(change.path)}
                  disabled={!idle}
                >
                  {m.git.discard}
                </button>
              </li>
            ))}
          </ul>
          <form className="git-commit" onSubmit={commit}>
            <input
              type="text"
              value={message}
              placeholder={m.git.messagePlaceholder}
              autoComplete="off"
              data-1p-ignore
              data-lpignore="true"
              data-form-type="other"
              onChange={(event) => setMessage(event.target.value)}
            />
            <button type="submit" disabled={message.trim() === "" || !idle}>
              {m.git.commit}
            </button>
          </form>
        </section>
      )}

      <section className="git-section">
        <h2>{m.git.logHeading}</h2>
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
                    disabled={!idle}
                  >
                    {busy === `restore:${commit.oid}`
                      ? m.git.restoring
                      : m.git.restore}
                  </button>
                )}
              </li>
            ))}
          </ol>
        )}
      </section>
    </>
  );
}

/** 取ってきた結果を、そのまま見せられる一文にする。 */
function fetched(outcome: FetchOutcome, m: Messages): string {
  return outcome.status === "fetched"
    ? m.git.fetched
    : m.git.unreachable(outcome.reason);
}

/** 取り込んだ結果を、そのまま見せられる一文にする。 */
function pulled(outcome: PullOutcome, m: Messages): string {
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
    case "unsupported":
      return m.git.unsupported;
    case "unfinished-merge":
      return m.git.unfinishedMerge;
    case "unreachable":
      return m.git.unreachable(outcome.reason);
  }
}

/** 送った結果を、そのまま見せられる一文にする。 */
function pushed(outcome: PushOutcome, m: Messages): string {
  switch (outcome.status) {
    case "pushed":
      return m.git.pushed;
    case "rejected":
      return m.git.behind;
    case "unreachable":
      return m.git.unreachable(outcome.reason);
  }
}

/** ログに出す短い oid。git log --oneline と同じ七桁。 */
function short(oid: string): string {
  return oid.slice(0, 7);
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
