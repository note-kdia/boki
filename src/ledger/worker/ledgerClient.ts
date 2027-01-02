import type {
  BeancountError,
  EditorCompletionResult,
  FileMap,
  QueryResult,
} from "../rustledger";
import type {
  LedgerCache,
  LedgerRequest,
  LedgerRequestEnvelope,
  LedgerResponseEnvelope,
  LedgerSnapshot,
  ParsedDraft,
} from "./protocol";

/**
 * メインスレッド側から Ledger worker を使うためのクライアント。
 *
 * worker との往復を Promise に均し、処理できなかった要求は例外にする。
 * 台帳そのものの誤り (パースエラー・検証エラー) は例外ではなく、
 * スナップショットの `errors` として返る。
 */

/** worker とのやり取り。テストでは worker を使わず直結できるようにしてある。 */
export type LedgerTransport = {
  postMessage(envelope: LedgerRequestEnvelope): void;
  onMessage(listener: (envelope: LedgerResponseEnvelope) => void): void;
  terminate(): void;
};

export type LedgerClient = {
  /**
   * ファイル群から台帳を組み直す。前回のキャッシュを渡すと、テキストが
   * 変わっていなければパースを省く。
   */
  build(
    files: FileMap,
    entryPoint: string,
    cache?: LedgerCache,
  ): Promise<LedgerSnapshot>;
  /**
   * 書きかけのテキストの誤りだけを返す。仕訳帳が保存済みの内容だけを表示する
   * よう、直近に組んだ台帳はそのまま残す。
   */
  check(files: FileMap, entryPoint: string): Promise<BeancountError[]>;
  /**
   * 書きかけのテキストの directive と誤りを返す。`check` と同じく、直近に組んだ
   * 台帳はそのまま残す。
   */
  parse(files: FileMap, entryPoint: string): Promise<ParsedDraft>;
  /**
   * 書きかけのテキストの、ある位置に入れられるものを挙げる。行と桁は
   * 0 から数える。
   */
  complete(
    source: string,
    line: number,
    character: number,
  ): Promise<EditorCompletionResult>;
  /** 直近に組んだ台帳に BQL を投げる。 */
  query(queryString: string): Promise<QueryResult>;
  /** 直近に組んだ台帳の口座残高を得る。 */
  balances(): Promise<QueryResult>;
  close(): void;
};

export function createLedgerClient(transport: LedgerTransport): LedgerClient {
  const pending = new Map<
    number,
    { resolve(response: LedgerResponseEnvelope["response"]): void }
  >();
  let nextId = 0;

  transport.onMessage(({ id, response }) => {
    const waiting = pending.get(id);
    if (!waiting) return; // close 後に届いた応答は捨てる
    pending.delete(id);
    waiting.resolve(response);
  });

  function send(request: LedgerRequest) {
    const id = nextId++;
    return new Promise<LedgerResponseEnvelope["response"]>((resolve) => {
      pending.set(id, { resolve });
      transport.postMessage({ id, request });
    });
  }

  async function expectSnapshot(request: LedgerRequest) {
    const response = await send(request);
    if (response.type === "failure") throw new Error(response.message);
    if (response.type !== "snapshot") {
      throw new Error(`Unexpected response: ${response.type}`);
    }
    return response.snapshot;
  }

  async function expectErrors(request: LedgerRequest) {
    const response = await send(request);
    if (response.type === "failure") throw new Error(response.message);
    if (response.type !== "errors") {
      throw new Error(`Unexpected response: ${response.type}`);
    }
    return response.errors;
  }

  async function expectParsed(request: LedgerRequest) {
    const response = await send(request);
    if (response.type === "failure") throw new Error(response.message);
    if (response.type !== "parsed") {
      throw new Error(`Unexpected response: ${response.type}`);
    }
    return response.parsed;
  }

  async function expectCompletions(request: LedgerRequest) {
    const response = await send(request);
    if (response.type === "failure") throw new Error(response.message);
    if (response.type !== "completions") {
      throw new Error(`Unexpected response: ${response.type}`);
    }
    return response.result;
  }

  async function expectQueryResult(request: LedgerRequest) {
    const response = await send(request);
    if (response.type === "failure") throw new Error(response.message);
    if (response.type !== "queryResult") {
      throw new Error(`Unexpected response: ${response.type}`);
    }
    return response.result;
  }

  return {
    build: (files, entryPoint, cache) =>
      expectSnapshot({ type: "build", files, entryPoint, cache }),
    check: (files, entryPoint) =>
      expectErrors({ type: "check", files, entryPoint }),
    parse: (files, entryPoint) =>
      expectParsed({ type: "parse", files, entryPoint }),
    complete: (source, line, character) =>
      expectCompletions({ type: "complete", source, line, character }),
    query: (queryString) => expectQueryResult({ type: "query", queryString }),
    balances: () => expectQueryResult({ type: "balances" }),
    close() {
      pending.clear();
      transport.terminate();
    },
  };
}

/** 実際の worker を起動してクライアントを作る。アプリからはこれを使う。 */
export function spawnLedgerClient(): LedgerClient {
  const worker = new Worker(new URL("./ledgerWorker.ts", import.meta.url), {
    type: "module",
  });
  return createLedgerClient(workerTransport(worker));
}

/** 実際の Worker を transport に合わせる。 */
export function workerTransport(worker: Worker): LedgerTransport {
  return {
    postMessage: (envelope) => worker.postMessage(envelope),
    onMessage: (listener) =>
      worker.addEventListener("message", (event: MessageEvent) =>
        listener(event.data as LedgerResponseEnvelope),
      ),
    terminate: () => worker.terminate(),
  };
}
