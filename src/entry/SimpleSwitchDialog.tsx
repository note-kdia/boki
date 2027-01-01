import { useEffect, useRef } from "react";

import { useMessages } from "../ui/useMessages";

/**
 * 詳細から簡易へ移る前の確かめ。
 *
 * 簡易には置き場所の無い欄 (摘要・タグ・記号、三つ目の明細など) が打ってある
 * ときだけ出す。何も落ちないときは訊かずに移る。
 */

export function SimpleSwitchDialog({
  onConfirm,
  onCancel,
}: {
  onConfirm(): void;
  onCancel(): void;
}) {
  const m = useMessages();
  const dialog = useRef<HTMLDialogElement>(null);

  useEffect(() => dialog.current?.showModal(), []);

  return (
    <dialog
      ref={dialog}
      className="modal"
      aria-label={m.entry.simple.lost}
      onCancel={(event) => {
        event.preventDefault();
        onCancel();
      }}
    >
      <p>{m.entry.simple.lost}</p>
      <div className="modal-actions">
        <button type="button" onClick={onCancel}>
          {m.entry.simple.keepDetailed}
        </button>
        <button type="button" className="primary" onClick={onConfirm}>
          {m.entry.simple.switchAnyway}
        </button>
      </div>
    </dialog>
  );
}
