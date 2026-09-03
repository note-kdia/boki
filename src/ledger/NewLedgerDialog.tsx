import { useEffect, useRef, useState, type FormEvent } from "react";

import { useMessages } from "../ui/useMessages";
import { useLedger } from "./ledgerContext";

/**
 * 新しい台帳を増やす窓。
 *
 * 増やす道は二つ (ここに作る、リモートから clone) で、選んだほうに合わせて
 * 訊くことが変わる。clone は時間もかかるし失敗もするので、終わるまで窓は
 * 開けたままにして、駄目だった理由もここに出す。
 */

export function NewLedgerDialog({ onClose }: { onClose: () => void }) {
  const { ledgers } = useLedger();
  const m = useMessages();

  const dialog = useRef<HTMLDialogElement>(null);
  const [source, setSource] = useState<"here" | "remote">("here");
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | undefined>(undefined);

  useEffect(() => dialog.current?.showModal(), []);

  const leave = () => {
    if (!busy) onClose();
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const text = value.trim();
    setBusy(true);
    setProblem(undefined);

    const done =
      source === "here"
        ? ledgers.create(text).then(() => undefined)
        : ledgers.clone(text).then((outcome) => {
            if (outcome.status === "cloned") return undefined;
            return outcome.status === "empty"
              ? m.ledgers.empty
              : m.git.unreachable(outcome.reason);
          });

    done
      .then((failure) => {
        if (failure === undefined) onClose();
        else setProblem(failure);
      })
      .catch((error: unknown) =>
        setProblem(error instanceof Error ? error.message : String(error)),
      )
      .finally(() => setBusy(false));
  };

  const here = source === "here";

  return (
    <dialog
      ref={dialog}
      className="modal"
      aria-label={m.ledgers.new}
      // Escape も、窓の外を押すのも、やめることにする
      onCancel={(event) => {
        event.preventDefault();
        leave();
      }}
      onClick={(event) => {
        if (event.target === dialog.current) leave();
      }}
    >
      <form className="new-ledger" onSubmit={submit}>
        <h2>{m.ledgers.new}</h2>

        <div className="toggles">
          <button
            type="button"
            className="toggle"
            aria-pressed={here}
            onClick={() => setSource("here")}
          >
            {m.ledgers.here}
          </button>
          <button
            type="button"
            className="toggle"
            aria-pressed={!here}
            onClick={() => setSource("remote")}
          >
            {m.ledgers.fromRemote}
          </button>
        </div>

        <label>
          {here ? m.ledgers.name : m.ledgers.remoteUrl}
          <input
            type={here ? "text" : "url"}
            value={value}
            autoFocus
            // 台帳の名前も URL も、覚えさせたい類のものではない。
            // パスワードマネージャが割り込まないよう、それぞれの印を置く
            autoComplete="off"
            data-1p-ignore
            data-lpignore="true"
            data-form-type="other"
            onChange={(event) => setValue(event.target.value)}
          />
        </label>

        {problem !== undefined && <p className="notice error">{problem}</p>}

        <div className="modal-actions">
          <button type="button" onClick={leave} disabled={busy}>
            {m.ledgers.cancel}
          </button>
          <button type="submit" disabled={busy || value.trim() === ""}>
            {busy
              ? here
                ? m.ledgers.creating
                : m.ledgers.cloning
              : here
                ? m.ledgers.create
                : m.ledgers.clone}
          </button>
        </div>
      </form>
    </dialog>
  );
}
