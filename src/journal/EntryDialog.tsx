import { useEffect, useRef } from "react";

import type { SourceLocationJson } from "../ledger/rustledger";
import { useMessages } from "../ui/useMessages";
import { readBlock } from "./entryText";

/**
 * 仕訳帳の行から開く、台帳の該当箇所の窓。
 *
 * 出すのはその記入が占める行だけで、ファイル全体ではない。仕訳帳で見ている
 * 一件を、そのまま台帳のテキストとして確かめられるようにする。
 *
 * 見出しは `main.beancount:9-11` の形。どのファイルの何行目かは台帳を読むうえで
 * そのまま使う言葉なので、言い換えない。
 */

export function EntryDialog({
  location,
  text,
  onClose,
}: {
  location: SourceLocationJson;
  /** そのファイルの本文。切り出しはこの窓の中でやる。 */
  text: string;
  onClose(): void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const m = useMessages();

  useEffect(() => dialog.current?.showModal(), []);

  return (
    <dialog
      ref={dialog}
      className="modal"
      aria-label={m.journal.entryAt(
        location.file,
        location.line,
        location.end_line,
      )}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClick={(event) => {
        if (event.target === dialog.current) onClose();
      }}
    >
      <div className="entry-source">
        <header>
          <h2>
            <code>
              {m.journal.entryAt(
                location.file,
                location.line,
                location.end_line,
              )}
            </code>
          </h2>
          <button type="button" onClick={onClose}>
            {m.journal.close}
          </button>
        </header>
        <pre>{readBlock(text, location)}</pre>
      </div>
    </dialog>
  );
}
