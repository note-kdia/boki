import { readAccountRoots } from "../accountRoots";
import type { FileMap, Rustledger } from "../rustledger";
import type { LedgerCache, LedgerRequest, LedgerResponse } from "./protocol";

/**
 * Ledger worker の中身。worker の API には触れず、要求を受けて応答を返すだけに
 * してある。worker の外 (テスト) からも同じ経路で動かせるようにするため。
 */

type WasmLedger = InstanceType<Rustledger["Ledger"]>;

export type LedgerWorkerCore = {
  handle(request: LedgerRequest): LedgerResponse;
};

export function createLedgerWorkerCore(
  rustledger: Rustledger,
): LedgerWorkerCore {
  // 直近に組んだ台帳。wasm 側のメモリを持つので、組み直すときは必ず free する。
  let current: WasmLedger | undefined;

  function build(
    files: FileMap,
    entryPoint: string,
    cache: LedgerCache | undefined,
  ): LedgerResponse {
    if (!(entryPoint in files)) {
      return {
        type: "failure",
        message: `Entry point ${entryPoint} is not among the ledger files`,
      };
    }

    const hash = rustledger.hashSources(fingerprint(files, entryPoint));
    const restored = cache?.hash === hash ? restore(cache) : undefined;
    const next = restored ?? rustledger.Ledger.fromFiles(files, entryPoint);

    current?.free();
    current = next;

    return {
      type: "snapshot",
      snapshot: {
        entryPoint,
        directives: next.getDirectives(),
        errors: next.getErrors(),
        options: next.getOptions(),
        accountRoots: readAccountRoots(files, entryPoint),
        cache: restored ? cache! : { hash, bytes: next.serialize() },
        source: restored ? "cache" : "parsed",
      },
    };
  }

  /**
   * 書きかけのテキストを組んで、`read` で読み取ったものを返す。仕訳帳が保存済みの
   * 内容だけを表示するよう、ここで組んだ台帳はその場で捨てる。
   */
  function withDraft(
    files: FileMap,
    entryPoint: string,
    read: (draft: WasmLedger) => LedgerResponse,
  ): LedgerResponse {
    if (!(entryPoint in files)) {
      return {
        type: "failure",
        message: `Entry point ${entryPoint} is not among the ledger files`,
      };
    }

    const draft = rustledger.Ledger.fromFiles(files, entryPoint);
    try {
      return read(draft);
    } finally {
      draft.free();
    }
  }

  /** 壊れたキャッシュで起動できなくならないよう、復元に失敗したら組み直す。 */
  function restore(cache: LedgerCache): WasmLedger | undefined {
    try {
      return rustledger.Ledger.fromCache(cache.bytes);
    } catch (error) {
      console.warn("Could not restore the ledger cache", error);
      return undefined;
    }
  }

  function withCurrent(
    read: (ledger: WasmLedger) => LedgerResponse,
  ): LedgerResponse {
    if (!current) {
      return { type: "failure", message: "The ledger is not loaded yet" };
    }
    return read(current);
  }

  return {
    handle(request) {
      try {
        switch (request.type) {
          case "build":
            return build(request.files, request.entryPoint, request.cache);
          case "check":
            return withDraft(request.files, request.entryPoint, (draft) => ({
              type: "errors",
              errors: draft.getErrors(),
            }));
          case "parse":
            return withDraft(request.files, request.entryPoint, (draft) => ({
              type: "parsed",
              parsed: {
                directives: draft.getDirectives(),
                errors: draft.getErrors(),
              },
            }));
          case "complete":
            return withCurrent((ledger) => ({
              type: "completions",
              result: ledger.getCompletions(
                request.source,
                request.line,
                request.character,
              ),
            }));
          case "query":
            return withCurrent((ledger) => ({
              type: "queryResult",
              result: ledger.query(request.queryString),
            }));
          case "balances":
            return withCurrent((ledger) => ({
              type: "queryResult",
              result: ledger.balances(),
            }));
        }
      } catch (error) {
        // wasm 側は不正な入力に対して例外を投げる。worker を巻き添えに
        // 落とさず、応答として返す。
        return { type: "failure", message: describe(error) };
      }
    },
  };
}

/**
 * ソース全体の指紋のもとになる文字列。入口ファイルとパスも混ぜるので、
 * 中身が同じでもファイル名や入口が変われば別の台帳として扱われる。
 */
function fingerprint(files: FileMap, entryPoint: string): string[] {
  return [
    entryPoint,
    ...Object.keys(files)
      .sort()
      .flatMap((path) => [path, files[path]]),
  ];
}

function describe(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}
