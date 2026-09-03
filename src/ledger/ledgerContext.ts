import { createContext, useContext } from "react";

import type {
  LedgerCommit,
  PullOutcome,
  PushOutcome,
} from "../storage/repository";
import type {
  BeancountError,
  EditorCompletionResult,
  FileMap,
  QueryResult,
} from "./rustledger";
import type { LedgerSnapshot } from "./worker/protocol";

/**
 * 読み込み済みの台帳を画面に配る口。
 *
 * 台帳の組み立てはアプリに一箇所しかない。仕訳帳も、これから足すエディタも、
 * 同じスナップショットを見て、同じ経路で保存する。
 */

export type LedgerState =
  /** 起動直後。wasm の読み込みと最初の構築を待っている。 */
  | { status: "loading" }
  /**
   * 台帳が組めた状態。`snapshot.errors` が空でないこともある。
   * 台帳の誤りは表示するものであって、読み込みの失敗ではない。
   *
   * `files` はこのスナップショットのもとになったテキストそのもの。エディタは
   * 保存領域を直に開かず、ここから開くファイルの中身を取る。
   */
  | { status: "ready"; snapshot: LedgerSnapshot; files: FileMap }
  /** 台帳そのものを読めなかった。message はそのまま利用者に見せられる。 */
  | { status: "failed"; message: string };

export type LedgerContextValue = {
  state: LedgerState;
  /**
   * ファイルを保存し、台帳を組み直す。返る Promise は組み直しが済むと解決する。
   * 続けて呼ぶと入力が止まるまでまとめられる。
   */
  save(path: string, content: string): Promise<void>;
  /**
   * 書きかけのテキストの誤りを見る。保存はせず、仕訳帳の見ている台帳も
   * 変えない。エディタが下線を引くためだけのもの。
   */
  check(path: string, content: string): Promise<BeancountError[]>;
  /**
   * 書きかけのテキストの、ある位置に入れられるものを挙げる。挙がるのは
   * 保存済みの台帳を横断した候補なので、書いたばかりの open はまだ入らない。
   * 行と桁は 0 から数える。
   */
  complete(
    source: string,
    line: number,
    character: number,
  ): Promise<EditorCompletionResult>;
  /**
   * 台帳の履歴。保存のたびに積まれたものを読み、ある時点に戻す。
   * 戻すこと自体も保存なので、戻しすぎたらまた戻せる。
   */
  history: {
    list(): Promise<LedgerCommit[]>;
    restore(oid: string): Promise<void>;
  };
  /**
   * 送り先。台帳の控えを自分のサーバに置く。履歴とは別の関心 (向こうに
   * 届くかどうか) なので、口も分けてある。
   */
  remote: {
    get(): Promise<string | undefined>;
    set(url: string): Promise<void>;
    push(): Promise<PushOutcome>;
    /** 取り込んだら台帳も組み直す。競合マーカーが入っていても画面は描ける。 */
    pull(): Promise<PullOutcome>;
  };
  /**
   * 直近に組んだ台帳に BQL を投げる。集計はこちらに寄せる (残高や合計を
   * 自前で足すと、`pad` の穴埋めのように台帳の側でしか分からないものを
   * 取りこぼす)。台帳としての誤りは例外ではなく `result.errors` に返る。
   */
  query(queryString: string): Promise<QueryResult>;
};

export const LedgerContext = createContext<LedgerContextValue | undefined>(
  undefined,
);

export function useLedger(): LedgerContextValue {
  const value = useContext(LedgerContext);
  if (value === undefined) {
    throw new Error("useLedger was called outside LedgerProvider");
  }
  return value;
}
