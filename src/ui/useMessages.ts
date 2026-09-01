import { useRayOptions } from "../ledger/useRayOptions";
import { MESSAGES, type Messages } from "./messages";

/**
 * いまのロケールの文言。
 *
 * ロケールは台帳の `language` から来るので、台帳を読み直せば表示も切り替わる。
 * コンポーネントは文言を直に書かず、必ずここを通す。
 */
export function useMessages(): Messages {
  const { options } = useRayOptions();
  return MESSAGES[options.language];
}
