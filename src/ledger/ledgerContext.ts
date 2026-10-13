import { createContext, useContext } from "react";

import type { LedgerEntry } from "../storage/ledgers";
import type {
  CloneOutcome,
  FetchOutcome,
  GitStatus,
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
   * 台帳のテキストではない、台帳ディレクトリの付属ファイル (`imports.json`)。
   *
   * 台帳は組み直さない。rustledger には渡らないファイルなので、組み直しても
   * 何も変わらない。書けば履歴の一こまにはなり、台帳と一緒に clone した先にも
   * 付いてくる。
   */
  sidecar: {
    /** 無ければ undefined。まだ一度も書いていない、は普通の状態。 */
    read(path: string): Promise<string | undefined>;
    write(path: string, content: string, note: string): Promise<void>;
    /**
     * バイト列のまま。取り込んだ明細の CSV は文字コードをプロファイルが決める
     * ので、ここでデコードしない (推測を外したら原本に戻せなくなる)。
     */
    readBytes(path: string): Promise<Uint8Array | undefined>;
    writeBytes(path: string, bytes: Uint8Array, note: string): Promise<void>;
    /** そのディレクトリの下にあるファイル。無いディレクトリは空。 */
    list(directory: string): Promise<string[]>;
    remove(path: string, note: string): Promise<void>;
  };
  /**
   * この端末にある台帳と、その切り替え。台帳を選ぶことは、台帳を開き直すこと。
   */
  ledgers: {
    entries: LedgerEntry[];
    /** いま開いている台帳の id。読み込みが済むまでは undefined。 */
    current: string | undefined;
    select(id: string): Promise<void>;
    /** 新しい台帳を作って開く。中身は題名だけの入口ファイル一つ。 */
    create(name: string): Promise<void>;
    /**
     * リモートの台帳を新しい台帳として引いてきて開く。引けなければ、
     * 作りかけの台帳は残さない。
     */
    clone(url: string): Promise<CloneOutcome>;
    /**
     * 台帳を消す。テキストも履歴も一緒に消えるので、取り返しがつかない。
     * いま開いている台帳は消せない (先に別のものへ切り替える)。
     */
    remove(id: string): Promise<void>;
  };
  /**
   * 台帳の git。画面から叩ける操作を、git の単位のまま配る。
   *
   * working tree を動かすもの (restore・discard・pull・mergeAbort) は、
   * ここを通ると台帳も組み直される。競合マーカーが入っていても画面は描ける。
   */
  git: {
    /**
     * origin との進み遅れ。左の柱に出す目印で、git の操作のたびに読み直す。
     * まだ一度も fetch していなければ undefined。
     */
    tracking: GitStatus["tracking"];
    /**
     * 相手とやり取りしている最中か (fetch・pull・push)。押した操作も、保存の
     * あとに自分で走った分も同じように true になる。上のバーが印を回すのに使う。
     */
    syncing: boolean;
    status(): Promise<GitStatus>;
    log(): Promise<LedgerCommit[]>;
    /** ある時点に戻す。戻すこと自体もコミットなので、戻しすぎたらまた戻せる。 */
    restore(oid: string): Promise<void>;
    /** 変更をすべて stage してコミットする。 */
    commit(message: string): Promise<string | undefined>;
    /** そのファイルの変更を捨て、HEAD の中身に戻す。 */
    discard(path: string): Promise<void>;
    /**
     * 登録済みのリモートリポジトリ。まだ無ければ undefined。上のバーが
     * 押せるかどうかもこれで決まるので、`tracking` と同じく画面に配る。
     */
    remote: string | undefined;
    setRemote(url: string): Promise<void>;
    fetch(): Promise<FetchOutcome>;
    pull(): Promise<PullOutcome>;
    push(): Promise<PushOutcome>;
    /** 取り込みをやめ、合わせる前に戻す。 */
    mergeAbort(): Promise<void>;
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
