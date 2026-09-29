import type { LedgerContextValue } from "../ledger/ledgerContext";

/**
 * 取り込んだ明細の置き場所。
 *
 * 台帳ディレクトリの `imports/<プロファイル名>/` に、落としたそのままのバイト列で
 * 置く。台帳のテキストではないので仕訳には出ないが、git は台帳ディレクトリを丸ごと
 * 追うので、コミットされて別の端末にも渡る。続きはそちらで捌ける。
 *
 * プロファイルごとにフォルダを分けるのは、どのプロファイルで読む明細かをフォルダ
 * そのものが言うため。対応を別に持たずに済み、同じ名前のファイル (銀行は毎月
 * `meisai.csv` を吐く) も銀行ごとに分かれる。フォルダの名前はプロファイルの名前
 * そのもので、二つ持つとずれるので `dir` のような欄は持たない。
 *
 * 取り込み済みのファイルは消さない。どの行が済んだかは台帳との突き合わせが毎回
 * 言うので、溜めておいても迷わない (`matches.ts`)。
 *
 * 文字コードはデコードしない。プロファイルが決めるものなので、落とした時点では
 * まだ分からず、推測を外したまま UTF-8 で書くと原本に戻せなくなる。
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
 * プロファイルの名前がそのままフォルダの名前になるので、区切りと上の階層を
 * 指すものは受けない。日本語や空白は使える。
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
 * 「いま見ている明細は、いま選んでいるプロファイルのフォルダにある」を保つ。
 * プロファイルを選び直したときは移すので、同じ明細が二つのフォルダに残らない。
 */
export async function keepFile(
  sidecar: Sidecar,
  profileName: string,
  file: { name: string; bytes: Uint8Array },
  /** 直前に置いていたプロファイル。変わっていなければ渡さない。 */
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
