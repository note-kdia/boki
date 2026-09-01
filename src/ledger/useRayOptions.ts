import { useMemo } from "react";

import { useLedger } from "./ledgerContext";
import { readRayOptions, type RayOptionsView } from "./rayOptions";

/**
 * いま効いている ray の設定。
 *
 * 設定は台帳のテキストに書いてあるので、台帳を組み直すたびに読み直る。
 * 台帳をまだ読めていないあいだは既定値で動かす。
 */
export function useRayOptions(): RayOptionsView {
  const { state } = useLedger();
  const snapshot = state.status === "ready" ? state.snapshot : undefined;

  // 台帳をまだ読めていないあいだは、書かれていないものとして既定値で動かす
  return useMemo(
    () => readRayOptions(snapshot?.directives ?? []),
    [snapshot],
  );
}
