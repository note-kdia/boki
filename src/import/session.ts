/**
 * いま画面に出している明細。
 *
 * 投げ込んだ CSV は台帳ではないので保存しない。ただ、一行取り込むたびに記入
 * フォームへ行って戻るので、画面を出入りしても消えないところに置く必要がある。
 * 置くのは投げ込まれたバイト列だけ。文字コードと区切りはプロファイルが決めるので
 * 表に開くのは画面の仕事で、取り込み済みかどうかや相手科目も台帳から毎回導く。
 *
 * リロードで消えるのは構わない。手元の CSV を投げ直せばよく、そのほうが
 * 「いま何を見ているか」が分からなくなるより分かりやすい。
 */

export type ImportSession = {
  /** 投げ込んだファイルの名前。画面に出す。 */
  fileName: string;
  /** 投げ込まれたバイト列そのもの。 */
  bytes: Uint8Array;
  /** どのプロファイルで読んでいるか。 */
  profileName: string;
};

let current: ImportSession | undefined;

export function currentImport(): ImportSession | undefined {
  return current;
}

export function rememberImport(session: ImportSession | undefined): void {
  current = session;
}
