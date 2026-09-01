import type { LedgerResources } from "../ledger/ledgerResources";
import { loadRustledger, type FileMap } from "../ledger/rustledger";
import {
  createLedgerClient,
  type LedgerTransport,
} from "../ledger/worker/ledgerClient";
import { createLedgerWorkerCore } from "../ledger/worker/ledgerWorkerCore";
import type { LedgerResponseEnvelope } from "../ledger/worker/protocol";
import { openFileStore } from "../storage/fileStore";
import { openLedgerCache } from "../storage/ledgerCache";

/**
 * 画面のテストから台帳一式を用意する。
 *
 * 実 Worker は立てず、worker の中身を transport で直結する。保存領域は
 * fake-indexeddb の本物を使い、テストごとに別の名前で開く。
 */

let sequence = 0;

export type TestLedgerOptions = {
  /** 保存領域の名前。同じ名前で開き直せば、アプリの再起動を再現できる。 */
  name?: string;
  /** 投入しておく台帳。省略するとサンプル家計簿が投入される。 */
  files?: FileMap;
  entryPoint?: string;
};

export async function openTestLedger({
  name = `ray-test-${sequence++}`,
  files,
  entryPoint,
}: TestLedgerOptions = {}): Promise<LedgerResources> {
  const store = await openFileStore(name);
  if (files !== undefined) {
    await store.writeAll(files);
    await store.setEntryPoint(entryPoint ?? Object.keys(files)[0]);
  }

  return {
    client: createLedgerClient(directTransport(await loadRustledger())),
    files: store,
    cache: await openLedgerCache(name),
  };
}

function directTransport(
  rustledger: Awaited<ReturnType<typeof loadRustledger>>,
): LedgerTransport {
  const core = createLedgerWorkerCore(rustledger);
  let listener: ((envelope: LedgerResponseEnvelope) => void) | undefined;

  return {
    postMessage({ id, request }) {
      const response = core.handle(request);
      // 実際の worker と同じく、応答は非同期に届く
      queueMicrotask(() => listener?.({ id, response }));
    },
    onMessage(next) {
      listener = next;
    },
    terminate() {
      listener = undefined;
    },
  };
}
