import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";

import { setDiagnostics } from "@codemirror/lint";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";

import { beancountEditor, toDiagnostics } from "../editor/beancountEditor";
import { useLedger } from "../ledger/ledgerContext";
import type { DirectiveJson, SourceLocationJson } from "../ledger/rustledger";
import { ConfirmDialog } from "../ui/ConfirmDialog";
import { useUnsavedWork } from "../ui/unsavedWork";
import { useMessages } from "../ui/useMessages";
import { readBlock, removeBlock, replaceBlock } from "./entryText";

/**
 * 仕訳帳の行から開く、台帳の該当箇所の窓。
 *
 * 出すのはその記入が占める行だけで、ファイル全体ではない。
 *
 * 台帳の誤りは他のファイルまで見ないと分からない (open していない勘定科目、
 * 合わない残高) ので、書いているあいだも、誤りと補完はファイル全文の形に
 * 戻してから見る。返ってきた誤りの行は、窓に見えている範囲の行に直して下線を
 * 引く。
 *
 * 見出しは `main.beancount:9-11` の形で、ファイル名と行番号をそのまま出す。
 */

/** 打鍵が止まってから診断を出し直すまでの待ち時間。 */
const DIAGNOSTICS_DELAY_MS = 200;

export function EntryDialog({
  location,
  directive,
  text,
  isEntryPoint,
  onClose,
}: {
  location: SourceLocationJson;
  /** 複製するときに、記入フォームへ持っていく中身。 */
  directive: DirectiveJson;
  /** そのファイルの本文。切り出しと差し戻しはこの窓の中でやる。 */
  text: string;
  /** 入口ファイルか。ファイル名の付かない誤りはここに出す。 */
  isEntryPoint: boolean;
  onClose(): void;
}) {
  const { save, check, complete } = useLedger();
  const navigate = useNavigate();
  const m = useMessages();

  const dialog = useRef<HTMLDialogElement>(null);
  const host = useRef<HTMLDivElement | null>(null);
  const view = useRef<EditorView | null>(null);

  /** 開いたときのファイル本文。保存の直前に、変わっていないかを見る。 */
  const openedText = useRef(text);
  /** 開いたときの記入のテキスト。ここと違えば書きかけ。 */
  const openedBlock = useRef(readBlock(text, location));
  const [unsaved, setUnsaved] = useState(false);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | undefined>(undefined);
  const [confirming, setConfirming] = useState<"remove" | "discard" | undefined>(
    undefined,
  );
  useUnsavedWork(unsaved || saving);

  /** 窓で書いているブロックを、ファイル全文の形に戻す。 */
  const draftOf = useCallback(
    (block: string) => replaceBlock(openedText.current, location, block),
    [location],
  );

  /**
   * エディタを作り直さないので、外から渡る値は ref 越しに最新を参照する。
   * `latestText` は、保存の直前に台帳が変わっていないかを見るのにも使う。
   */
  const latestText = useRef(text);
  const latestCheck = useRef(check);
  const latestComplete = useRef(complete);
  useEffect(() => {
    latestText.current = text;
    latestCheck.current = check;
    latestComplete.current = complete;
  }, [check, complete, text]);

  /**
   * 書き換えたファイルを預ける。保存できたら窓は閉じる。
   *
   * 開いているあいだに台帳が変わっていたら、書き戻す先が違う。黙って上書き
   * せず、開き直してもらう (git の restore や別の画面の保存と競合した場合)。
   */
  const write = useCallback(
    async (next: string) => {
      if (latestText.current !== openedText.current) {
        setProblem(m.journal.stale);
        return;
      }

      setSaving(true);
      setProblem(undefined);
      try {
        await save(location.file, next);
        onClose();
      } catch (error: unknown) {
        setProblem(error instanceof Error ? error.message : String(error));
        setSaving(false);
      }
    },
    [location.file, m, onClose, save],
  );

  const commit = useCallback(async () => {
    const editor = view.current;
    if (editor === null) return;
    await write(draftOf(editor.state.doc.toString()));
  }, [draftOf, write]);

  /** 記入ごと消す。取り返しはつく (保存のたびにコミットされる) が、必ず確かめる。 */
  const performRemove = useCallback(async () => {
    setConfirming(undefined);
    await write(removeBlock(openedText.current, location));
  }, [location, write]);

  /**
   * 同じ内容をもう一件書く。ここでは複製せず、記入フォームに中身を渡して移る。
   *
   * 書き足す場所を決めるのも、日付順に置くのもフォームの仕事で、この窓はテキスト
   * を直す場所。二つの経路で directive を組み立てないよう、フォームに任せる。
   */
  const duplicate = () => {
    navigate("/new", { state: { duplicate: directive } });
  };

  const latestCommit = useRef(commit);
  useEffect(() => {
    latestCommit.current = commit;
  }, [commit]);

  /** 書きかけの誤りを見て、下線を引き直す。 */
  const inspect = useCallback(
    async (block: string) => {
      let errors;
      try {
        errors = await latestCheck.current(location.file, draftOf(block));
      } catch (error: unknown) {
        // 誤りを見に行けなかったこと自体を伝える。窓を閉じたあとなら黙る
        if (view.current === null) return;
        setProblem(error instanceof Error ? error.message : String(error));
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
    [draftOf, isEntryPoint, location.file, location.line],
  );
  const latestInspect = useRef(inspect);
  useEffect(() => {
    latestInspect.current = inspect;
  }, [inspect]);

  useEffect(() => {
    dialog.current?.showModal();

    const parent = host.current;
    if (parent === null) return;

    let timer: ReturnType<typeof setTimeout> | undefined;
    const editor = new EditorView({
      parent,
      state: EditorState.create({
        doc: openedBlock.current,
        extensions: beancountEditor({
          // 補完は台帳の全文で引く。窓の行は、その中の何行目かに直して渡す
          complete: (source, line, character) =>
            latestComplete.current(
              draftOf(source),
              line + location.line - 1,
              character,
            ),
          save: () => void latestCommit.current(),
          onChange: (block) => {
            setUnsaved(block !== openedBlock.current);
            if (timer !== undefined) clearTimeout(timer);
            timer = setTimeout(
              () => void latestInspect.current(block),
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
    void latestInspect.current(openedBlock.current);

    return () => {
      if (timer !== undefined) clearTimeout(timer);
      editor.destroy();
      view.current = null;
    };
    // 窓は開いたまま作り直さない (書きかけが消える)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** 書きかけを黙って捨てない。 */
  const leave = () => {
    if (saving) return;
    if (unsaved) {
      setConfirming("discard");
      return;
    }
    onClose();
  };

  const at = m.journal.entryAt(location.file, location.line, location.end_line);

  return (
    <dialog
      ref={dialog}
      className="modal"
      aria-label={at}
      onCancel={(event) => {
        event.preventDefault();
        leave();
      }}
      onClick={(event) => {
        if (event.target === dialog.current) leave();
      }}
    >
      <div className="entry-source">
        <header>
          {/* どのファイルの何行目を直しているか。台帳を読むときの言い方のまま */}
          <p className="entry-source-at">
            {m.journal.entryFile} <code>{at}</code>
          </p>
          <button
            type="button"
            className="entry-source-close"
            aria-label={m.journal.close}
            onClick={leave}
          >
            ×
          </button>
        </header>
        <div className="entry-source-editor" ref={host} />
        {problem !== undefined && (
          <p className="notice error" role="alert">
            {problem}
          </p>
        )}
        <footer>
          <button type="button" disabled={saving} onClick={duplicate}>
            {m.journal.duplicate}
          </button>
          <div className="entry-source-actions">
            <button
              type="button"
              className="danger"
              disabled={saving}
              onClick={() => setConfirming("remove")}
            >
              {m.journal.remove}
            </button>
            {/* 保存はこの窓の主たる行き先。記入の画面の保存と同じ色で強調する */}
            <button
              type="button"
              className="primary"
              disabled={!unsaved || saving}
              onClick={() => void commit()}
            >
              {saving ? m.editor.saving : m.editor.save}
            </button>
          </div>
        </footer>
      </div>
      {confirming === "remove" && (
        <ConfirmDialog
          message={m.journal.confirmRemove(at)}
          confirmLabel={m.journal.remove}
          cancelLabel={m.confirm.cancel}
          danger
          onCancel={() => setConfirming(undefined)}
          onConfirm={() => void performRemove()}
        />
      )}
      {confirming === "discard" && (
        <ConfirmDialog
          message={m.journal.discard}
          confirmLabel={m.confirm.discard}
          cancelLabel={m.confirm.cancel}
          danger
          onCancel={() => setConfirming(undefined)}
          onConfirm={() => {
            setConfirming(undefined);
            onClose();
          }}
        />
      )}
    </dialog>
  );
}
