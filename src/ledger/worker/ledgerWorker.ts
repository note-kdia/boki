import { loadRustledger } from "../rustledger";
import { createLedgerWorkerCore } from "./ledgerWorkerCore";
import type { LedgerRequestEnvelope, LedgerResponseEnvelope } from "./protocol";

/**
 * Ledger worker の入口。wasm を読み込み、要求を core に渡すだけ。
 * ロジックは ledgerWorkerCore.ts にあり、テストはそちらを直接動かす。
 */

// DOM の lib と衝突させずに worker のグローバルを型付けする。
declare const self: {
  onmessage: ((event: MessageEvent<LedgerRequestEnvelope>) => void) | null;
  postMessage(message: LedgerResponseEnvelope): void;
};

const corePromise = loadRustledger().then(createLedgerWorkerCore);

self.onmessage = (event) => {
  const { id, request } = event.data;
  corePromise.then(
    (core) => self.postMessage({ id, response: core.handle(request) }),
    (error: unknown) =>
      self.postMessage({
        id,
        response: {
          type: "failure",
          message: `Could not load rustledger: ${String(error)}`,
        },
      }),
  );
};
