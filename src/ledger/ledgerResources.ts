import { githubCredentials } from "../git/githubLogin";
import {
  openFileStore,
  type FileStore,
} from "../storage/fileStore";
import { openLedgerCache, type LedgerCacheStore } from "../storage/ledgerCache";
import { openRepository } from "../storage/repository";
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

/** 台帳の id で開く。id は保存領域の名前になる (`storage/ledgers.ts`)。 */
export function openLedgerResources(id: string): Promise<LedgerResources> {
  const files = openFileStore(id, {
    openHistory: (fs) =>
      openRepository(fs, "/", { credentials: githubCredentials }),
  });
  return Promise.all([files, openLedgerCache(id)]).then(
    ([files, cache]) => ({ client: spawnLedgerClient(), files, cache }),
  );
}

export function closeLedgerResources(resources: LedgerResources): void {
  resources.client.close();
  resources.files.close();
  resources.cache.close();
}
