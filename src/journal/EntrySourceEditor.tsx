import { useCallback, useEffect, useRef } from "react";

import { setDiagnostics } from "@codemirror/lint";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";

import { beancountEditor, toDiagnostics } from "../editor/beancountEditor";
import { useLedger } from "../ledger/ledgerContext";
import type { SourceLocationJson } from "../ledger/rustledger";

/**
 * 一つの記入のテキストを直に書くエディタ。
 *
 * 台帳の誤りは他のファイルまで見ないと分からない (open していない勘定科目、
 * 合わない残高) ので、書いているあいだも、誤りと補完はファイル全文の形に
 * 戻してから見る。返ってきた誤りの行は、窓に見えている範囲の行に直して下線を
 * 引く。
 */

/** 打鍵が止まってから診断を出し直すまでの待ち時間。 */
const DIAGNOSTICS_DELAY_MS = 200;

export function EntrySourceEditor({
  initial,
  location,
  isEntryPoint,
  draftOf,
  onChange,
  onSave,
  onProblem,
}: {
  /** 開いたときのテキスト。あとから変えても、書きかけは差し替わらない。 */
  initial: string;
  location: SourceLocationJson;
  /** 入口ファイルか。ファイル名の付かない誤りはここに出す。 */
  isEntryPoint: boolean;
  /** 書いているブロックを、ファイル全文の形に戻す関数。 */
  draftOf(block: string): string;
  onChange(block: string): void;
  onSave(): void;
  /** 誤りを見に行けなかったときに呼び出す関数。 */
  onProblem(message: string): void;
}) {
  const { check, complete } = useLedger();
  const host = useRef<HTMLDivElement | null>(null);
  const view = useRef<EditorView | null>(null);

  /** 書きかけの誤りを見て、下線を引き直す。 */
  const inspect = useCallback(
    async (block: string) => {
      let errors;
      try {
        errors = await check(location.file, draftOf(block));
      } catch (error: unknown) {
        // 誤りを見に行けなかったこと自体を伝える。閉じたあとなら黙る
        if (view.current === null) return;
        onProblem(error instanceof Error ? error.message : String(error));
        return;
      }
      const editor = view.current;
      // 返ってくるまでに書き換わっていたら、次の回に任せる
      if (editor === null || editor.state.doc.toString() !== block) return;
      editor.dispatch(
        setDiagnostics(
          editor.state,
          toDiagnostics(editor.state.doc, errors, {
            path: location.file,
            isEntryPoint,
            // 窓が占めるのは、いま書いている行数の分。書き足せば下にずれる
            fromLine: location.line,
            toLine: location.line + editor.state.doc.lines - 1,
          }),
        ),
      );
    },
    [check, draftOf, isEntryPoint, location.file, location.line, onProblem],
  );

  /** エディタを作り直さないので、外から渡る値は ref 越しに最新を参照する。 */
  const latest = useRef({ inspect, complete, draftOf, onChange, onSave });
  useEffect(() => {
    latest.current = { inspect, complete, draftOf, onChange, onSave };
  }, [inspect, complete, draftOf, onChange, onSave]);

  useEffect(() => {
    const parent = host.current;
    if (parent === null) return;

    let timer: ReturnType<typeof setTimeout> | undefined;
    const editor = new EditorView({
      parent,
      state: EditorState.create({
        doc: initial,
        extensions: beancountEditor({
          // 補完は台帳の全文で引く。窓の行は、その中の何行目かに直して渡す
          complete: (source, line, character) =>
            latest.current.complete(
              latest.current.draftOf(source),
              line + location.line - 1,
              character,
            ),
          save: () => latest.current.onSave(),
          onChange: (block) => {
            latest.current.onChange(block);
            if (timer !== undefined) clearTimeout(timer);
            timer = setTimeout(
              () => void latest.current.inspect(block),
              DIAGNOSTICS_DELAY_MS,
            );
          },
          // 数行だけを出すので、行番号は置かない
          lineNumbers: false,
        }),
      }),
    });
    view.current = editor;
    editor.focus();
    // 開いた時点の誤りも、書き足すのを待たずに出す
    void latest.current.inspect(editor.state.doc.toString());

    return () => {
      if (timer !== undefined) clearTimeout(timer);
      editor.destroy();
      view.current = null;
    };
    // エディタは開いたまま作り直さない (書きかけが消える)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return <div className="entry-source-editor" ref={host} />;
}
