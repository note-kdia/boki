import type { AccountRoots } from "../ledger/accountRoots";
import type { BeancountError, FileMap } from "../ledger/rustledger";
import { validateDraft, type EntryDraft } from "./draft";
import { formatEntry } from "./format";
import { insertEntry } from "./insert";

/**
 * 記入を台帳に書き足すまでの手順。
 *
 * 汎用フォームも簡易入力フォームも、この手順を通って書き足す。台帳への操作は
 * `LedgerContext` のメソッドにはせず、引数で受ける。
 *
 * 書く前に確かめるのは一つだけで、パースの通る台帳にしか書かない。パースが
 * 通っているかぎり、検証エラー (未 open の勘定科目、貸借の不一致) があっても
 * 書く。増えた誤りは誤り一覧で直す。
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
   * 書き込みに成功した結果。増えた誤りは返さない (誤り一覧とヘッダの件数に出る)。
   *
   * 書き込みの前後の本文を添える。取り消す側は、ファイルがまだ `after` のまま
   * であることを確かめてから `before` に戻す。
   */
  | { status: "saved"; before: string; after: string }
  /**
   * 台帳にパースエラーがあるため書かなかった結果。パースエラーはその先の
   * directive を丸ごと落とすので、勘定科目の候補も仕訳帳も欠けた状態にある。
   * 利用者が先にエディタで直す。
   */
  | { status: "ledger_broken"; errors: BeancountError[] }
  /**
   * 書いたテキストが読めなかった結果。台帳側のパースエラーを前段で除いてある
   * ことを前提に、boki がテキストを組み損ねた不具合として扱う。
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
 * パースの誤りだけを取り出す。マルチファイルでも一件ずつ、書いてある
 * ファイルと行つきで返る。
 */
export function parseErrors(errors: readonly BeancountError[]): BeancountError[] {
  return errors.filter((error) => error.phase === "parse");
}
