import { useState } from "react";

import { useLedger } from "../ledger/ledgerContext";
import { useBokiOptions } from "../ledger/useBokiOptions";
import { ConfirmDialog } from "../ui/ConfirmDialog";
import { useMessages } from "../ui/useMessages";

/**
 * 設定の一覧。
 *
 * boki がいま何を認識しているかを、そのまま見せる画面。値がどこから来たのか
 * (台帳に書いてある / 既定のまま / 書いてあるが無視した) が分かるようにして、
 * 書いたのに効かないときの当たりを付けられるようにする。
 */

export function OptionsPage() {
  const { state, ledgers } = useLedger();
  const { rows } = useBokiOptions();
  const m = useMessages();

  const [failure, setFailure] = useState<string | undefined>(undefined);
  const [removing, setRemoving] = useState<
    { id: string; name: string } | undefined
  >(undefined);

  const statusLabels = {
    ledger: m.options.fromLedger,
    default: m.options.fromDefault,
    ignored: m.options.ignored,
  };
  const reasons = {
    format_sample: m.options.formatSample,
    date_sample: m.options.dateSample,
    date_sample_with_year: m.options.dateSampleWithYear,
    unknown_language: m.options.unknownLanguage,
    not_a_column: m.options.notAColumn,
    unknown_key: m.options.unknownKey,
  };

  if (state.status === "loading") {
    return <p className="notice">{m.status.loading}</p>;
  }
  if (state.status === "failed") {
    return <p className="notice error">{state.message}</p>;
  }

  const { options: ledgerOptions, entryPoint } = state.snapshot;

  /** 台帳を消す関数。確認ダイアログを通ったあとに実行する。 */
  const performRemove = ({ id }: { id: string; name: string }) => {
    setRemoving(undefined);
    setFailure(undefined);
    ledgers
      .remove(id)
      .catch((error: unknown) =>
        setFailure(error instanceof Error ? error.message : String(error)),
      );
  };

  return (
    <>
      <section>
        <h2>{m.options.bokiHeading}</h2>
        <table className="options">
          <thead>
            <tr>
              <th>{m.options.key}</th>
              <th>{m.options.value}</th>
              <th>{m.options.source}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.key} className={`option-${row.status}`}>
                <td>
                  <code>{row.key}</code>
                </td>
                <td>
                  <code>{row.value === "" ? m.options.none : row.value}</code>
                  {row.reason && <p className="hint">{reasons[row.reason]}</p>}
                </td>
                <td>{statusLabels[row.status]}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section>
        <h2>{m.options.ledgerHeading}</h2>
        <table className="options">
          <tbody>
            <tr>
              <td>
                <code>title</code>
              </td>
              <td>{ledgerOptions.title ?? m.options.none}</td>
            </tr>
            <tr>
              <td>
                <code>operating_currency</code>
              </td>
              <td>
                {ledgerOptions.operating_currencies.length > 0
                  ? ledgerOptions.operating_currencies.join(", ")
                  : m.options.none}
              </td>
            </tr>
            <tr>
              <td>{m.options.entryPoint}</td>
              <td>
                <code>{entryPoint}</code>
              </td>
            </tr>
          </tbody>
        </table>
      </section>

      <section>
        <h2>{m.options.ledgersHeading}</h2>
        <p className="hint">{m.options.ledgersHint}</p>
        {failure !== undefined && <p className="notice error">{failure}</p>}
        <ul className="file-changes">
          {ledgers.entries.map((entry) => (
            <li key={entry.id}>
              <span>{entry.name}</span>
              {entry.id === ledgers.current ? (
                <span className="where">{m.options.open}</span>
              ) : (
                <button
                  type="button"
                  className="danger"
                  onClick={() => setRemoving(entry)}
                >
                  {m.options.remove}
                </button>
              )}
            </li>
          ))}
        </ul>
      </section>
      {removing !== undefined && (
        <ConfirmDialog
          message={m.options.confirmRemove(removing.name)}
          confirmLabel={m.options.remove}
          cancelLabel={m.confirm.cancel}
          danger
          onCancel={() => setRemoving(undefined)}
          onConfirm={() => performRemove(removing)}
        />
      )}
    </>
  );
}
