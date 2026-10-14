import { useEffect, useRef, useState } from "react";

import { useLedger } from "../ledger/ledgerContext";
import { useMessages } from "../ui/useMessages";
import { createAutoPush, type AutoPush } from "./autoPush";
import { synced } from "./outcomes";
import { settledSync, sync, type SyncOutcome } from "./sync";

/**
 * 上のバーの右側に置く、リモートと同期するためのボタン。
 *
 * git の画面まで行かなくても、どの画面からでも同期できる。同期 (取り込んでから
 * 送る) はボタン一つで行う。結果は git の画面と同じ一文で、ボタンの左にそのまま
 * 出す。リモートの登録は git の画面で行う。
 *
 * 台帳を開いたときに一度、このボタンが自動で同期する。登録済みのリモートがある
 * ときだけで、押したときと同じ知らせが出る。
 *
 * そのあとは、送っていないコミットがあれば、保存が止まってしばらくしたら自動で
 * 送る (`autoPush.ts`)。オフラインのあいだは待ち、オンラインに戻ったときに送る。
 * 取り込みで working tree が書き換わると、開いているエディタの内容と衝突する
 * ことを前提に、取り込みは開いたときと、🔄 を押したときだけ行う。
 *
 * リモートとやり取りしているあいだは印が回る。押したときだけでなく、自動で
 * 送っているあいだも、git の画面から取り込んでいるあいだも回る。
 *
 * 同期が通ったときは、文の代わりにボタンの印をしばらくチェックに変える。利用者の
 * 操作が要る知らせ (競合・リモートが先・届かない) と失敗は、文にして消さずに
 * 残す。
 */

/** 済んだ印を出しておく長さ。 */
const SETTLED_MS = 3000;

export function SyncBar() {
  const { state, git } = useLedger();
  const m = useMessages();
  const [busy, setBusy] = useState(false);
  // 通ったこと。しばらくボタンの印をチェックに変えて、そのあと戻す
  const [done, setDone] = useState(false);
  // 手が要る結果の一文。通ったときは出さない
  const [notice, setNotice] = useState<string | undefined>(undefined);
  const [failure, setFailure] = useState<string | undefined>(undefined);
  // 開いたときの一度きりの同期を、もう始めたか
  const started = useRef(false);
  // 自分で送る間合い。台帳を開いているあいだだけ在る
  const auto = useRef<AutoPush | undefined>(undefined);

  // 済んだ印は、しばらく出してから戻す
  useEffect(() => {
    if (!done) return;
    const timer = setTimeout(() => setDone(false), SETTLED_MS);
    return () => clearTimeout(timer);
  }, [done]);

  const linked = git.remote !== undefined;
  const ready = state.status === "ready";
  // まだ送っていないコミットの数。一度も取ってきていないうちは分からない
  const unpushed = git.tracking?.ahead ?? 0;

  /**
   * effect の中から、最新の値 (git の操作、文言、未送信の数、押している最中か) を
   * 参照するための ref。context の値が描画のたびに作り直されることを前提に、
   * effect の依存には置かない。
   */
  const latest = useRef({ git, m, unpushed, busy });
  useEffect(() => {
    latest.current = { git, m, unpushed, busy };
  });

  const run = () => {
    setBusy(true);
    setDone(false);
    setNotice(undefined);
    setFailure(undefined);
    sync(git)
      .then((outcome: SyncOutcome) => {
        if (settledSync(outcome)) setDone(true);
        else setNotice(synced(outcome, m));
      })
      .catch((error: unknown) => setFailure(describe(error)))
      .finally(() => setBusy(false));
  };

  useEffect(() => {
    // 台帳を読み終えた一度だけ、リモートが登録済みなら同期する。git の画面で
    // リモートを登録した直後に同期が始まると、利用者は登録しただけのつもりなのに
    // 送信まで済んでしまう。そのため登録後は、利用者が同期を押すまで待つ
    if (started.current || !ready) return;
    started.current = true;
    // 効果の中から直に state を触らず、描き終えてから始める。開いた瞬間に
    // 「同期しています」を出したいわけではなく、押したときと同じ道を通せばよい
    if (linked) void Promise.resolve().then(run);
    // run は毎回作り直されるが、走らせるのは一度きりなので追わない
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, linked]);

  // 送っていないものがあれば、保存が落ち着いたころに自分で送る
  useEffect(() => {
    if (!ready || !linked) return;
    const scheduler = createAutoPush({
      send: async () => {
        const { git: now, m: words, unpushed: left, busy: pressed } =
          latest.current;
        // 手で押している最中は譲る。そちらが送ってしまうこともある
        if (pressed) {
          scheduler.notify();
          return;
        }
        // 送るものが無ければ送らない (開いたときの同期が先に送ったとき)
        if (left === 0) return;
        // オフラインのあいだは待ち、オンラインに戻ったときに送る
        if (!navigator.onLine) return;
        const outcome = await now.push();
        // 自動で送ったときに文を出すのは、リモートが先に進んでいて、利用者が
        // 取り込む必要があるときだけ。送れていないことは、ボタンの点が残ることで
        // 分かる
        if (outcome.status === "rejected") setNotice(words.git.behind);
      },
    });
    auto.current = scheduler;
    return () => {
      scheduler.cancel();
      auto.current = undefined;
    };
  }, [ready, linked]);

  // 送っていないコミットが増えたら、そこから間合いを計り直す
  useEffect(() => {
    if (unpushed > 0) auto.current?.notify();
  }, [unpushed]);

  // オンラインに戻ったら、オフラインのあいだに積もったコミットを送る
  useEffect(() => {
    const resume = () => {
      if (latest.current.unpushed > 0) auto.current?.notify();
    };
    window.addEventListener("online", resume);
    return () => window.removeEventListener("online", resume);
  }, []);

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
        className="sync-button"
        // 相手とやり取りしているあいだは印を回す。押した分も、保存のあとに
        // 自分で走った分も同じように回す
        data-busy={busy || git.syncing}
        // リモートが無いうちは押せない。何が足りないかは吹き出しで伝える
        title={done ? m.git.syncDone : linked ? m.git.sync : m.git.noRemote}
        aria-label={
          busy || git.syncing
            ? m.git.syncing
            : done
              ? m.git.syncDone
              : m.git.sync
        }
        onClick={run}
        disabled={!ready || !linked || busy}
      >
        {done ? <DoneIcon /> : <SyncIcon />}
        {/* 未送信のコミットがあることだけを点で出す。数は左の柱の Git に ↑↓ で
            出ていることを前提にする */}
        {unpushed > 0 && <span className="sync-dot" aria-hidden="true" />}
      </button>
    </div>
  );
}

/**
 * 一回りする矢印。同期の印として広く使われている形をそのまま描く。
 *
 * SVG で描き、線の色は文字の色 (`currentColor`) に合わせる。
 */
function SyncIcon() {
  return (
    <svg
      viewBox="0 0 16 16"
      width="16"
      height="16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {/* 上から時計回りに四分の三周して、左で上を向いて終わる */}
      <path d="M8 2.5A5.5 5.5 0 1 1 2.5 8" />
      <path d="M1.1 9.4 2.5 8l1.4 1.4" />
    </svg>
  );
}

/** 通ったことの印。字にせず、ボタンの中でしばらく出す。 */
function DoneIcon() {
  return (
    <svg
      viewBox="0 0 16 16"
      width="16"
      height="16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M3 8.6 6.4 12 13 4.6" />
    </svg>
  );
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
