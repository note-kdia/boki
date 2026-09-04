import type { AccountRoots } from "../ledger/accountRoots";
import type { BeancountError, FileMap } from "../ledger/rustledger";
import { validateDraft, type EntryDraft } from "./draft";
import { formatEntry } from "./format";
import { insertEntry } from "./insert";

/**
 * 記入を台帳に書き足すまでの手順。
 *
 * 手順を一箇所にまとめるのは、汎用フォームも将来の簡易入力フォームも同じ道を
 * 通り、下の守りを飛ばせないようにするため。台帳への操作は引数で受ける
 * (`LedgerContext` のメソッドにはしない)。書き込み先の決定のような入力側の
 * 都合が台帳を配る口に入り込まないようにするのと、Provider を立てずに
 * 試せるようにするため。
 *
 * 守りは一つだけ。パースの通る台帳にしか書かない。逆に、パースが通っている
 * かぎり検証エラー (未 open の勘定科目、貸借の不一致) があっても書ける。
 * エディタで手で書けば同じ状態になるので、フォームだけ厳しくしても仕方がなく、
 * 記録を止めないほうを採る。増えた誤りは誤り一覧で直す。
 */

export type AddEntryDeps = {
  /** いま保存されている台帳のテキスト。 */
  files: FileMap;
  /** 書き込み先のファイル。 */
  target: string;
  /** その台帳が使っている勘定科目の根の名前。 */
  roots: AccountRoots;
  /** posting 行の通貨を始める桁 (boki-option の `currency_column`)。 */
  currencyColumn: number;
  /** いまの台帳の誤り。パースが通っているかを見るために使う。 */
  errors: readonly BeancountError[];
  /** 書きかけのテキストを試す。台帳は差し替わらない。 */
  check(path: string, content: string): Promise<BeancountError[]>;
  /** 保存して台帳を組み直す。 */
  save(path: string, content: string): Promise<void>;
};

export type AddEntryResult =
  /**
   * 書けた。増えた誤りは返さない (誤り一覧とヘッダの件数に出る)。
   *
   * 書き込みの前後のテキストを添える。書いた直後に取り消せるようにするため。
   * 差分ではなく本文をそのまま返すのは、取り消す側が「まだ `after` のままか」
   * を見てから `before` に戻せるようにするため。
   */
  | { status: "saved"; before: string; after: string }
  /**
   * 台帳のテキストが壊れているので書かなかった。パースエラーはその先の
   * directive を丸ごと落とすので、勘定科目の候補も仕訳帳も欠けた状態にある。
   * 先にエディタで直してもらう。
   */
  | { status: "ledger_broken"; errors: BeancountError[] }
  /**
   * 書いたテキストが読めなかった。台帳側のパースエラーは前段で除いてあるので、
   * これは boki がテキストを組み損ねたということ。つまり boki の不具合。
   */
  | { status: "generated_broken"; errors: BeancountError[] };

export async function addEntry(
  draft: EntryDraft,
  deps: AddEntryDeps,
): Promise<AddEntryResult> {
  // フォームは送信の前に確かめている。ここを通るのは呼び出し側の誤り。
  const problems = validateDraft(draft, deps.roots);
  if (problems.length > 0) {
    throw new Error(`Refusing to write an unchecked entry (${problems.length} problems)`);
  }

  const content = deps.files[deps.target];
  if (content === undefined) {
    throw new Error(`Target file ${deps.target} is not part of the ledger`);
  }

  const broken = parseErrors(deps.errors);
  if (broken.length > 0) return { status: "ledger_broken", errors: broken };

  const next = insertEntry(
    content,
    formatEntry(draft, { currencyColumn: deps.currencyColumn }),
    draft.date,
  );

  const found = parseErrors(await deps.check(deps.target, next));
  if (found.length > 0) return { status: "generated_broken", errors: found };

  await deps.save(deps.target, next);
  return { status: "saved", before: content, after: next };
}

/**
 * パースの誤りだけを取り出す。マルチファイルでは一件にまとまって返り、
 * `file` も `line` も付かない。壊れた場所は文言の中にしかない。
 */
function parseErrors(errors: readonly BeancountError[]): BeancountError[] {
  return errors.filter((error) => error.phase === "parse");
}
