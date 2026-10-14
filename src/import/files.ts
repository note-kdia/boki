import type { LedgerContextValue } from "../ledger/ledgerContext";

/**
 * 取り込んだ明細の置き場所。
 *
 * 台帳ディレクトリの `imports/<プロファイル名>/` に、落としたそのままのバイト列で
 * 置く。台帳のテキストではないので仕訳には出ないが、git は台帳ディレクトリを丸ごと
 * 追うので、コミットされて別の端末にも渡る。取り込みの続きは別の端末でもできる。
 *
 * プロファイルごとにフォルダを分けるのは、どのプロファイルで読む明細かをフォルダで
 * 分かるようにするため。対応を別に持たずに済み、同じ名前のファイル (銀行は毎月
 * `meisai.csv` を出力する) も銀行ごとに分かれる。フォルダの名前はプロファイルの
 * 名前をそのまま使う。
 *
 * 取り込み済みのファイルも残す。どの行を取り込み済みかは、台帳との突き合わせ
 * (`matches.ts`) が毎回判定するので、ファイルが溜まっても区別できる。
 *
 * 明細はバイト列のまま保存する。文字コードはプロファイルが決めるもので、明細を
 * 投げ込んだ時点ではまだ分からない。推測した文字コードで UTF-8 に変換して書くと、
 * 推測が外れたときに原本に戻せなくなる。
 */

type Sidecar = LedgerContextValue["sidecar"];

/** 明細を溜めるディレクトリ。 */
export const IMPORTS_DIRECTORY = "imports";

export function importsDirectory(profileName: string): string {
  return `${IMPORTS_DIRECTORY}/${profileName}`;
}

export function importPath(profileName: string, fileName: string): string {
  return `${importsDirectory(profileName)}/${fileName}`;
}

/**
 * フォルダの名前にできるか。
 *
 * 区切り (`/` `\`) と、`.` `..` は受けない。日本語や空白は使える。
 */
export function canBeFolderName(name: string): boolean {
  const trimmed = name.trim();
  if (trimmed === "" || trimmed === "." || trimmed === "..") return false;
  return !/[/\\]/.test(trimmed);
}

/** そのプロファイルに溜めてある明細の名前。名前順。 */
export async function keptFiles(
  sidecar: Sidecar,
  profileName: string,
): Promise<string[]> {
  const directory = importsDirectory(profileName);
  const paths = await sidecar.list(directory);
  return paths.map((path) => path.slice(directory.length + 1));
}

/**
 * いま開いている明細を、そのプロファイルのフォルダに置く。
 *
 * `from` を渡せばそのフォルダから移す (元は消す)。同じ明細が二つのフォルダに
 * 残らない。
 */
export async function keepFile(
  sidecar: Sidecar,
  profileName: string,
  file: { name: string; bytes: Uint8Array },
  /** 移す元のプロファイル。初めて置くときは渡さない。 */
  from?: string,
): Promise<void> {
  const path = importPath(profileName, file.name);
  await sidecar.writeBytes(path, file.bytes, `keep ${path}`);
  // まだどこにも置いていなければ、移すものは無い
  if (from === undefined || from === "" || from === profileName) return;

  const before = importPath(from, file.name);
  await sidecar.remove(before, `move ${before} to ${path}`);
}

/**
 * プロファイルを改名したときに、溜めた明細を新しいフォルダへ移す。
 *
 * 置いたままにすると、フォルダはあるのにどのプロファイルのものか分からなくなる
 * (画面からも選べない)。消すのではなく移す。
 */
export async function moveKeptFiles(
  sidecar: Sidecar,
  from: string,
  to: string,
): Promise<void> {
  if (from === to) return;

  for (const name of await keptFiles(sidecar, from)) {
    const bytes = await sidecar.readBytes(importPath(from, name));
    if (bytes === undefined) continue;
    await keepFile(sidecar, to, { name, bytes }, from);
  }
}
