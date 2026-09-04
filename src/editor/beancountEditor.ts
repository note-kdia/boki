import { autocompletion } from "@codemirror/autocomplete";
import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { indentUnit } from "@codemirror/language";
import { lintGutter, type Diagnostic } from "@codemirror/lint";
import type { Extension, Line, Text } from "@codemirror/state";
import {
  EditorView,
  highlightActiveLine,
  highlightActiveLineGutter,
  keymap,
  lineNumbers,
  type KeyBinding,
} from "@codemirror/view";

import type {
  BeancountError,
  EditorCompletionResult,
} from "../ledger/rustledger";
import { beancount } from "./beancountLanguage";
import { beancountCompletions } from "./completion";

/**
 * beancount を書く CodeMirror の中身。
 *
 * 台帳のテキストを打つ場所は一つではない (ファイルを開くエディタと、仕訳帳から
 * 開く記入の窓)。どちらでも同じように書けるように、言語・補完・キー・誤りの
 * 見せ方はここに集める。全画面共通のキーバインドを足すときも、足すのはここ。
 *
 * 画面ごとに違うもの (書きかけをどう持つか、保存が何をするか、周りの見た目) は
 * ここには入れない。保存は「押されたら呼ぶもの」として受け取るだけにする。
 */

export type BeancountEditorOptions = {
  /** 書きかけの位置に入れられるものを挙げる。行と桁は 0 から数える。 */
  complete(
    source: string,
    line: number,
    character: number,
  ): Promise<EditorCompletionResult>;
  /** Mod-s と、画面の保存ボタンが呼ぶもの。 */
  save(): void;
  /** 打つたびに呼ばれる。書きかけの全文が渡る。 */
  onChange(written: string): void;
  /** 行番号を出すか。窓のように狭い場所では落とす。 */
  lineNumbers?: boolean;
  /**
   * 画面だけのキー。共通のキーより先に並ぶので、同じキーならこちらが勝つ。
   */
  keys?: readonly KeyBinding[];
};

export function beancountEditor({
  complete,
  save,
  onChange,
  lineNumbers: withLineNumbers = true,
  keys = [],
}: BeancountEditorOptions): Extension[] {
  return [
    ...(withLineNumbers ? [lineNumbers(), highlightActiveLineGutter()] : []),
    lintGutter(),
    highlightActiveLine(),
    history(),
    indentUnit.of("  "),
    beancount(),
    autocompletion({ override: [beancountCompletions(complete)] }),
    keymap.of([
      ...keys,
      {
        key: "Mod-s",
        preventDefault: true,
        run: () => {
          save();
          return true;
        },
      },
      ...historyKeymap,
      ...defaultKeymap,
    ]),
    EditorView.updateListener.of((update) => {
      if (!update.docChanged) return;
      onChange(update.state.doc.toString());
    }),
  ];
}

/**
 * 台帳の誤りを、開いているテキストの下線に直す。
 *
 * 行と桁は 1 から数える。範囲を持って返ってきた誤り (パースエラーはたいてい
 * 桁まで分かる) はそのまま尊重し、範囲の無い誤りは directive 全体に引く。
 *
 * 検証エラーは directive 単位でしか位置を持たない。たとえば open していない
 * 勘定科目を posting に書いても、返ってくるのは取引の見出しの行だけで、どの
 * posting が悪いかは分からない。見出しの行にだけ下線を引くと「その行が悪い」
 * と読めてしまうので、rustledger が知っている粒度どおりに塊で引く。
 *
 * 開いているのがファイルの一部 (記入の窓) なら、誤りの行はファイルの行番号で
 * 返ってくる。`fromLine` と `toLine` にその範囲を渡すと、見えている行に直し、
 * 範囲の外の誤り (別の仕訳の誤り、行の分からない誤り) は落とす。範囲を渡さない
 * ときはファイル全体を開いているとみなし、行の分からない誤りは先頭に引く。
 */
export function toDiagnostics(
  doc: Text,
  errors: readonly BeancountError[],
  {
    path,
    isEntryPoint,
    fromLine = 1,
    toLine,
  }: {
    path: string;
    isEntryPoint: boolean;
    fromLine?: number;
    toLine?: number;
  },
): Diagnostic[] {
  const shift = fromLine - 1;

  return errors
    .filter(
      (error) => error.file === path || (error.file === null && isEntryPoint),
    )
    .filter(
      (error) =>
        toLine === undefined ||
        (error.line !== null && error.line >= fromLine && error.line <= toLine),
    )
    .map((error) => {
      const line = doc.line(clamp((error.line ?? 1) - shift, 1, doc.lines));
      const from = clamp(line.from + (error.column ?? 1) - 1, line.from, line.to);
      const end =
        error.end_line !== null && error.end_column !== null
          ? clamp(
              doc.line(clamp(error.end_line - shift, 1, doc.lines)).from +
                error.end_column -
                1,
              from,
              doc.length,
            )
          : directiveEnd(doc, line);

      return {
        from,
        to: end > from ? end : line.to,
        severity: error.severity,
        source: [error.phase, error.code].filter((part) => part).join(" "),
        message:
          error.hint === null ? error.message : `${error.message}\n${error.hint}`,
      };
    });
}

/**
 * directive の終わり。続くインデント行 (空白で始まる、空でない行) までを
 * ひと塊とみなす。空行か、インデントの無い行に当たったら閉じる。
 */
function directiveEnd(doc: Text, start: Line): number {
  let end = start.to;
  for (let number = start.number + 1; number <= doc.lines; number++) {
    const line = doc.line(number);
    if (!/^\s+\S/.test(line.text)) break;
    end = line.to;
  }
  return end;
}

function clamp(value: number, low: number, high: number): number {
  return Math.min(Math.max(value, low), high);
}
