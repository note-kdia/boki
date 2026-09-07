import type { DirectiveJson } from "./rustledger";

/**
 * 見込み (これから出ていくと分かっているもの) の印。
 *
 * 台帳には普通の取引として、フラグ `#` を付けて書く。beancount のフラグとして
 * そのまま通り、仕訳帳にも残高にも入る。計算書だけが既定で除く。
 * 詳しくは `plans/forecast.md`。
 */
export const FORECAST_FLAG = "#";

export function isForecast(directive: DirectiveJson | undefined): boolean {
  return (
    directive !== undefined &&
    directive.type === "transaction" &&
    directive.flag === FORECAST_FLAG
  );
}
