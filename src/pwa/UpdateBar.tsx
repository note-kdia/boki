import { Close, InformationFilled } from "@carbon/icons-react";
import { useState } from "react";
import { useLocation } from "react-router-dom";

import { useLedger } from "../ledger/ledgerContext";
import { useHasUnsavedWork } from "../ui/unsavedWork";
import { useMessages } from "../ui/useMessages";
import { useAvailableUpdate, type ApplyUpdate } from "./appUpdate";

/**
 * 新しい版があることの知らせ (Carbon の inline notification)。
 *
 * 更新はリロードを伴うので、保存していない入力があるあいだは押せない。捨てて
 * 更新する道は置かない。
 *
 * 入力の途中で急に出すと、押そうとした場所がずれる。未保存の入力があるあいだは
 * 新しく出さず、記入の画面 (`/new`) では常に出さない。
 *
 * 閉じても、すべてのタブを閉じて開き直せば新しい版になる。
 */
export function UpdateBar() {
  const update = useAvailableUpdate();
  const unsaved = useHasUnsavedWork();
  const { pathname } = useLocation();
  const { git } = useLedger();
  const m = useMessages();
  const [shown, setShown] = useState<ApplyUpdate | undefined>(undefined);
  const [dismissed, setDismissed] = useState<ApplyUpdate | undefined>(undefined);
  const [applying, setApplying] = useState(false);

  const allowed = update !== undefined && pathname !== "/new";
  // いま出ている知らせは、あとから入力が始まっても引っ込めない。閉じてあれば、
  // 次の版の知らせも入力が済むまで待つ
  const onScreen = shown !== undefined && shown !== dismissed;
  if (allowed && shown !== update && (onScreen || !unsaved)) {
    setShown(() => update);
  }

  if (!allowed || shown !== update || dismissed === update) return null;

  return (
    <div className="update-bar">
      <InformationFilled size={20} aria-hidden="true" className="update-icon" />
      <p role="status">{unsaved ? m.update.blocked : m.update.available}</p>
      <button
        type="button"
        className="primary"
        disabled={unsaved || git.syncing || applying}
        onClick={() => {
          setApplying(true);
          update();
        }}
      >
        {applying ? m.update.applying : m.update.apply}
      </button>
      <button
        type="button"
        className="update-dismiss"
        aria-label={m.update.dismiss}
        onClick={() => setDismissed(() => update)}
      >
        <Close size={16} aria-hidden="true" />
      </button>
    </div>
  );
}
