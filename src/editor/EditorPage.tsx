import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import { useSearchParams } from "react-router-dom";

import { autocompletion } from "@codemirror/autocomplete";
import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { indentUnit } from "@codemirror/language";
import { lintGutter, setDiagnostics, type Diagnostic } from "@codemirror/lint";
import { EditorState, type Line, type Text } from "@codemirror/state";
import {
  EditorView,
  highlightActiveLine,
  highlightActiveLineGutter,
  keymap,
  lineNumbers,
} from "@codemirror/view";

import { useLedger } from "../ledger/ledgerContext";
import { useBokiOptions } from "../ledger/useBokiOptions";
import type { BeancountError, FileMap } from "../ledger/rustledger";
import type { Messages } from "../ui/messages";
import { useMessages } from "../ui/useMessages";
import { beancount } from "./beancountLanguage";
import { beancountCompletions } from "./completion";

/**
 * 台帳のテキストを直に書く画面。
 *
 * 保存は押したときだけ行う。書いている途中の状態は台帳ではないので、勝手に
 * 保存して仕訳帳を壊さない。保存すると `save` が組み直しまで面倒を見るので、
 * ここは「テキストを預ける」ことだけを受け持つ。
 *
 * 開くテキストは context から受け取る (保存領域を直に開かない)。正はあくまで
 * IndexedDB のテキストで、エディタが持つのは書きかけの写しだけ。
 *
 * 誤りの下線は「いま画面にある文字」に対するもので、保存済みの台帳ではない。
 * 書いた先から誤りが分かるように、打鍵が止まったら書きかけのまま台帳を組んで
 * 誤りだけを見る (誤りページのほうは保存済みの台帳を見せる)。
 */

/** 診断を出し直すまでの待ち時間。打鍵のたびに台帳を組み直さないため。 */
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

  const requested = params.get("file");
  // 指定されたファイルが無ければ入口に戻す (消えたパスを指す URL も開ける)
  const path = requested !== null && requested in files ? requested : entryPoint;
  const paths = Object.keys(files).sort();

  // 書きかけのまま閉じられそうなときは引き止める
  useEffect(() => {
    if (!unsaved) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [unsaved]);

  const select = (next: string) => {
    if (next === path) return;
    // 書きかけを黙って捨てない
    if (unsaved && !window.confirm(m.editor.discard)) return;
    const params = new URLSearchParams();
    params.set("file", next);
    setParams(params, { replace: true });
    setUnsaved(false);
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
        isEntryPoint={path === entryPoint}
        onUnsavedChange={setUnsaved}
        m={m}
      />
    </div>
  );
}

/**
 * 1 ファイル分のエディタ。開いているファイルが変わるたびに作り直す
 * (`key` を渡している) ので、書きかけのテキストが別のファイルに移らない。
 */
function FileEditor({
  path,
  text,
  isEntryPoint,
  onUnsavedChange,
  m,
}: {
  path: string;
  text: string;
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
      // 保存を待つあいだにも書き足せるので、今のテキストで判じ直す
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
                toDiagnostics(editor.state.doc, errors, path, isEntryPoint),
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

  // エディタは作り直さないので、外から来るものは ref 越しに最新を見る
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
        extensions: [
          lineNumbers(),
          lintGutter(),
          highlightActiveLineGutter(),
          highlightActiveLine(),
          history(),
          indentUnit.of("  "),
          beancount(),
          autocompletion({
            override: [
              beancountCompletions((source, line, character) =>
                latestComplete.current(source, line, character),
              ),
            ],
          }),
          keymap.of([
            {
              key: "Mod-s",
              preventDefault: true,
              run: () => {
                void latestCommit.current();
                return true;
              },
            },
            ...historyKeymap,
            ...defaultKeymap,
          ]),
          EditorView.updateListener.of((update) => {
            if (!update.docChanged) return;
            const written = update.state.doc.toString();
            const dirty = written !== saved.current;
            setUnsaved(dirty);
            notify.current(dirty);
            scheduleInspect(written);
          }),
        ],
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

/**
 * 台帳の誤りを、開いているファイルの下線に直す。
 *
 * 行と桁は 1 から数える。範囲を持って返ってきた誤り (パースエラーはたいてい
 * 桁まで分かる) はそのまま尊重し、範囲の無い誤りは directive 全体に引く。
 *
 * 検証エラーは directive 単位でしか位置を持たない。たとえば open していない
 * 勘定科目を posting に書いても、返ってくるのは取引の見出しの行だけで、どの
 * posting が悪いかは分からない。見出しの行にだけ下線を引くと「その行が悪い」
 * と読めてしまうので、rustledger が知っている粒度どおりに塊で引く。
 */
function toDiagnostics(
  doc: Text,
  errors: readonly BeancountError[],
  path: string,
  isEntryPoint: boolean,
): Diagnostic[] {
  return errors
    .filter(
      (error) =>
        error.file === path || (error.file === null && isEntryPoint),
    )
    .map((error) => {
      const line = doc.line(clamp(error.line ?? 1, 1, doc.lines));
      const from = clamp(line.from + (error.column ?? 1) - 1, line.from, line.to);
      const end =
        error.end_line !== null && error.end_column !== null
          ? clamp(
              doc.line(clamp(error.end_line, 1, doc.lines)).from +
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
          error.hint === null
            ? error.message
            : `${error.message}\n${error.hint}`,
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
