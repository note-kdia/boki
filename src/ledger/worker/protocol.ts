import type {
  BeancountError,
  DirectiveJson,
  FileMap,
  LedgerOptions,
  QueryResult,
} from "../rustledger";

/**
 * メインスレッドと Ledger worker のあいだでやり取りするメッセージ。
 *
 * wasm の読み込みと台帳の再構築は重いので worker に隔離する。UI 側は
 * この型だけを見て、`@rustledger/wasm` には触らない。
 */

/**
 * パース結果のキャッシュ。`hash` はソース全体の指紋で、テキストが変われば
 * 一致しなくなるので、そのまま捨ててよいかの判定に使う。
 */
export type LedgerCache = {
  hash: string;
  bytes: Uint8Array;
};

/** 台帳を組み立てた結果。仕訳帳の描画に必要なものを一度に返す。 */
export type LedgerSnapshot = {
  entryPoint: string;
  /** 日付順に並んだ全 directive。 */
  directives: DirectiveJson[];
  /** パースエラーと検証エラー。空なら台帳として正しい。 */
  errors: BeancountError[];
  options: LedgerOptions;
  /** 次回の読み込みで使えるキャッシュ。保存するかは呼び出し側が決める。 */
  cache: LedgerCache;
  /** この結果をどう得たか。パースを省けたかどうかが分かる。 */
  source: "parsed" | "cache";
};

export type LedgerRequest =
  /**
   * ファイル群から台帳を組み直し、スナップショットを返す。
   * `cache` の指紋が今のテキストと一致すればパースを省く。
   */
  | { type: "build"; files: FileMap; entryPoint: string; cache?: LedgerCache }
  /**
   * 書きかけのテキストを組んで、誤りだけを返す。直近に組んだ台帳は
   * 差し替えないので、保存していない内容が仕訳帳や残高に漏れない。
   */
  | { type: "check"; files: FileMap; entryPoint: string }
  /** 直近に組んだ台帳に BQL を投げる。 */
  | { type: "query"; queryString: string }
  /** 直近に組んだ台帳の口座残高を返す。 */
  | { type: "balances" };

export type LedgerResponse =
  | { type: "snapshot"; snapshot: LedgerSnapshot }
  | { type: "queryResult"; result: QueryResult }
  | { type: "errors"; errors: BeancountError[] }
  /** 要求を処理できなかった。message はそのまま利用者に見せられる文言。 */
  | { type: "failure"; message: string };

/** 要求と応答を対応づける封筒。 */
export type LedgerRequestEnvelope = { id: number; request: LedgerRequest };
export type LedgerResponseEnvelope = { id: number; response: LedgerResponse };
