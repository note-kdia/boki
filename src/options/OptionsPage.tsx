import { useLedger } from "../ledger/ledgerContext";
import { useRayOptions } from "../ledger/useRayOptions";
import { useMessages } from "../ui/useMessages";

/**
 * 設定の一覧。
 *
 * ray がいま何を認識しているかを、そのまま見せる画面。値がどこから来たのか
 * (台帳に書いてある / 既定のまま / 書いてあるが無視した) が分かるようにして、
 * 書いたのに効かないときの当たりを付けられるようにする。
 */

export function OptionsPage() {
  const { state } = useLedger();
  const { rows } = useRayOptions();
  const m = useMessages();

  const statusLabels = {
    ledger: m.options.fromLedger,
    default: m.options.fromDefault,
    ignored: m.options.ignored,
  };
  const reasons = {
    format_sample: m.options.formatSample,
    unknown_language: m.options.unknownLanguage,
    unknown_key: m.options.unknownKey,
  };

  if (state.status === "loading") {
    return <p className="notice">{m.status.loading}</p>;
  }
  if (state.status === "failed") {
    return <p className="notice error">{state.message}</p>;
  }

  const { options: ledgerOptions, entryPoint } = state.snapshot;

  return (
    <>
      <section>
        <h2>{m.options.rayHeading}</h2>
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
    </>
  );
}
