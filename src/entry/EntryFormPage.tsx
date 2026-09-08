import { useLocation, useNavigate } from "react-router-dom";

import type { DirectiveJson } from "../ledger/rustledger";
import type { BalanceDraft, TransactionDraft } from "./draft";
import { EntryForm } from "./EntryForm";

/**
 * 台帳に一件書き足す画面。
 *
 * 欄を並べるのは `EntryForm` の仕事で、この画面は履歴から渡ってきたもの
 * (仕訳帳からの複製、取り込み画面からの一行) をフォームに渡し、書けたあとの
 * 行き先を決めるだけにする。
 */

export function EntryFormPage() {
  const location = useLocation();
  const navigate = useNavigate();

  const fromImport = carriedDraft(location.state);

  return (
    <EntryForm
      seed={{
        duplicate: duplicated(location.state),
        draft: fromImport,
        file: carriedFile(location.state),
      }}
      onSaved={(saved) => {
        // 取り込みから来た一件は、書いたら取り込み画面へ返す。次にすることは
        // 次の行なので、ここに留まっても打つものがない。取り消しは向こうで
        // できるよう、戻す材料を持たせる
        if (fromImport === undefined) return;
        navigate("/import", { state: { saved } });
      }}
    />
  );
}

/**
 * 取り込み画面から渡ってきた、明細一行分の記入。
 *
 * 渡すのはこちらの画面同士だが、履歴に残る値なので (リロードでも戻ってくる)
 * 素性を確かめてから使う。確かめるのは形だけで、中身の正しさは
 * `validateDraft` がいつもどおり見る。
 */
function carriedDraft(state: unknown): TransactionDraft | BalanceDraft | undefined {
  if (typeof state !== "object" || state === null) return undefined;
  const carried = (state as { draft?: unknown }).draft;
  if (typeof carried !== "object" || carried === null) return undefined;
  const { type, date, postings, account } = carried as {
    type?: unknown;
    date?: unknown;
    postings?: unknown;
    account?: unknown;
  };
  if (typeof date !== "string") return undefined;
  if (type === "transaction" && Array.isArray(postings)) {
    return carried as TransactionDraft;
  }
  if (type === "balance" && typeof account === "string") {
    return carried as BalanceDraft;
  }
  return undefined;
}

/** 取り込み画面が決めた書き込み先 (プロファイルの `file`)。 */
function carriedFile(state: unknown): string | undefined {
  if (typeof state !== "object" || state === null) return undefined;
  const file = (state as { file?: unknown }).file;
  return typeof file === "string" && file !== "" ? file : undefined;
}

/**
 * 仕訳帳の窓から渡ってきた、複製したい directive。
 *
 * 渡すのはこちらの画面同士なので形は分かっているが、履歴に残る値なので
 * (リロードでも戻ってくる) 素性を確かめてから使う。
 */
function duplicated(state: unknown): DirectiveJson | undefined {
  if (typeof state !== "object" || state === null) return undefined;
  const carried = (state as { duplicate?: unknown }).duplicate;
  if (typeof carried !== "object" || carried === null) return undefined;
  const { type, date } = carried as { type?: unknown; date?: unknown };
  if (typeof type !== "string" || typeof date !== "string") return undefined;
  return carried as DirectiveJson;
}
