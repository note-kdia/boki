import { useCallback, useEffect, useState } from "react";

import { useLedger } from "../ledger/ledgerContext";
import {
  EMPTY_SETTINGS,
  IMPORTS_FILE,
  formatImportSettings,
  parseImportSettings,
  type IgnoredEntry,
  type ImportSettings,
} from "./profile";

/**
 * 台帳ディレクトリの `imports.json` を読み書きする。
 *
 * 台帳のテキストではないので `save` (組み直し) は通らず、付属ファイルの口
 * (`sidecar`) を使う。書けば履歴には残るので、ルールを足したことも git で
 * 追える。
 */

export type ImportSettingsState = {
  settings: ImportSettings;
  /** 読めずに捨てたもの。設定を直してもらうために画面に出す。 */
  ignored: IgnoredEntry[];
  /** まだ読んでいる途中。 */
  loading: boolean;
  /** 読めなかった (台帳が開いていない、保存領域が落ちた)。 */
  failure: string | undefined;
  save(next: ImportSettings, note: string): Promise<void>;
};

export function useImportSettings(): ImportSettingsState {
  const { sidecar, state } = useLedger();
  const ready = state.status === "ready";
  const [settings, setSettings] = useState<ImportSettings>(EMPTY_SETTINGS);
  const [ignored, setIgnored] = useState<IgnoredEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [failure, setFailure] = useState<string | undefined>(undefined);

  useEffect(() => {
    if (!ready) return;
    let cancelled = false;

    sidecar
      .read(IMPORTS_FILE)
      .then((text) => {
        if (cancelled) return;
        const read = parseImportSettings(text);
        setSettings(read.settings);
        setIgnored(read.ignored);
        setLoading(false);
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        setFailure(error instanceof Error ? error.message : String(error));
        setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [ready, sidecar]);

  const save = useCallback(
    async (next: ImportSettings, note: string) => {
      await sidecar.write(IMPORTS_FILE, formatImportSettings(next), note);
      setSettings(next);
      // 書いたものは読めたものなので、捨てたものの記録は消える
      setIgnored([]);
    },
    [sidecar],
  );

  return { settings, ignored, loading, failure, save };
}
