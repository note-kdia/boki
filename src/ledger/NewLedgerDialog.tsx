import { useEffect, useRef, useState, type FormEvent } from "react";

import { unreached } from "../git/outcomes";
import { RemoteFields } from "../git/RemoteFields";
import { useMessages } from "../ui/useMessages";
import { useLedger } from "./ledgerContext";

/**
 * 新しい台帳を増やす窓。
 *
 * 増やす道は二つ (ここに作る、リモートから clone) で、選んだほうに合わせて
 * 訊くことが変わる。clone に時間がかかり、失敗もあり得るので、終わる
 * まで窓は開けたままにし、失敗した理由もこの窓に出す。
 */

export function NewLedgerDialog({ onClose }: { onClose: () => void }) {
  const { ledgers } = useLedger();
  const m = useMessages();

  const dialog = useRef<HTMLDialogElement>(null);
  const [source, setSource] = useState<"here" | "remote">("here");
  const [value, setValue] = useState("");
  // clone する URL。決まっていなければ undefined
  const [remote, setRemote] = useState<string | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | undefined>(undefined);

  useEffect(() => dialog.current?.showModal(), []);

  const here = source === "here";
  const name = value.trim();
  const wanted = here ? (name === "" ? undefined : name) : remote;

  /** 欄は作り直されて空になるので、決めてあった URL も一緒に捨てる。 */
  const choose = (next: "here" | "remote") => {
    setSource(next);
    setRemote(undefined);
  };

  const leave = () => {
    if (!busy) onClose();
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (wanted === undefined) return;
    setBusy(true);
    setProblem(undefined);

    const done = here
        ? ledgers.create(wanted).then(() => undefined)
        : ledgers.clone(wanted).then((outcome) => {
            if (outcome.status === "cloned") return undefined;
            return outcome.status === "empty"
              ? m.ledgers.empty
              : unreached(outcome, m);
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
            onClick={() => choose("here")}
          >
            {m.ledgers.here}
          </button>
          <button
            type="button"
            className="toggle"
            aria-pressed={!here}
            onClick={() => choose("remote")}
          >
            {m.ledgers.fromRemote}
          </button>
        </div>

        {here ? (
          <label>
            {m.ledgers.name}
            <input
              type="text"
              value={value}
              autoFocus
              // 台帳の名前の欄に、パスワードマネージャが自動入力しない
              // ための印を置く
              autoComplete="off"
              data-1p-ignore
              data-lpignore="true"
              data-form-type="other"
              onChange={(event) => setValue(event.target.value)}
            />
          </label>
        ) : (
          <RemoteFields urlLabel={m.ledgers.remoteUrl} onChange={setRemote} />
        )}

        {problem !== undefined && <p className="notice error">{problem}</p>}

        <div className="modal-actions">
          <button type="button" onClick={leave} disabled={busy}>
            {m.ledgers.cancel}
          </button>
          <button type="submit" disabled={busy || wanted === undefined}>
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
