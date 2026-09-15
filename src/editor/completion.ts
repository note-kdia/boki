import type {
  Completion,
  CompletionResult,
  CompletionSource,
} from "@codemirror/autocomplete";

import type {
  EditorCompletion,
  EditorCompletionResult,
} from "../ledger/rustledger";

/**
 * 補完の候補を CodeMirror に渡す。
 *
 * 何を出すかは rustledger が決める。書いている位置の文脈 (勘定科目を待って
 * いるのか、通貨なのか) を判じるのは台帳の側の仕事で、boki はその答えを
 * 画面に載せるだけにする。候補は組んである台帳を横断して集まるので、別の
 * ファイルで open した勘定科目も挙がる。
 */

/** 書きかけのテキストの、ある位置に入れられるものを挙げる。 */
export type CompleteAt = (
  source: string,
  line: number,
  character: number,
) => Promise<EditorCompletionResult>;

/**
 * 補完で置き換える範囲に含める字。勘定科目のコロン、タグの `#`、リンクの
 * `^` まで一続きに見る (CodeMirror の既定の語の切り方ではコロンで切れる)。
 * 非 ASCII は勘定科目の区分に書けるので、まとめて含める (`カラオケ・スタジオ`)。
 */
const WORD = /[A-Za-z0-9:#^_\-.'"\u{80}-\u{10FFFF}]/u;

/** 候補の種別を、CodeMirror の見た目の型に読み替える。 */
const KINDS: Record<EditorCompletion["kind"], string> = {
  keyword: "keyword",
  account: "class",
  accountsegment: "namespace",
  currency: "type",
  payee: "text",
  date: "constant",
  text: "text",
  tag: "property",
  link: "property",
};

/**
 * 補完で置き換わる範囲の始まり。
 *
 * rustledger は勘定科目の途中では続きの区分だけを返す (`Expenses:Re` まで
 * 打つと `context` は `account_segment:Expenses:` で、候補は `Rent`)。この
 * ときは最後のコロンから後ろだけを置き換える。それ以外は候補が名前の全体
 * なので、書きかけの語を丸ごと置き換える。
 */
export function completionStart(
  text: string,
  cursor: number,
  context = "",
): number {
  let start = cursor;
  while (start > 0 && WORD.test(text[start - 1])) start--;

  if (context.startsWith("account_segment:")) {
    const colon = text.lastIndexOf(":", cursor - 1);
    if (colon >= start) return colon + 1;
  }
  return start;
}

export function beancountCompletions(complete: CompleteAt): CompletionSource {
  return async (context): Promise<CompletionResult | null> => {
    const line = context.state.doc.lineAt(context.pos);
    const column = context.pos - line.from;

    // 何も打っていないところでは、呼ばれたときだけ出す (勝手には出さない)
    if (completionStart(line.text, column) === column && !context.explicit) {
      return null;
    }

    const result = await complete(
      context.state.doc.toString(),
      // rustledger は行も桁も 0 から数える
      line.number - 1,
      column,
    );
    if (context.aborted || result.completions.length === 0) return null;

    return {
      from: line.from + completionStart(line.text, column, result.context),
      options: result.completions.map(toOption),
      // 続けて打っているあいだは手元で絞る。コロンを打つと区分が変わるので、
      // そこでは取り直す。
      validFor: /^[A-Za-z0-9_\-.'\u{80}-\u{10FFFF}]*$/u,
    };
  };
}

function toOption(completion: EditorCompletion): Completion {
  return {
    label: completion.label,
    detail: completion.detail,
    type: KINDS[completion.kind],
    // 入れる文字が見出しと違うものだけ、入れる文字を指定する
    apply:
      completion.insert_text !== undefined &&
      completion.insert_text !== completion.label
        ? completion.insert_text
        : undefined,
  };
}
