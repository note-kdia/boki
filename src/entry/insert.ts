/**
 * 書いた directive を、ファイルのテキストに差し込む。
 *
 * beancount 自身は directive の順序を要求しないが、正はテキストで、人が読み、
 * 将来 git が追うのもテキストなので、日付順に置く。末尾に積むと、エディタで
 * 見たときの並びと仕訳帳の並びが食い違っていく。
 *
 * ただしファイル全体が日付順とはかぎらない。勘定科目の open を冒頭にまとめる、
 * 古い分を後から末尾に足す、といった書き方がふつうにある。そこで全体ではなく、
 * 日付が昇順に続いている区間 (run) を単位にして置き場所を決める。
 *
 * 見るのはテキストだけで、パース結果は使わない。台帳が壊れていても、include を
 * 辿らなくても、そのファイルの中だけで置き場所が決まるようにするため。
 */

/** 行頭から始まる日付。ここが directive の始まりとみなせる唯一の手掛かり。 */
const DIRECTIVE = /^(\d{4}-\d{2}-\d{2})\s/;

/** 次の directive に付いている前置き。コメントと org-mode の見出し。 */
const LEAD_IN = /^\s*[;*]/;

type Start = { line: number; date: string };

/** 日付が昇順に続いている区間と、その区間が終わる行 (次の区間の先頭か EOF)。 */
type Run = { starts: Start[]; end: number };

/**
 * `date` の directive として `entry` を差し込んだ、新しいファイル本文を返す。
 *
 * `date` を範囲に収める区間があれば、その中の日付順の位置に置く (同じ日付が既に
 * あればその最後の次)。どの区間にも収まらなければ、区間の手前か直後のうち、
 * いちばん末尾に近いところに置く。前に付いたコメントは次の directive のものと
 * みなして、その上に入る。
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
  const runs = directiveRuns(lines);
  if (runs === undefined) return lines.length;

  const at = placeInRuns(runs, date) ?? lines.length;
  if (at >= lines.length) return lines.length;

  // 直前に付いたコメントや見出しは、次の directive のものとして残す
  let above = at;
  while (above > 0 && LEAD_IN.test(lines[above - 1])) above--;
  return above;
}

/**
 * 区間の並びの中から置き場所を選ぶ。
 *
 * まず `date` を範囲に収める区間を探す。日付順に読める場所はそこしかないため。
 * 複数あれば後ろに書いてあるほうを採る (冒頭にまとめた open ではなく、本文の
 * 並びに入れたい)。どこにも収まらなければ、どれかの区間の手前か直後になる。
 * その中ではいちばん末尾に近いところを採る。後から足した区間ほど、いま書いて
 * いる記入の近くにあるとみなす。
 */
function placeInRuns(runs: readonly Run[], date: string): number | undefined {
  const holding = findLast(
    runs,
    (run) => run.starts[0].date <= date && last(run.starts).date >= date,
  );
  if (holding !== undefined) return sortedLine(holding, date);

  const edges = runs.map((run) =>
    date < run.starts[0].date ? run.starts[0].line : run.end,
  );
  return edges.length === 0 ? undefined : Math.max(...edges);
}

/** 区間の中の日付順の位置。同じ日付はすべて跨いで、その次に入る。 */
function sortedLine(run: Run, date: string): number {
  const next = run.starts.find((start) => start.date > date);
  return next?.line ?? run.end;
}

/**
 * directive の始まりを、日付が昇順に続いている区間に切り分ける。日付が下がった
 * ところが区間の切れ目。置き場所を決められないと判じたら undefined を返し、
 * 呼び出し側は末尾に足す。
 */
function directiveRuns(lines: readonly string[]): Run[] | undefined {
  // 閉じていない引用符があると、どこからが directive なのかを読み違える
  if (lines.some((line) => count(line, '"') % 2 === 1)) return undefined;

  const starts = lines.flatMap((line, index) => {
    const match = DIRECTIVE.exec(line);
    return match === null ? [] : [{ line: index, date: match[1] }];
  });
  if (starts.length === 0) return undefined;

  const runs: Start[][] = [];
  for (const start of starts) {
    const current = runs.at(-1);
    if (current === undefined || last(current).date > start.date) runs.push([start]);
    else current.push(start);
  }

  return runs.map((run, index) => ({
    starts: run,
    end: runs[index + 1]?.[0].line ?? lines.length,
  }));
}

function last<T>(items: readonly T[]): T {
  return items[items.length - 1];
}

function findLast<T>(
  items: readonly T[],
  matches: (item: T) => boolean,
): T | undefined {
  for (let index = items.length - 1; index >= 0; index--) {
    if (matches(items[index])) return items[index];
  }
  return undefined;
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
