import { useLedger } from "../ledger/ledgerContext";
import { useMessages } from "../ui/useMessages";

/**
 * 台帳の誤り一覧。
 *
 * パースエラーも検証エラーも、編集中には当たり前に起きる。直す場所が分かる
 * ように、ファイルと行、直し方の助言をそのまま出す。
 */

export function ErrorsPage() {
  const { state } = useLedger();
  const m = useMessages();

  if (state.status === "loading") {
    return <p className="notice">{m.status.loading}</p>;
  }
  if (state.status === "failed") {
    return <p className="notice error">{state.message}</p>;
  }

  const { errors } = state.snapshot;
  if (errors.length === 0) {
    return <p className="notice">{m.errors.none}</p>;
  }

  return (
    <ul className="errors">
      {errors.map((error, index) => (
        <li key={index} className={`error-item severity-${error.severity}`}>
          <p className="where">
            {error.file ?? state.snapshot.entryPoint}
            {error.line !== null && `:${error.line}`}
            {error.column !== null && `:${error.column}`}
            <span className="phase">
              {[error.phase, error.code].filter((part) => part).join(" ")}
            </span>
          </p>
          <p className="message">{error.message}</p>
          {error.hint && <p className="hint">{error.hint}</p>}
        </li>
      ))}
    </ul>
  );
}
