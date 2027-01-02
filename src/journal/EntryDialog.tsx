import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useNavigate } from "react-router-dom";

import { parseErrors } from "../entry/addEntry";
import { EntryFields } from "../entry/EntryFields";
import { initialForm } from "../entry/entryFormState";
import { collectSuggestions } from "../entry/suggestions";
import { useEntryFields } from "../entry/useEntryFields";
import { useLedger } from "../ledger/ledgerContext";
import type { DirectiveJson, SourceLocationJson } from "../ledger/rustledger";
import { useBokiOptions } from "../ledger/useBokiOptions";
import type { LedgerSnapshot } from "../ledger/worker/protocol";
import { ConfirmDialog } from "../ui/ConfirmDialog";
import { useUnsavedWork } from "../ui/unsavedWork";
import { useMessages } from "../ui/useMessages";
import {
  editedContent,
  findEditedDirective,
  formatEditedBlock,
  formFromEntry,
  postingSourceIds,
  type Preserved,
} from "./editEntry";
import { EntrySourceEditor } from "./EntrySourceEditor";
import { readBlock, removeBlock, replaceBlock } from "./entryText";

/**
 * 仕訳帳の行から開く、台帳の該当箇所の窓。
 *
 * 出すのはその記入が占める行だけで、ファイル全体ではない。フォームで編集するか、
 * 台帳のテキストを直に書くかを選べ、切り替えても書きかけは引き継ぐ。フォームに
 * 欄の無い書き方の記入は、テキストでだけ編集できる。
 *
 * 見出しは `main.beancount:9-11` の形で、ファイル名と行番号をそのまま出す。
 */

type EntryDialogProps = {
  location: SourceLocationJson;
  /** フォームの欄に写し、複製するときは記入フォームへ持っていく中身。 */
  directive: DirectiveJson;
  /** そのファイルの本文。切り出しと差し戻しはこの窓の中でやる。 */
  text: string;
  /** 入口ファイルか。ファイル名の付かない誤りはここに出す。 */
  isEntryPoint: boolean;
  onClose(): void;
};

/** フォームの欄のもとになった記入。欄を書き換えるまでは、このテキストのまま扱う。 */
type FormSource = {
  block: string;
  preserved: Preserved;
  /** 写した直後の欄の中身。ここと違えば、欄を書き換えてある。 */
  content: string;
};

/** フォームの送信ボタンは `<form>` の外 (窓の下の並び) にあるので、id で結ぶ。 */
const FORM_ID = "entry-edit-form";

export function EntryDialog(props: EntryDialogProps) {
  const { state } = useLedger();
  // 窓は読めた台帳の行から開く。台帳を切り替えている途中は何も出さない
  if (state.status !== "ready") return null;
  return <LoadedEntryDialog {...props} snapshot={state.snapshot} />;
}

function LoadedEntryDialog({
  location,
  directive,
  text,
  isEntryPoint,
  onClose,
  snapshot,
}: EntryDialogProps & { snapshot: LedgerSnapshot }) {
  const { save, check, parse, accountOrder } = useLedger();
  const { options } = useBokiOptions();
  const navigate = useNavigate();
  const m = useMessages();
  const roots = snapshot.accountRoots;

  const dialog = useRef<HTMLDialogElement>(null);
  const formElement = useRef<HTMLFormElement>(null);

  /** 開いたときのファイル本文と、記入のテキスト。 */
  const [openedText] = useState(text);
  const [openedBlock] = useState(() => readBlock(text, location));
  const [opened] = useState(() => formFromEntry(directive, openedBlock));

  const [mode, setMode] = useState<"form" | "text">(
    opened === undefined ? "text" : "form",
  );
  const [source, setSource] = useState<FormSource | undefined>(
    opened && {
      block: openedBlock,
      preserved: opened.preserved,
      content: editedContent(opened.form),
    },
  );
  /** テキストモードに入ったときのテキストと、いまのテキスト。 */
  const [entered, setEntered] = useState(openedBlock);
  const [written, setWritten] = useState(openedBlock);

  const [saving, setSaving] = useState(false);
  const [switching, setSwitching] = useState(false);
  const [problem, setProblem] = useState<string | undefined>(undefined);
  const [confirming, setConfirming] = useState<"remove" | "discard" | undefined>(
    undefined,
  );
  const fields = useEntryFields(
    formElement,
    () => opened?.form ?? initialForm(""),
    roots,
    () => setProblem(undefined),
  );
  const suggestions = useMemo(
    () =>
      collectSuggestions(
        snapshot.directives,
        snapshot.options,
        accountOrder,
        roots,
      ),
    [snapshot, accountOrder, roots],
  );

  const formDirty =
    source !== undefined && editedContent(fields.form) !== source.content;
  /**
   * フォームが表すテキスト。欄を書き換えるまでは元のテキストを返し、台帳の書き方
   * (桁の揃え方など) に触れない。
   */
  const formBlock = (): string => {
    if (source === undefined) return openedBlock;
    if (!formDirty) return source.block;
    return formatEditedBlock(
      fields.draft,
      source.preserved,
      postingSourceIds(fields.form),
      { currencyColumn: options.currencyColumn },
    );
  };

  const unsaved =
    mode === "text"
      ? written !== openedBlock
      : formDirty || (source !== undefined && source.block !== openedBlock);
  useUnsavedWork(unsaved || saving);

  /** 窓で書いているブロックを、ファイル全文の形に戻す。 */
  const draftOf = useCallback(
    (block: string) => replaceBlock(openedText, location, block),
    [location, openedText],
  );

  /** 待っているあいだに変わる値。待ったあとで、保存や切り替えを続けてよいかを見る。 */
  const latest = useRef({ text, written });
  useEffect(() => {
    latest.current = { text, written };
  }, [text, written]);

  // エディタが焦点を取るより先に窓を開く (開いていない窓の中には焦点が移らない)
  useLayoutEffect(() => {
    dialog.current?.showModal();
    // showModal() は先頭のボタンに焦点を当てるので、窓そのものへ移す
    dialog.current?.focus();
  }, []);

  /**
   * 書き換えたファイルを預ける。保存できたら窓は閉じる。
   *
   * 開いているあいだに台帳が変わっていたら、書き戻す先が違う。黙って上書き
   * せず、開き直してもらう (git の restore や別の画面の保存と競合した場合)。
   */
  const write = async (next: string) => {
    if (latest.current.text !== openedText) {
      setProblem(m.journal.stale);
      setSaving(false);
      return;
    }

    setSaving(true);
    setProblem(undefined);
    try {
      await save(location.file, next);
      onClose();
    } catch (error: unknown) {
      setProblem(describe(error));
      setSaving(false);
    }
  };

  const commitText = async () => {
    if (!unsaved || saving || switching) return;
    await write(draftOf(written));
  };

  /** 欄を確かめ、組み立てたテキストが台帳として読めることを見てから保存する。 */
  const commitForm = async () => {
    if (!unsaved || saving) return;
    if (!fields.validate()) return;

    const next = draftOf(formBlock());
    setSaving(true);
    setProblem(undefined);
    try {
      const broken = parseErrors(await check(location.file, next));
      if (broken.length > 0) {
        const reason =
          parseErrors(snapshot.errors).length > 0
            ? m.entry.ledgerBroken
            : m.entry.generatedBroken;
        setProblem([reason, ...broken.map(({ message }) => message)].join("\n"));
        setSaving(false);
        return;
      }
    } catch (error: unknown) {
      setProblem(describe(error));
      setSaving(false);
      return;
    }
    await write(next);
  };

  const showText = () => {
    if (mode === "text" || saving) return;
    const block = formBlock();
    setEntered(block);
    setWritten(block);
    setProblem(undefined);
    setMode("text");
  };

  /**
   * フォームに戻す。テキストを書き換えてあれば、台帳に読ませた結果を欄に写す。
   * 写せないあいだはテキストのまま残し、理由を出す。
   */
  const showForm = async () => {
    if (mode === "form" || opened === undefined || saving || switching) return;
    setProblem(undefined);
    if (written === entered) {
      setMode("form");
      return;
    }

    const block = written;
    setSwitching(true);
    try {
      const { directives, errors } = await parse(location.file, draftOf(block));
      // 待っているあいだに書き足していたら、読んだ結果はもう古い
      if (latest.current.written !== block) return;

      const [broken] = parseErrors(errors);
      if (broken !== undefined) {
        setProblem(m.journal.formParseFailed(broken.message));
        return;
      }
      const edited = findEditedDirective(directives, location, block);
      if (edited === undefined) {
        setProblem(m.journal.formNotOneEntry);
        return;
      }
      const next = formFromEntry(edited, block);
      if (next === undefined) {
        setProblem(m.journal.formUnavailable);
        return;
      }
      fields.replace(next.form);
      setSource({
        block,
        preserved: next.preserved,
        content: editedContent(next.form),
      });
      setMode("form");
    } catch (error: unknown) {
      setProblem(describe(error));
    } finally {
      setSwitching(false);
    }
  };

  /** 記入ごと消す。取り返しはつく (保存のたびにコミットされる) が、必ず確かめる。 */
  const performRemove = async () => {
    setConfirming(undefined);
    await write(removeBlock(openedText, location));
  };

  /**
   * 同じ内容をもう一件書く。ここでは複製せず、記入フォームに中身を渡して移る。
   *
   * 書き足す場所を決めるのも、日付順に置くのも記入フォームの仕事で、この窓は
   * いまある記入を書き換える場所。
   */
  const duplicate = () => {
    navigate("/new", { state: { duplicate: directive } });
  };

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
      tabIndex={-1}
      className="entry-modal"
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
            <code>
              {location.file}:<wbr />
              {at.slice(location.file.length + 1)}
            </code>
          </p>
          <div
            className="entry-source-modes"
            role="group"
            aria-label={m.journal.editMode}
          >
            <button
              type="button"
              aria-pressed={mode === "form"}
              disabled={opened === undefined || saving || switching}
              title={
                opened === undefined ? m.journal.formUnavailable : undefined
              }
              onClick={() => void showForm()}
            >
              {m.journal.formMode}
            </button>
            <button
              type="button"
              aria-pressed={mode === "text"}
              disabled={saving}
              onClick={showText}
            >
              {m.journal.textMode}
            </button>
          </div>
          <button
            type="button"
            className="entry-source-close"
            aria-label={m.journal.close}
            onClick={leave}
          >
            ×
          </button>
        </header>

        {mode === "form" ? (
          <form
            id={FORM_ID}
            className="entry-form"
            ref={formElement}
            onSubmit={(event) => {
              event.preventDefault();
              void commitForm();
            }}
            // 候補の一覧が Enter を受け取る前に見る
            onKeyDownCapture={(event) => {
              if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
              if (!event.metaKey && !event.ctrlKey) return;
              event.preventDefault();
              event.stopPropagation();
              void commitForm();
            }}
          >
            <EntryFields
              fields={fields}
              suggestions={suggestions}
              separator={options.thousandsSeparator}
            />
          </form>
        ) : (
          <EntrySourceEditor
            initial={entered}
            location={location}
            isEntryPoint={isEntryPoint}
            draftOf={draftOf}
            onChange={(block) => {
              setWritten(block);
              setProblem(undefined);
            }}
            onSave={() => void commitText()}
            onProblem={setProblem}
          />
        )}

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
            {mode === "form" ? (
              <button
                key="form"
                type="submit"
                form={FORM_ID}
                className="primary"
                disabled={!unsaved || saving}
              >
                {saving ? m.editor.saving : m.editor.save}
              </button>
            ) : (
              <button
                key="text"
                type="button"
                className="primary"
                disabled={!unsaved || saving || switching}
                onClick={() => void commitText()}
              >
                {saving ? m.editor.saving : m.editor.save}
              </button>
            )}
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

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
