import { useLedger } from "../ledger/ledgerContext";
import { RAY_OPTION_TYPE } from "../ledger/rayOptions";
import { useRayOptions } from "../ledger/useRayOptions";

/**
 * 設定の一覧。
 *
 * ray がいま何を認識しているかを、そのまま見せる画面。値がどこから来たのか
 * (台帳に書いてある / 既定のまま / 書いてあるが無視した) が分かるようにして、
 * 書いたのに効かないときの当たりを付けられるようにする。
 */

const STATUS_LABELS = {
  ledger: "台帳",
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
        <h2>ray の設定</h2>
        <p className="notice">
          台帳に <code>custom &quot;{RAY_OPTION_TYPE}&quot;</code>{" "}
          として書きます。例:{" "}
          <code>
            2026-09-01 custom &quot;{RAY_OPTION_TYPE}&quot;
            &quot;commodity_format&quot; &quot;1,000&quot;
          </code>
        </p>
        <table className="options">
          <thead>
            <tr>
              <th>キー</th>
              <th>値</th>
              <th>出どころ</th>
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
        <h2>台帳の設定</h2>
        <p className="notice">
          beancount 自身の <code>option</code> から読んだもの。
        </p>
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
