import { createContext, useContext } from "react";

import type { LedgerSnapshot } from "./worker/protocol";

/**
 * 読み込み済みの台帳を画面に配る口。
 *
 * 台帳の組み立てはアプリに一箇所しかない。仕訳帳も、これから足すエディタも、
 * 同じスナップショットを見て、同じ経路で保存する。
 */

export type LedgerState =
  /** 起動直後。wasm の読み込みと最初の構築を待っている。 */
  | { status: "loading" }
  /**
   * 台帳が組めた状態。`snapshot.errors` が空でないこともある。
   * 台帳の誤りは表示するものであって、読み込みの失敗ではない。
   */
  | { status: "ready"; snapshot: LedgerSnapshot }
  /** 台帳そのものを読めなかった。message はそのまま利用者に見せられる。 */
  | { status: "failed"; message: string };

export type LedgerContextValue = {
  state: LedgerState;
  /**
   * ファイルを保存し、台帳を組み直す。返る Promise は組み直しが済むと解決する。
   * 続けて呼ぶと入力が止まるまでまとめられる。
   */
  save(path: string, content: string): Promise<void>;
};

export const LedgerContext = createContext<LedgerContextValue | undefined>(
  undefined,
);

export function useLedger(): LedgerContextValue {
  const value = useContext(LedgerContext);
  if (value === undefined) {
    throw new Error("LedgerProvider の外で useLedger を呼んでいます");
  }
  return value;
}
