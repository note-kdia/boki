import { useEffect, useRef, useState } from "react";

import { useLedger } from "../ledger/ledgerContext";
import { useMessages } from "../ui/useMessages";
import { createAutoPush, type AutoPush } from "./autoPush";
import { synced } from "./outcomes";
import { settledSync, sync, type SyncOutcome } from "./sync";

/**
 * 上のバーの右側に置く、リモートと同期するためのボタン。
 *
 * git の画面まで行かなくても、どの画面からでも同期できる。することは一つ
 * (取り込んでから送る) なので、ボタンも一つにする。順を人が覚えることでは
 * ないため。結果は git の画面と同じ一文で、ボタンの左にそのまま出す。
 * リモートを登録するのは git の画面なので、ここには置かない。
 *
 * 開いたときに一度、自分で同期する。別の端末で書いたものが黙って置いていかれ
 * ないようにするため。登録済みのリモートがあるときだけで、押したときと同じ
 * 知らせが出る。
 *
 * そのあとは、送っていないコミットがあれば保存が落ち着いたころに自分で送る
 * (`autoPush.ts`)。押さなくても、書いたものが送り先に残るようにするため。
 * 線が切れているあいだは送らず、戻ったときに送る。自動で取り込みはしない。
 * 働く木が書き換わると、開いているエディタとぶつかるため (取り込みは開いた
 * ときと、🔄 を押したときだけ)。
 *
 * 相手とやり取りしているあいだは印が回る。押したときだけでなく、自分で送って
 * いるあいだも、git の画面から取り込んでいるあいだも回る。何かが動いていること
 * は、どの画面からでも見えるほうがよい。
 *
 * 通ったときは文を出さず、ボタンの印をしばらくチェックに変える。読めば用は
 * 済む知らせなので、字にして置いておくほどのことではない。手が要る知らせ
 * (競合・リモートが先・届かない) と失敗は、字にして消さずに残す。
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
   * 効果の中から、常に今の口と今の数を見るための控え。context の値は描くたびに
   * 作り直されるので、依存に置くと間合いを計り直してしまう。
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
    // 台帳を読み終えた一度だけ。そのとき送り先が無ければ何もしない。あとから
    // git の画面で登録した直後に走り出すと、登録したつもりが送ってもいた、と
    // いうことになるので、そちらは人が押すまで待つ (送り先は台帳を読む前に
    // 分かるので、この判断は一度で足りる)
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
        // 線が切れていることが分かっているなら、押しかけない。線が戻った
        // ときにまた送る (onLine が真でも届くとは限らないので、見るのは
        // 偽のときだけ)
        if (!navigator.onLine) return;
        const outcome = await now.push();
        // 送れたことは字にしない。押していないので、読む人がいない。送れて
        // いないことは、ボタンの点が残ることで分かる。リモートが先に進んで
        // いるときだけは、取り込む手が要るので字にする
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

  // 線が戻ったら、置いていかれた分を送る。切れているあいだに書いたものが、
  // 次の保存まで手元に留まったままにならないようにするため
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
        {/* 送っていないものがあることだけを点で出す。数は左の柱の Git に ↑↓ で
            出ているので、ここでは競わせない */}
        {unpushed > 0 && <span className="sync-dot" aria-hidden="true" />}
      </button>
    </div>
  );
}

/**
 * 一回りする矢印。同期の印として広く使われている形をそのまま描く。
 *
 * 絵文字はプラットフォームごとに絵が変わり、周りの字と揃わないので使わない。
 * 線の色は文字の色に従う (`currentColor`) ので、明暗のどちらでもそのまま出る。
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
