import FS from "@isomorphic-git/lightning-fs";

/**
 * 台帳を置くファイルシステム。
 *
 * ブラウザでは LightningFS が IndexedDB の上に fs を張る。ここを境界にして
 * おくのは、履歴を git で持つのに node の fs 互換のものが要るためで、将来
 * 実ファイルシステムに差し替える余地もここに残る。
 *
 * 台帳のテキストの正はこの fs の中にある。IndexedDB の `files` store は
 * 移行元として残っているだけで、もう原本ではない。
 */

export type LedgerFs = FS;

/** ファイルが無いことを、他の失敗と区別する。 */
export function isNotFound(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    (error as { code?: unknown }).code === "ENOENT"
  );
}

/**
 * 保存領域を開く。IndexedDB の別のデータベースを使うので、`meta` などを
 * 入れてある同名のデータベースとはぶつからない。
 */
export function openLedgerFs(name: string): LedgerFs {
  return new FS(`${name}-fs`);
}
