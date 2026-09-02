/**
 * 書いた directive を、ファイルのテキストに差し込む。
 *
 * beancount 自身は directive の順序を要求しないが、正はテキストで、人が読み、
 * 将来 git が追うのもテキストなので、日付順に置く。末尾に積むと、エディタで
 * 見たときの並びと仕訳帳の並びが食い違っていく。
 *
 * 見るのはテキストだけで、パース結果は使わない。台帳が壊れていても、include を
 * 辿らなくても、そのファイルの中だけで置き場所が決まるようにするため。
 */

/** 行頭から始まる日付。ここが directive の始まりとみなせる唯一の手掛かり。 */
const DIRECTIVE = /^(\d{4}-\d{2}-\d{2})\s/;

/** 次の directive に付いている前置き。コメントと org-mode の見出し。 */
const LEAD_IN = /^\s*[;*]/;

/**
 * `date` の directive として `entry` を差し込んだ、新しいファイル本文を返す。
 *
 * 同じ日付が既にあればその最後の次に、無ければ後の日付の直前に置く。前に付いた
 * コメントは次の directive のものとみなして、その上に入る。置き場所を決めかねる
 * ときは末尾に足す。並びが乱れるほうが、テキストを壊すより軽いため。
 */
export function insertEntry(
  content: string,
  entry: string,
  date: string,
): string {
  const lines = content.split("\n");
  const at = insertionLine(lines, date);

  const head = dropTrailingBlanks(lines.slice(0, at));
  const tail = dropLeadingBlanks(lines.slice(at));
  const block = entry.replace(/\n+$/, "").split("\n");

  const joined = [
    ...(head.length > 0 ? [...head, ""] : []),
    ...block,
    ...(tail.length > 0 ? ["", ...tail] : []),
  ].join("\n");

  return joined.endsWith("\n") ? joined : `${joined}\n`;
}

/** 何行目 (0 から数える) の前に入れるか。 */
function insertionLine(lines: readonly string[], date: string): number {
  const starts = directiveStarts(lines);
  if (starts === undefined) return lines.length;

  const next = starts.find((start) => start.date > date);
  if (next === undefined) return lines.length;

  // 直前に付いたコメントや見出しは、次の directive のものとして残す
  let at = next.line;
  while (at > 0 && LEAD_IN.test(lines[at - 1])) at--;
  return at;
}

/**
 * directive の始まりの行。日付順に置けないと判じたら undefined を返し、
 * 呼び出し側は末尾に足す。
 */
function directiveStarts(
  lines: readonly string[],
): { line: number; date: string }[] | undefined {
  // 閉じていない引用符があると、どこからが directive なのかを読み違える
  if (lines.some((line) => count(line, '"') % 2 === 1)) return undefined;

  const starts = lines.flatMap((line, index) => {
    const match = DIRECTIVE.exec(line);
    return match === null ? [] : [{ line: index, date: match[1] }];
  });

  // 既に日付順でないファイルは、どこが「後の日付の直前」なのか決められない
  const sorted = starts.every(
    (start, index) => index === 0 || starts[index - 1].date <= start.date,
  );
  return sorted ? starts : undefined;
}

function count(text: string, character: string): number {
  let found = 0;
  for (const letter of text) if (letter === character) found++;
  return found;
}

function dropTrailingBlanks(lines: readonly string[]): string[] {
  let end = lines.length;
  while (end > 0 && lines[end - 1].trim() === "") end--;
  return lines.slice(0, end);
}

function dropLeadingBlanks(lines: readonly string[]): string[] {
  let start = 0;
  while (start < lines.length && lines[start].trim() === "") start++;
  return lines.slice(start);
}
