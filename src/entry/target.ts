/**
 * 新しい記入をどのファイルに書くか。
 *
 * 選べるのは台帳を構成しているファイルだけ (`includedFiles`)。台帳に入って
 * いないファイルに書くと、保存はできるのに仕訳帳に出てこない。
 */

/** 前回選んだ書き込み先を、端末 (localStorage) に覚えるためのキー。 */
export const TARGET_KEY = "boki.entry.target";

export type TargetChoice = {
  /** その場で選んだファイル。選んでいなければ空。 */
  chosen?: string;
  /** 台帳に書いてある `default_file`。無ければ空。 */
  defaultFile: string;
  entryPoint: string;
};

/**
 * 選んだファイル → `default_file` → 入口ファイル の順に、台帳にあるものを採る。
 * どれも当たらなければ台帳の先頭のファイル。書き込み先が無いという状態は
 * 作らない (台帳がある以上、必ずどこかには書ける)。
 */
export function chooseTarget(
  candidates: readonly string[],
  { chosen, defaultFile, entryPoint }: TargetChoice,
): string {
  const wanted = [chosen, defaultFile, entryPoint].filter(
    (path): path is string => path !== undefined && path !== "",
  );

  return wanted.find((path) => candidates.includes(path)) ?? candidates[0] ?? entryPoint;
}
