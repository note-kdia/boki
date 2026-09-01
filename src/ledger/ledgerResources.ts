import {
  openFileStore,
  type FileStore,
} from "../storage/fileStore";
import { openLedgerCache, type LedgerCacheStore } from "../storage/ledgerCache";
import { spawnLedgerClient, type LedgerClient } from "./worker/ledgerClient";

/**
 * 台帳を扱うのに要るもの一式。保存領域・worker・パースキャッシュを開くのは
 * ここだけで、テストからは同じ形の別物を差し込む。
 */
export type LedgerResources = {
  client: LedgerClient;
  files: FileStore;
  cache: LedgerCacheStore;
};

export function openLedgerResources(): Promise<LedgerResources> {
  return Promise.all([openFileStore(), openLedgerCache()]).then(
    ([files, cache]) => ({ client: spawnLedgerClient(), files, cache }),
  );
}

export function closeLedgerResources(resources: LedgerResources): void {
  resources.client.close();
  resources.files.close();
  resources.cache.close();
}
