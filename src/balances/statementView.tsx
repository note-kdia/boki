import type { BeancountError } from "../ledger/rustledger";

/**
 * 二つの計算書で共通の、誤りの知らせ方。
 *
 * 誤りは二種類ある。台帳自体の誤り (`errors`) は数字を出したうえで併せて見せ、
 * 問い合わせそのものが通らなかったとき (`failure`) は数字を出さない。
 */

export function StatementNotices({
  errors,
  failure,
}: {
  errors: readonly BeancountError[];
  failure?: string;
}) {
  return (
    <>
      {failure !== undefined && (
        <p className="notice error" role="alert">
          {failure}
        </p>
      )}
      {errors.length > 0 && (
        <ul className="notice error">
          {errors.map((error, index) => (
            <li key={index}>{error.message}</li>
          ))}
        </ul>
      )}
    </>
  );
}

/**
 * 見込み (`#` の取引) を数字に入れるかどうか。
 *
 * 既定は入れない。実績の数字がいちばん多く見るものなので、そこに先の予定が
 * 黙って混ざると話が変わる。入れたときは、この先どうなるかを見る別の見方。
 */
export function ForecastToggle({
  on,
  label,
  onChange,
}: {
  on: boolean;
  label: string;
  onChange: (on: boolean) => void;
}) {
  return (
    <button
      type="button"
      className="toggle"
      aria-pressed={on}
      onClick={() => onChange(!on)}
    >
      {label}
    </button>
  );
}
