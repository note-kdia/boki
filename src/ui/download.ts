/**
 * ブラウザにファイルを保存させる関数。zip の書き出しから呼ぶ。
 * 保存層とは分けて、DOM を触るのはここだけにする。
 */
export function downloadBytes(
  bytes: Uint8Array,
  filename: string,
  type: string,
): void {
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  URL.revokeObjectURL(url);
}

/** 書き出した台帳の既定のファイル名 (boki-ledger-2025-01-28.zip)。 */
export function ledgerArchiveName(now = new Date()): string {
  const date = now.toISOString().slice(0, 10);
  return `boki-ledger-${date}.zip`;
}
