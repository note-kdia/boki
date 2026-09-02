import type { FileMap } from "./rustledger";

/**
 * 入口から include で辿れるファイルを挙げる。
 *
 * 保存領域には台帳に入っていないファイルも残りうる (取り込んだが include し
 * 忘れた、入口を差し替えた)。rustledger はそれを黙って無視するので、書き込み先に
 * 選ぶと、保存はできるのに仕訳帳に出てこない、という分かりにくい状態になる。
 * それを避けるために、書き込み先の候補をここで絞る。
 *
 * 台帳の側にファイル一覧を尋ねる口は無い (BQL の `filename` 列はマルチファイルの
 * 経路では値が入らず、directive にもファイル名は付かない)。テキストから辿る。
 *
 * include のパスは、それを書いたファイルからの相対で解決する (rustledger の
 * 振る舞いに合わせてある)。
 */

/** 行頭から始まる include。文字列の中の include を拾わないよう行頭に限る。 */
const INCLUDE = /^include\s+"([^"]*)"/;

/**
 * 入口から辿れるファイルを、辿った順に返す。入口自身が先頭に入る。
 * 台帳に無いファイルを include していても誤りにはせず、その先を辿らないだけ。
 */
export function includedFiles(files: FileMap, entryPoint: string): string[] {
  const found: string[] = [];
  const queue = [entryPoint];

  while (queue.length > 0) {
    const path = queue.shift()!;
    if (found.includes(path)) continue;

    const content = files[path];
    if (content === undefined) continue;

    found.push(path);
    queue.push(...includesOf(content).map((target) => resolve(path, target)));
  }

  return found;
}

function includesOf(content: string): string[] {
  return content
    .split("\n")
    .flatMap((line) => INCLUDE.exec(line)?.[1] ?? []);
}

/** `from` から見た相対パスを、台帳の中でのパスに直す。 */
export function resolve(from: string, target: string): string {
  if (target.startsWith("/")) return normalize(target.slice(1));

  const base = from.split("/").slice(0, -1);
  return normalize([...base, ...target.split("/")].join("/"));
}

/** `.` と `..` を畳む。 */
function normalize(path: string): string {
  const segments: string[] = [];
  for (const segment of path.split("/")) {
    if (segment === "" || segment === ".") continue;
    if (segment === "..") segments.pop();
    else segments.push(segment);
  }
  return segments.join("/");
}
