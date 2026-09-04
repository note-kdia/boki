import type { SourceLocationJson } from "../ledger/rustledger";

/**
 * 台帳のテキストから、一つの記入が占める部分を切り出す。
 *
 * 場所は rustledger が返す `location` (1 から数える行、両端を含む) をそのまま
 * 使う。どこに書いてあるかを決めるのは台帳を組んだ側で、こちらは行で切るだけ。
 * ファイルが編集で短くなっていることもあるので、行はテキストの長さに丸める。
 */
export function readBlock(text: string, location: SourceLocationJson): string {
  const lines = text.split("\n");
  // 末尾の改行は行を増やさない (split が空文字を一つ余分に返すだけ)
  const count = lines.at(-1) === "" ? lines.length - 1 : lines.length;
  const from = clamp(location.line, 1, count);
  const to = clamp(location.end_line, from, count);
  return lines.slice(from - 1, to).join("\n");
}

/**
 * 記入の占める行を、書き換えたテキストに差し替えた本文を返す。
 *
 * 返るのはファイル全文。保存も、書きかけの誤りを見るのも、台帳はファイル単位で
 * 見るので、窓で書いているあいだも全文の形に戻してから渡す。
 */
export function replaceBlock(
  text: string,
  location: SourceLocationJson,
  block: string,
): string {
  const lines = text.split("\n");
  const count = lines.at(-1) === "" ? lines.length - 1 : lines.length;
  const from = clamp(location.line, 1, count);
  const to = clamp(location.end_line, from, count);

  return [
    ...lines.slice(0, from - 1),
    ...block.split("\n"),
    ...lines.slice(to),
  ].join("\n");
}

/**
 * 記入の占める行を、テキストから取り除いた本文を返す。
 *
 * 消した跡に空行が二つ並ばないよう、境目の空行は一つに詰める。空行は記入と
 * 記入を隔てるものなので、片方が消えたら隔てるものも一つでよい。
 */
export function removeBlock(
  text: string,
  location: SourceLocationJson,
): string {
  const lines = text.split("\n");
  const count = lines.at(-1) === "" ? lines.length - 1 : lines.length;
  const from = clamp(location.line, 1, count);
  const to = clamp(location.end_line, from, count);

  const head = lines.slice(0, from - 1);
  const tail = lines.slice(to);

  if (isBlank(head.at(-1)) && isBlank(tail[0])) head.pop();
  // 先頭の記入を消したときに、ファイルが空行から始まらないようにする
  while (head.length === 0 && isBlank(tail[0]) && tail.length > 1) tail.shift();

  return [...head, ...tail].join("\n");
}

function isBlank(line: string | undefined): boolean {
  return line !== undefined && line.trim() === "";
}

function clamp(value: number, low: number, high: number): number {
  return Math.min(Math.max(value, low), high);
}
