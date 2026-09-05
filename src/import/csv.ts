/**
 * 明細 CSV を、文字列の表に開くところまで。
 *
 * ここが見るのは文字コードと引用と改行だけで、どの列が日付でどの列が金額かは
 * 知らない (それは `profile.ts` が持つ)。列数の揃わない行も落とさずに返す。
 * 明細の前に口座情報や請求額の合計が並ぶ CSV が実際にあり、そこを読み飛ばす
 * のは上の層の仕事なので、この層で捨ててしまうと行番号が合わなくなる。
 *
 * ライブラリは入れない。RFC4180 の引用と `TextDecoder` で足りる。
 */

/** 明細の文字コード。日本の銀行・カードは CP932 が多い。 */
export type CsvEncoding = "utf-8" | "shift_jis";

/**
 * バイト列を文字列にする。
 *
 * `shift_jis` は Encoding Standard では Windows-31J のことなので、CP932 で
 * 書かれた明細がそのまま通る。BOM は落とす (最初の欄の頭に紛れ込むと、
 * 見出しの綴りが合わなくなる)。
 */
export function decodeCsv(bytes: ArrayBuffer | Uint8Array, encoding: CsvEncoding): string {
  const text = new TextDecoder(encoding).decode(bytes);
  return text.startsWith("﻿") ? text.slice(1) : text;
}

/**
 * 文字コードの見当をつける。プロファイルを作るときの初期値に使う。
 *
 * BOM があれば UTF-8。無ければ UTF-8 として厳密に読んでみて、読めなければ
 * CP932 とみなす。CP932 のバイト列はまず UTF-8 として通らないので、この順で
 * 取り違えることはほとんど無い。外していれば画面で選び直せる。
 */
export function guessEncoding(bytes: ArrayBuffer | Uint8Array): CsvEncoding {
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (view[0] === 0xef && view[1] === 0xbb && view[2] === 0xbf) return "utf-8";
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(view);
    return "utf-8";
  } catch {
    return "shift_jis";
  }
}

/**
 * 表に開く。返るのは行ごとの欄の並びで、加工はしない (前後の空白も残す)。
 *
 * 行に切ってから欄に割るのではなく、頭から一文字ずつ見る。引用の中に改行が
 * 入る明細が実際にあるため (海外での利用に、換算レートが三行で入っていた)。
 *
 * バイト列のまま行に切ってはいけないのも同じところに効く。CP932 の二バイト
 * 文字の下位バイトには 0x0a や 0x85 が現れるので (`Ｓａｍｐｌｅ` の `ｅ` が
 * 0x82 0x85)、切ってから読むと文字の途中で割れる。だからこの関数は
 * `decodeCsv` を通した文字列だけを受ける。
 *
 * 壊れた引用 (閉じないまま終わる、閉じた後に文字が続く) では投げない。人が
 * 画面で見て直せばよく、取り込みを止めるほどのことではない。
 */
export function parseCsv(text: string, delimiter: string = ","): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  let index = 0;

  const endField = (): void => {
    row.push(field);
    field = "";
  };
  const endRow = (): void => {
    endField();
    rows.push(row);
    row = [];
  };

  while (index < text.length) {
    const char = text[index];

    if (quoted) {
      if (char === '"') {
        // 引用の中の `""` は一つの `"`。そうでなければ引用の終わり
        if (text[index + 1] === '"') {
          field += '"';
          index += 2;
          continue;
        }
        quoted = false;
        index += 1;
        continue;
      }
      // 欄の中の改行は残す。書き手が CRLF と LF を混ぜてくるので LF に揃える
      if (char === "\r") {
        field += "\n";
        index += text[index + 1] === "\n" ? 2 : 1;
        continue;
      }
      field += char;
      index += 1;
      continue;
    }

    if (char === '"' && field === "") {
      quoted = true;
      index += 1;
      continue;
    }
    if (text.startsWith(delimiter, index)) {
      endField();
      index += delimiter.length;
      continue;
    }
    if (char === "\r" || char === "\n") {
      endRow();
      index += char === "\r" && text[index + 1] === "\n" ? 2 : 1;
      continue;
    }
    field += char;
    index += 1;
  }

  // 最後の行に改行が無いこともある。あったときに空の行を足さないようにもする
  if (field !== "" || row.length > 0 || quoted) endRow();

  return rows;
}
