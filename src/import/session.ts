/**
 * いま取り込み画面で見ているもの。
 *
 * 一行取り込むたびに記入フォームへ行って戻るので、画面を出入りしても消えない
 * ところに置く必要がある。持つのは「どのプロファイルで読んでいるか」と、開いて
 * いる明細のバイト列。文字コードと区切りはプロファイルが決めるので、表に開くのは
 * 画面の仕事で、取り込み済みかどうかや相手科目も台帳から毎回導く。
 *
 * 状態はメモリにだけ持ち、リロードで消える。明細そのものは台帳ディレクトリの
 * `imports/<プロファイル名>/` に残るので、帯から選び直せる。
 */

export type ImportSession = {
  /** どのプロファイルで読んでいるか。まだ選んでいなければ空。 */
  profileName: string;
  /** 開いている明細。まだ選んでいなければ無い。 */
  file?: ImportFile;
};

export type ImportFile = {
  /** ファイルの名前 (`imports/<プロファイル名>/` の中での名前)。 */
  name: string;
  /** 投げ込まれたバイト列そのもの。 */
  bytes: Uint8Array;
  /**
   * 置いてあるフォルダのプロファイル名 (`imports/<プロファイル名>/`)。まだどこにも
   * 置いていなければ無い。同じ名前の明細が二つのフォルダにあり得るので、名前とは
   * 別に持つ。
   */
  folder?: string;
};

let current: ImportSession | undefined;

export function currentImport(): ImportSession | undefined {
  return current;
}

export function rememberImport(session: ImportSession | undefined): void {
  current = session;
}
