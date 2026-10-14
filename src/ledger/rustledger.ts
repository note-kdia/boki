import initWasm, * as rustledger from "@note-kdia/rustledger-wasm";
import type { InitInput } from "@note-kdia/rustledger-wasm";

/**
 * rustledger (wasm) の初期化を一箇所に集める薄いラッパ。
 *
 * UI から wasm を直接 import せず、必ずこのモジュール経由で触る。
 *
 * いま使っているのは本家 (`@rustledger/wasm`) ではなく note-kdia の fork
 * (`@note-kdia/rustledger-wasm`)。本家との違いは二つ。
 * - directive がテキスト上の場所 (`location`: ファイルと開始・終了行) を持つ。
 *   仕訳帳から台帳の該当箇所を開くのに使う。
 * - パースエラーが一件ずつ、ファイル・行・P00xx つきで返る (本家は
 *   「parse errors in <file>」の一件にまとまる)。誤り一覧から直す場所を
 *   指すのに使う。
 */

export type Rustledger = typeof rustledger;

// rustledger の型は再定義せず、必要なものをここから再エクスポートする。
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
  SourceLocationJson,
  TypedValueJson,
} from "@note-kdia/rustledger-wasm";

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
