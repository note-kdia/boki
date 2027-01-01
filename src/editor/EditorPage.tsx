import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import { useSearchParams } from "react-router-dom";

import { setDiagnostics } from "@codemirror/lint";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";

import { useLedger } from "../ledger/ledgerContext";
import { useBokiOptions } from "../ledger/useBokiOptions";
import type { FileMap } from "../ledger/rustledger";
import { ConfirmDialog } from "../ui/ConfirmDialog";
import type { Messages } from "../ui/messages";
import { useMessages } from "../ui/useMessages";
import { beancountEditor, toDiagnostics } from "./beancountEditor";

/**
 * 台帳のテキストを直に書く画面。
 *
 * 保存は、利用者が保存を押したときだけ行う。台帳の組み直しは `save` が行い、
 * この画面はテキストを `save` に渡すところまでを受け持つ。
 *
 * 開くテキストは context から受け取る (保存領域を直に開かない)。正はあくまで
 * IndexedDB のテキストで、エディタが持つのは書きかけの写しだけ。
 *
 * 誤りの下線は、いま画面にある文字に対して引く。打鍵が止まったら書きかけの
 * テキストで台帳を組み、誤りだけを取り出す (誤りの画面は保存済みの台帳の誤りを
 * 出す)。
 */

/** 打鍵が止まってから診断を出し直すまでの待ち時間。 */
const DIAGNOSTICS_DELAY_MS = 200;

export function EditorPage() {
  const { state } = useLedger();
  const m = useMessages();

  if (state.status === "loading") {
    return <p className="notice">{m.status.loading}</p>;
  }
  if (state.status === "failed") {
    return <p className="notice error">{state.message}</p>;
  }

  return (
    <EditorPane files={state.files} entryPoint={state.snapshot.entryPoint} />
  );
}

function EditorPane({
  files,
  entryPoint,
}: {
  files: FileMap;
  entryPoint: string;
}) {
  const m = useMessages();
  const [params, setParams] = useSearchParams();
  const [unsaved, setUnsaved] = useState(false);
  const [pendingPath, setPendingPath] = useState<string | undefined>(undefined);

  const requested = params.get("file");
  // 指定されたファイルが無ければ入口に戻す (消えたパスを指す URL も開ける)
  const path = requested !== null && requested in files ? requested : entryPoint;
  const lineParam = Number(params.get("line"));
  const targetLine =
    Number.isInteger(lineParam) && lineParam > 0 ? lineParam : undefined;
  const paths = Object.keys(files).sort();

  // 書きかけのまま閉じられそうなときは引き止める
  useEffect(() => {
    if (!unsaved) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [unsaved]);

  const moveTo = (next: string) => {
    const nextParams = new URLSearchParams();
    nextParams.set("file", next);
    setParams(nextParams, { replace: true });
    setUnsaved(false);
  };

  const select = (next: string) => {
    if (next === path) return;
    // 書きかけを黙って捨てない
    if (unsaved) {
      setPendingPath(next);
      return;
    }
    moveTo(next);
  };

  return (
    <div className="editor">
      <nav className="file-list" aria-label={m.editor.files}>
        <ul>
          {paths.map((candidate) => (
            <li key={candidate}>
              <button
                type="button"
                aria-current={candidate === path}
                onClick={() => select(candidate)}
              >
                {candidate}
                {candidate === entryPoint && (
                  // 入口ファイルの目印。beancount の綴りのままにして訳さない
                  <span className="badge">main</span>
                )}
              </button>
            </li>
          ))}
        </ul>
      </nav>
      <FileEditor
        key={path}
        path={path}
        text={files[path] ?? ""}
        targetLine={targetLine}
        isEntryPoint={path === entryPoint}
        onUnsavedChange={setUnsaved}
        m={m}
      />
      {pendingPath !== undefined && (
        <ConfirmDialog
          message={m.editor.discard}
          confirmLabel={m.confirm.discard}
          cancelLabel={m.confirm.cancel}
          danger
          onCancel={() => setPendingPath(undefined)}
          onConfirm={() => {
            const next = pendingPath;
            setPendingPath(undefined);
            moveTo(next);
          }}
        />
      )}
    </div>
  );
}

/**
 * 1 ファイル分のエディタ。書きかけのテキストが別のファイルに移らないよう、
 * 開いているファイルが変わるたびに作り直す (`key` に path を渡している)。
 */
function FileEditor({
  path,
  text,
  targetLine,
  isEntryPoint,
  onUnsavedChange,
  m,
}: {
  path: string;
  text: string;
  /** URL の `line` クエリで指定されたジャンプ先行 (1始まり)。 */
  targetLine?: number;
  isEntryPoint: boolean;
  onUnsavedChange: (unsaved: boolean) => void;
  m: Messages;
}) {
  const { save, check, complete } = useLedger();
  const { options } = useBokiOptions();
  const host = useRef<HTMLDivElement | null>(null);
  const view = useRef<EditorView | null>(null);
  /** 最後に保存したテキスト。ここと違えば書きかけ。 */
  const saved = useRef(text);
  const [unsaved, setUnsaved] = useState(false);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | undefined>(undefined);

  const commit = useCallback(async () => {
    const editor = view.current;
    if (editor === null) return;
    const written = editor.state.doc.toString();
    if (written === saved.current) return;

    setSaving(true);
    setProblem(undefined);
    try {
      await save(path, written);
      saved.current = written;
      // 保存を待つあいだにも利用者が書き足せるので、未保存かどうかを
      // 今のテキストで判定し直す
      const now = view.current?.state.doc.toString() ?? written;
      setUnsaved(now !== written);
      onUnsavedChange(now !== written);
    } catch (error: unknown) {
      setProblem(error instanceof Error ? error.message : String(error));
    } finally {
      setSaving(false);
    }
  }, [onUnsavedChange, path, save]);

  /** 誤りを見てもらっている最中か。走らせるのは常に 1 本だけにする。 */
  const looking = useRef(false);
  /** 見ているあいだに書き足された、次に見るテキスト。 */
  const waiting = useRef<string | undefined>(undefined);

  const inspect = useCallback(
    async (written: string) => {
      // 走っている最中なら、いちばん新しいテキストだけを後に回す
      if (looking.current) {
        waiting.current = written;
        return;
      }
      looking.current = true;
      try {
        let target: string | undefined = written;
        while (target !== undefined) {
          const seen: string = target;
          const errors = await check(path, seen);
          const editor = view.current;
          // 返ってくるまでに書き換わっていたら、新しいほうで見直す
          if (editor !== null && editor.state.doc.toString() === seen) {
            editor.dispatch(
              setDiagnostics(
                editor.state,
                toDiagnostics(editor.state.doc, errors, { path, isEntryPoint }),
              ),
            );
          }
          target = waiting.current;
          waiting.current = undefined;
        }
      } catch (error: unknown) {
        setProblem(error instanceof Error ? error.message : String(error));
      } finally {
        looking.current = false;
        waiting.current = undefined;
      }
    },
    [check, isEntryPoint, path],
  );

  // エディタを作り直さないので、外から渡る関数は ref 越しに最新を参照する
  const latestCommit = useRef(commit);
  const latestInspect = useRef(inspect);
  const latestComplete = useRef(complete);
  const notify = useRef(onUnsavedChange);
  const initial = useRef(text);
  useEffect(() => {
    latestCommit.current = commit;
    latestInspect.current = inspect;
    latestComplete.current = complete;
    notify.current = onUnsavedChange;
  }, [commit, complete, inspect, onUnsavedChange]);

  useEffect(() => {
    const parent = host.current;
    if (parent === null) return;

    // 打鍵が止まってから、まとめて一度だけ誤りを見る
    let timer: ReturnType<typeof setTimeout> | undefined;
    const scheduleInspect = (written: string) => {
      if (timer !== undefined) clearTimeout(timer);
      timer = setTimeout(
        () => void latestInspect.current(written),
        DIAGNOSTICS_DELAY_MS,
      );
    };

    const editor = new EditorView({
      parent,
      state: EditorState.create({
        doc: initial.current,
        extensions: beancountEditor({
          complete: (source, line, character) =>
            latestComplete.current(source, line, character),
          save: () => void latestCommit.current(),
          onChange: (written) => {
            const dirty = written !== saved.current;
            setUnsaved(dirty);
            notify.current(dirty);
            scheduleInspect(written);
          },
        }),
      }),
    });
    view.current = editor;
    // 開いた時点の誤りも、書き足すのを待たずに出す
    void latestInspect.current(initial.current);

    return () => {
      if (timer !== undefined) clearTimeout(timer);
      editor.destroy();
      view.current = null;
    };
  }, []);

  // エラー画面などから `?line=` 付きで開かれたときは該当行へ移動する
  useEffect(() => {
    const editor = view.current;
    if (editor === null || targetLine === undefined) return;
    const clamped = Math.min(Math.max(1, targetLine), editor.state.doc.lines);
    const pos = editor.state.doc.line(clamped).from;
    editor.dispatch({
      selection: { anchor: pos },
      effects: EditorView.scrollIntoView(pos, { y: "center" }),
    });
    editor.focus();
  }, [targetLine]);

  return (
    <section className="editor-pane">
      <header className="editor-bar">
        <h2>
          <code>{path}</code>
        </h2>
        <button
          type="button"
          disabled={!unsaved || saving}
          onClick={() => void commit()}
        >
          {saving ? m.editor.saving : m.editor.save}
        </button>
      </header>
      {problem !== undefined && <p className="notice error">{problem}</p>}
      {/*
        通貨を揃える桁の目印。線は styles.css が引く。CodeMirror の設定には
        入れない (桁が変わるたびにエディタを組み直さずに済む)。
      */}
      <div
        className="editor-host"
        ref={host}
        style={
          { "--currency-column": options.currencyColumn } as CSSProperties
        }
      />
    </section>
  );
}
