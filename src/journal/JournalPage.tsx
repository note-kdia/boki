import { useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";

import { useLedger } from "../ledger/ledgerContext";
import type { PostingJson } from "../ledger/rustledger";
import {
  amountText,
  collectAccounts,
  filterEntries,
  toJournalEntries,
  type JournalCriteria,
  type JournalEntry,
} from "./journalEntries";

/**
 * 仕訳帳。日付順に台帳の中身をそのまま並べ、取引は posting まで展開できる。
 *
 * 絞り込みの条件は URL に置く。リロードしても、他の画面から戻っても同じ
 * 見え方になり、条件をそのまま人に渡せる。
 */

export function JournalPage() {
  const { state } = useLedger();
  const [params, setParams] = useSearchParams();

  const snapshot = state.status === "ready" ? state.snapshot : undefined;

  const criteria = useMemo<JournalCriteria>(
    () => ({
      account: params.get("account") ?? undefined,
      from: params.get("from") ?? undefined,
      to: params.get("to") ?? undefined,
      text: params.get("q") ?? undefined,
    }),
    [params],
  );
  const entries = useMemo(
    () => toJournalEntries(snapshot?.directives ?? []),
    [snapshot],
  );
  const shown = useMemo(
    () => filterEntries(entries, criteria),
    [entries, criteria],
  );

  if (state.status === "loading") return <p className="notice">読み込み中…</p>;
  if (state.status === "failed") {
    return <p className="notice error">{state.message}</p>;
  }

  const update = (key: string, value: string) => {
    const next = new URLSearchParams(params);
    if (value === "") next.delete(key);
    else next.set(key, value);
    setParams(next, { replace: true });
  };

  return (
    <>
      <FilterBar
        criteria={criteria}
        accounts={collectAccounts(entries)}
        onChange={update}
        onClear={() => setParams(new URLSearchParams(), { replace: true })}
      />
      <p className="count">
        {shown.length} 件 / 全 {entries.length} 件
      </p>
      {shown.length === 0 ? (
        <p className="notice">条件に合う記録がありません。</p>
      ) : (
        <ol className="journal">
          {shown.map((entry) => (
            <EntryRow key={entry.id} entry={entry} />
          ))}
        </ol>
      )}
    </>
  );
}

type FilterBarProps = {
  criteria: JournalCriteria;
  accounts: string[];
  onChange(key: string, value: string): void;
  onClear(): void;
};

function FilterBar({ criteria, accounts, onChange, onClear }: FilterBarProps) {
  return (
    <form className="filters" onSubmit={(event) => event.preventDefault()}>
      <label>
        口座
        <input
          type="search"
          list="journal-accounts"
          placeholder="Expenses"
          value={criteria.account ?? ""}
          onChange={(event) => onChange("account", event.target.value)}
        />
      </label>
      <datalist id="journal-accounts">
        {accounts.map((account) => (
          <option key={account} value={account} />
        ))}
      </datalist>
      <label>
        開始
        <input
          type="date"
          value={criteria.from ?? ""}
          onChange={(event) => onChange("from", event.target.value)}
        />
      </label>
      <label>
        終了
        <input
          type="date"
          value={criteria.to ?? ""}
          onChange={(event) => onChange("to", event.target.value)}
        />
      </label>
      <label>
        検索
        <input
          type="search"
          placeholder="相手先・摘要・タグ"
          value={criteria.text ?? ""}
          onChange={(event) => onChange("q", event.target.value)}
        />
      </label>
      <button type="button" onClick={onClear}>
        条件を消す
      </button>
    </form>
  );
}

function EntryRow({ entry }: { entry: JournalEntry }) {
  const [expanded, setExpanded] = useState(false);
  const expandable = entry.postings.length > 0;

  const head = (
    <>
      <time className="date" dateTime={entry.date}>
        {entry.date}
      </time>
      <span className={`badge badge-${entry.directive.type}`}>
        {entry.badge}
      </span>
      <span className="title">{entry.title}</span>
      <span className="marks">
        {entry.tags.map((tag) => (
          <span key={tag} className="tag">
            #{tag}
          </span>
        ))}
        {entry.links.map((link) => (
          <span key={link} className="link">
            ^{link}
          </span>
        ))}
      </span>
    </>
  );

  return (
    <li className="entry">
      {expandable ? (
        <button
          type="button"
          className="entry-head"
          aria-expanded={expanded}
          onClick={() => setExpanded((open) => !open)}
        >
          {head}
        </button>
      ) : (
        <div className="entry-head">{head}</div>
      )}
      {expandable && expanded && <PostingTable postings={entry.postings} />}
    </li>
  );
}

function PostingTable({ postings }: { postings: readonly PostingJson[] }) {
  return (
    <table className="postings">
      <tbody>
        {postings.map((posting, index) => (
          <tr key={`${posting.account}-${index}`}>
            <td className="posting-account">
              {posting.flag && <span className="badge">{posting.flag}</span>}
              {posting.account}
            </td>
            <td className="amount">
              {posting.units ? amountText(posting.units) : ""}
            </td>
            <td className="annotation">
              {posting.price && `@ ${amountText(posting.price)}`}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
