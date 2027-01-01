import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
} from "react";
import { Link } from "react-router-dom";

import { useLedger } from "../ledger/ledgerContext";
import { useBokiOptions } from "../ledger/useBokiOptions";
import type { GitStatus, LedgerCommit } from "../storage/repository";
import { ConfirmDialog } from "../ui/ConfirmDialog";
import { useMessages } from "../ui/useMessages";
import { RemoteFields } from "./RemoteFields";
import { fetched, pulled, pushed } from "./outcomes";

/**
 * git の画面。VS Code の Source Control と同じ並びで、リモート・merge の
 * 競合・変更・ログを上から順に置く。
 *
 * 上のバー (`SyncBar`) は「取り込んでから送る」を一つのボタンにしているが、
 * こちらには fetch・pull・push を一つずつ置き、片方だけの操作 (送らずに取り込む、
 * 競合を直してから送る) はこの画面で行う。
 *
 * git の用語をそのまま出す。ログの行はコミットで、頭には短い oid が付き、
 * 先頭は HEAD。保存がそのままコミットになるので、通常は競合と変更の節が
 * 空のままで、見えるのはリモートの様子とログだけになる。
 */

export function GitPage() {
  const { state, git } = useLedger();
  const { options } = useBokiOptions();
  const m = useMessages();

  const [commits, setCommits] = useState<LedgerCommit[] | undefined>(undefined);
  const [status, setStatus] = useState<GitStatus | undefined>(undefined);
  const [failure, setFailure] = useState<string | undefined>(undefined);
  // 欄で決めた、これから登録する URL。決まっていなければ undefined。
  const [draft, setDraft] = useState<string | undefined>(undefined);
  const [message, setMessage] = useState("");
  // 動かしている操作。二つ同時には走らせない。
  const [busy, setBusy] = useState<string | undefined>(undefined);
  const [result, setResult] = useState<string | undefined>(undefined);
  const [pendingConfirm, setPendingConfirm] = useState<
    | { kind: "restore"; commit: LedgerCommit }
    | { kind: "discard"; path: string }
    | { kind: "abort" }
    | undefined
  >(undefined);

  /**
   * この画面がまだ表示されているかを表す ref。git の操作の結果が、画面を離れた
   * あとに届いたら、その結果は捨てる。
   */
  const onScreen = useRef(true);
  useEffect(() => {
    onScreen.current = true;
    return () => {
      onScreen.current = false;
    };
  }, []);

  /** 画面が出ているあいだだけ通す。非同期の決着はすべてこれを通す。 */
  const still = useCallback(
    <T,>(apply: (value: T) => void) =>
      (value: T) => {
        if (onScreen.current) apply(value);
      },
    [],
  );

  const ready = state.status === "ready";
  const load = useCallback(() => {
    if (!ready) return;
    const fail = still((error: unknown) => setFailure(describe(error)));
    git.log().then(still(setCommits)).catch(fail);
    git.status().then(still(setStatus)).catch(fail);
  }, [git, ready, still]);

  useEffect(load, [load]);

  // 登録済みのリモート。リモートを登録するまで fetch はできない。
  const registered = git.remote;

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
      .then(
        still((outcome: T) => {
          setResult(say(outcome));
          load();
        }),
      )
      .catch(still((error: unknown) => setFailure(describe(error))))
      .finally(still<void>(() => setBusy(undefined)));
  };

  const register = (event: FormEvent) => {
    event.preventDefault();
    if (draft === undefined) return;
    setResult(undefined);
    git
      .setRemote(draft)
      .then(still(() => setDraft(undefined)))
      .catch(still((error: unknown) => setFailure(describe(error))));
  };

  const commit = (event: FormEvent) => {
    event.preventDefault();
    setBusy("commit");
    setResult(undefined);
    git
      .commit(message.trim())
      .then(
        still((oid: string | undefined) => {
          setMessage("");
          setResult(oid === undefined ? m.git.nothingToCommit : m.git.committed);
          load();
        }),
      )
      .catch(still((error: unknown) => setFailure(describe(error))))
      .finally(still<void>(() => setBusy(undefined)));
  };

  const restore = (commit: LedgerCommit) => {
    setPendingConfirm({ kind: "restore", commit });
  };

  const discard = (path: string) => {
    setPendingConfirm({ kind: "discard", path });
  };

  const abortMerge = () => {
    setPendingConfirm({ kind: "abort" });
  };

  const executeConfirmed = () => {
    const action = pendingConfirm;
    setPendingConfirm(undefined);
    if (action === undefined) return;
    if (action.kind === "restore") {
      run(
        `restore:${action.commit.oid}`,
        () => git.restore(action.commit.oid),
        () => m.git.restored,
      );
    } else if (action.kind === "discard") {
      run(
        `discard:${action.path}`,
        () => git.discard(action.path),
        () => m.git.discarded,
      );
    } else {
      run("abort", () => git.mergeAbort(), () => m.git.aborted);
    }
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
        <RemoteFields
          // 登録済みのリモートが分かったら、欄の中身をそれに合わせる
          key={registered ?? ""}
          registered={registered}
          urlLabel={m.git.remote}
          onChange={setDraft}
        />
        <button
          type="submit"
          disabled={draft === undefined || draft === registered}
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
          <button
            type="button"
            className="danger"
            onClick={abortMerge}
            disabled={!idle}
          >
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
                  className="danger"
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
            <button
              type="submit"
              className="primary"
              disabled={message.trim() === "" || !idle}
            >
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
      {pendingConfirm !== undefined && (
        <ConfirmDialog
          message={
            pendingConfirm.kind === "restore"
              ? m.git.confirm(
                  short(pendingConfirm.commit.oid),
                  pendingConfirm.commit.message,
                )
              : pendingConfirm.kind === "discard"
                ? m.git.confirmDiscard(pendingConfirm.path)
                : m.git.confirmAbort
          }
          confirmLabel={
            pendingConfirm.kind === "restore"
              ? m.git.restore
              : pendingConfirm.kind === "discard"
                ? m.git.discard
                : m.git.abortMerge
          }
          cancelLabel={m.confirm.cancel}
          danger={pendingConfirm.kind !== "restore"}
          onCancel={() => setPendingConfirm(undefined)}
          onConfirm={executeConfirmed}
        />
      )}
    </>
  );
}

/** ログに出す短い oid。git log --oneline と同じ七桁。 */
function short(oid: string): string {
  return oid.slice(0, 7);
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
