import { useEffect, useRef } from "react";

import { useMessages } from "../ui/useMessages";
import { EntryForm } from "./EntryForm";

/**
 * どの画面からでも開く、記入の窓。
 *
 * 出すのは記入の画面と同じフォームで、違うのは書けたあとだけ。連続入力に
 * してあれば開いたままにして続けて打てるようにし、そうでなければ閉じて元の
 * 画面に戻す。
 *
 * 種別を選び替えると欄の数が変わるので、窓は上端を固定し、下へ伸び
 * 縮みさせる。
 *
 * スクロールは <dialog> が受け持ち、見える箱 (`.entry-window`) の overflow は
 * 既定 (visible) のままにして、勘定科目の候補が箱の下端を越えて出るようにする。
 */

export function EntryFormDialog({ onClose }: { onClose(): void }) {
  const m = useMessages();
  const dialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const el = dialog.current;
    if (!el) return;
    el.showModal();
    // showModal() は先頭の「×」ボタンにフォーカスを当てるため、ダイアログ本体へ移す
    el.focus();
  }, []);

  return (
    <dialog
      ref={dialog}
      tabIndex={-1}
      className="entry-modal"
      aria-label={m.entry.add}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClick={(event) => {
        if (event.target === dialog.current) onClose();
      }}
    >
      <div className="entry-window">
        <header>
          <p>{m.entry.add}</p>
          <button
            type="button"
            className="entry-source-close"
            aria-label={m.entry.close}
            onClick={onClose}
          >
            ×
          </button>
        </header>
        <EntryForm
          onSaved={(_saved, { keep }) => {
            if (!keep) onClose();
          }}
        />
      </div>
    </dialog>
  );
}
