import { useLedger } from "../ledger/ledgerContext";
import { useRayOptions } from "../ledger/useRayOptions";

/**
 * 設定の一覧。
 *
 * ray がいま何を認識しているかを、そのまま見せる画面。値がどこから来たのか
 * (台帳に書いてある / 既定のまま / 書いてあるが無視した) が分かるようにして、
 * 書いたのに効かないときの当たりを付けられるようにする。
 */

const STATUS_LABELS = {
  ledger: "Ledger",
  default: "既定",
  ignored: "無視",
} as const;

export function OptionsPage() {
  const { state } = useLedger();
  const { rows } = useRayOptions();

  if (state.status === "loading") return <p className="notice">読み込み中…</p>;
  if (state.status === "failed") {
    return <p className="notice error">{state.message}</p>;
  }

  const { options: ledgerOptions, entryPoint } = state.snapshot;

  return (
    <>
      <section>
        <h2>rayオプション</h2>
        <table className="options">
          <thead>
            <tr>
              <th>キー</th>
              <th>値</th>
              <th>ソース</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.key} className={`option-${row.status}`}>
                <td>
                  <code>{row.key}</code>
                </td>
                <td>
                  <code>{row.value}</code>
                  {row.reason && <p className="hint">{row.reason}</p>}
                </td>
                <td>{STATUS_LABELS[row.status]}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section>
        <h2>Beancountオプション</h2>
        <table className="options">
          <tbody>
            <tr>
              <td>
                <code>title</code>
              </td>
              <td>{ledgerOptions.title ?? "(なし)"}</td>
            </tr>
            <tr>
              <td>
                <code>operating_currency</code>
              </td>
              <td>
                {ledgerOptions.operating_currencies.length > 0
                  ? ledgerOptions.operating_currencies.join(", ")
                  : "(なし)"}
              </td>
            </tr>
            <tr>
              <td>入口ファイル</td>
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
