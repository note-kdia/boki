import FS from "@isomorphic-git/lightning-fs";

/**
 * 台帳を置くファイルシステム。
 *
 * ブラウザでは LightningFS が IndexedDB の上に fs を張る。履歴を git で持つのに
 * node の fs 互換のものが要るので、ここを境界にする。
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
 * git の object を指すファイル (枝・HEAD・index など)。
 * `.git` の中の、object 自身を除いたすべて。
 */
const POINTS_TO_OBJECTS = /\/\.git\/(?!objects\/)/;

/**
 * 保存領域を開く。`meta` などとは別の IndexedDB のデータベースを使う。
 *
 * LightningFS は、ファイルの中身をすぐに保存するが、ファイルの一覧 (どのパスが
 * どの中身か) は最後の書き込みから 0.5 秒後に保存する。そのあいだに閉じると、
 * 枝の指すコミットが一覧に無い、壊れた履歴が残る。object を指すファイルを書く
 * 前に一覧を保存し、指す先が必ず先に残るようにする。
 */
export function openLedgerFs(name: string): LedgerFs {
  const fs = new FS(`${name}-fs`);
  const files = fs.promises;
  const writeFile = files.writeFile.bind(files);

  files.writeFile = async (path, ...rest) => {
    if (POINTS_TO_OBJECTS.test(path)) await files.flush();
    await writeFile(path, ...rest);
  };

  return fs;
}
