import initWasm, * as rustledger from "@rustledger/wasm";
import type { InitInput } from "@rustledger/wasm";

/**
 * rustledger (wasm) の初期化を一箇所に集める薄いラッパ。
 *
 * UI から `@rustledger/wasm` を直接 import せず、必ずこのモジュール経由で
 * 触る。将来 wasm の提供元を差し替えるときの変更点をここに閉じ込めるため。
 */

export type Rustledger = typeof rustledger;

// rustledger の型はそのまま使う (再定義しない)。UI からの import 先を
// このモジュールに揃えるため、必要なものをここから再エクスポートする。
export type {
  AmountValue,
  BeancountError,
  DirectiveJson,
  EditorCompletion,
  EditorCompletionResult,
  FileMap,
  LedgerOptions,
  PostingCostJson,
  PostingJson,
  QueryResult,
  TypedValueJson,
} from "@rustledger/wasm";

let pending: Promise<Rustledger> | undefined;

/**
 * rustledger を初期化して API を返す。
 *
 * 何度呼んでも初期化は一度きりで、同じ Promise を返す。ブラウザでは引数なしで
 * 同梱の .wasm を fetch する。fetch が file: を扱えない Node (テスト) では、
 * 呼び出し側が wasm のバイト列を渡す。
 */
export function loadRustledger(
  wasmSource?: InitInput | Promise<InitInput>,
): Promise<Rustledger> {
  pending ??= (
    wasmSource === undefined
      ? initWasm()
      : initWasm({ module_or_path: wasmSource })
  ).then(() => {
    // パニック時にブラウザコンソールへスタックを出すフックを張る
    rustledger.init();
    return rustledger;
  });
  return pending;
}
