import { useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";

import { DEFAULT_ACCOUNT_ROOTS } from "../ledger/accountRoots";
import { useLedger } from "../ledger/ledgerContext";
import { useRayOptions } from "../ledger/useRayOptions";
import type { Messages } from "../ui/messages";
import { useMessages } from "../ui/useMessages";
import type { AmountValue, PostingJson } from "../ledger/rustledger";
import { groupDigits } from "./amounts";
import {
  ENTRY_TOGGLES,
  collectAccounts,
  costText,
  filterEntries,
  toJournalEntries,
  type EntryToggle,
  type JournalCriteria,
  type JournalEntry,
} from "./journalEntries";

/**
 * 仕訳帳。日付順に台帳の中身をそのまま並べ、取引は posting まで展開できる。
 *
 * 一覧全体が一枚の表になっていて、仕訳の行も展開した posting の行も同じ列に
 * 乗る。金額の桁と勘定科目が仕訳をまたいで揃い、縦に読めるようにするため。
 * 列は 日付 / フラグ / 摘要 (展開時は勘定科目) / 単位 / 原価 / 明細。
 *
 * 絞り込みの条件は URL に置く。リロードしても、他の画面から戻っても同じ
 * 見え方になり、条件をそのまま人に渡せる。
 */

export function JournalPage() {
  const { state } = useLedger();
  const { options } = useRayOptions();
  const m = useMessages();
  const [params, setParams] = useSearchParams();

  const snapshot = state.status === "ready" ? state.snapshot : undefined;

  const criteria = useMemo<JournalCriteria>(
    () => ({
      account: params.get("account") ?? undefined,
      from: params.get("from") ?? undefined,
      to: params.get("to") ?? undefined,
      text: params.get("q") ?? undefined,
      hidden: readHidden(params),
    }),
    [params],
  );
  const entries = useMemo(
    () =>
      toJournalEntries(
        snapshot?.directives ?? [],
        snapshot?.accountRoots ?? DEFAULT_ACCOUNT_ROOTS,
      ),
    [snapshot],
  );
  const shown = useMemo(
    () => filterEntries(entries, criteria),
    [entries, criteria],
  );

  if (state.status === "loading") {
    return <p className="notice">{m.status.loading}</p>;
  }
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
        m={m}
        criteria={criteria}
        accounts={collectAccounts(entries)}
        example={state.snapshot.accountRoots.expenses}
        onChange={update}
        onClear={() => setParams(new URLSearchParams(), { replace: true })}
      />
      <KindToggles
        hidden={criteria.hidden ?? []}
        onToggle={(toggle) =>
          update("hide", writeHidden(criteria.hidden ?? [], toggle))
        }
      />
      <p className="count">{m.journal.count(shown.length, entries.length)}</p>
      {shown.length === 0 ? (
        <p className="notice">{m.journal.empty}</p>
      ) : (
        <ol className="journal">
          {shown.map((entry) => (
            <EntryRow
              key={entry.id}
              entry={entry}
              separator={options.thousandsSeparator}
              m={m}
            />
          ))}
        </ol>
      )}
    </>
  );
}

type FilterBarProps = {
  m: Messages;
  criteria: JournalCriteria;
  accounts: string[];
  /** 口座欄の書き方の例。台帳が使っている根の名前を出す。 */
  example: string;
  onChange(key: string, value: string): void;
  onClear(): void;
};

function FilterBar({
  m,
  criteria,
  accounts,
  example,
  onChange,
  onClear,
}: FilterBarProps) {
  return (
    <form className="filters" onSubmit={(event) => event.preventDefault()}>
      <label>
        {m.journal.account}
        <input
          type="search"
          list="journal-accounts"
          placeholder={example}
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
        {m.journal.from}
        <input
          type="date"
          value={criteria.from ?? ""}
          onChange={(event) => onChange("from", event.target.value)}
        />
      </label>
      <label>
        {m.journal.to}
        <input
          type="date"
          value={criteria.to ?? ""}
          onChange={(event) => onChange("to", event.target.value)}
        />
      </label>
      <label>
        {m.journal.search}
        <input
          type="search"
          placeholder={m.journal.searchExample}
          value={criteria.text ?? ""}
          onChange={(event) => onChange("q", event.target.value)}
        />
      </label>
      <button type="button" onClick={onClear}>
        {m.journal.clear}
      </button>
    </form>
  );
}

/** URL に載せる、出さない種別の一覧。 */
function readHidden(params: URLSearchParams): EntryToggle[] {
  const listed = new Set((params.get("hide") ?? "").split(","));
  return ENTRY_TOGGLES.filter((toggle) => listed.has(toggle));
}

function writeHidden(
  hidden: readonly EntryToggle[],
  toggle: EntryToggle,
): string {
  const next = hidden.includes(toggle)
    ? hidden.filter((each) => each !== toggle)
    : [...hidden, toggle];
  return ENTRY_TOGGLES.filter((each) => next.includes(each)).join(",");
}

/** ボタンに出す名前。`*` と `!` は台帳に書く記号そのもの。 */
const TOGGLE_LABELS: Record<EntryToggle, string> = {
  open: "Open",
  close: "Close",
  txn: "Txn",
  cleared: "*",
  pending: "!",
  balance: "Balance",
};

/**
 * 種別のトグル。押されている (aria-pressed) 種別が仕訳帳に出る。
 *
 * `*` と `!` は `Txn` の下にある。`Txn` を切っているあいだは取引そのものが
 * 出ないので、この二つは効かない。
 */
function KindToggles({
  hidden,
  onToggle,
}: {
  hidden: readonly EntryToggle[];
  onToggle(toggle: EntryToggle): void;
}) {
  return (
    <div className="toggles">
      {ENTRY_TOGGLES.map((toggle) => (
        <button
          key={toggle}
          type="button"
          className={`toggle toggle-${toggle}`}
          aria-pressed={!hidden.includes(toggle)}
          onClick={() => onToggle(toggle)}
        >
          {TOGGLE_LABELS[toggle]}
        </button>
      ))}
    </div>
  );
}

function EntryRow({
  entry,
  separator,
  m,
}: {
  entry: JournalEntry;
  separator: string;
  m: Messages;
}) {
  const [expanded, setExpanded] = useState(false);
  const expandable = entry.postings.length > 0;

  const cells = (
    <>
      <time className="cell-date" dateTime={entry.date}>
        {entry.date}
      </time>
      <span className="cell-flag">
        {entry.kind ? <span className="kind">{entry.kind}</span> : entry.flag}
      </span>
      <span className="cell-main">
        <Title entry={entry} />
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
      <Units units={entry.units} separator={separator} />
      <span className="cell-cost" />
      <PostingCount count={expandable ? entry.postings.length : 0} m={m} />
    </>
  );

  // 種別ごとに地色を変えられるよう、行に種別を持たせる
  const rowClass = `row entry-head row-${entry.directive.type}`;

  return (
    <li className="entry">
      {expandable ? (
        <button
          type="button"
          className={rowClass}
          aria-expanded={expanded}
          onClick={() => setExpanded((open) => !open)}
        >
          {cells}
        </button>
      ) : (
        <div className={rowClass}>{cells}</div>
      )}
      {expandable && expanded && (
        <ul className="postings">
          {entry.postings.map((posting, index) => (
            <PostingRow
              key={`${posting.account}-${index}`}
              posting={posting}
              separator={separator}
            />
          ))}
        </ul>
      )}
    </li>
  );
}

/**
 * 見出し。取引は支払先と摘要を別の要素で出す。あいだの中黒は CSS で描くので、
 * どちらか片方しか無い取引でも区切りだけが残ることがない。
 */
function Title({ entry }: { entry: JournalEntry }) {
  if (entry.payee === undefined && entry.narration === undefined) {
    return <span className="title">{entry.title}</span>;
  }
  return (
    <span className="title">
      {entry.payee && <span className="payee">{entry.payee}</span>}
      {entry.narration && <span className="narration">{entry.narration}</span>}
    </span>
  );
}

function PostingRow({
  posting,
  separator,
}: {
  posting: PostingJson;
  separator: string;
}) {
  return (
    <li className="row posting">
      {/* 日付は空のまま置く。列を詰めると下の行と桁がずれる */}
      <span className="cell-date" />
      <span className="cell-flag">{posting.flag}</span>
      <span className="cell-main account">{posting.account}</span>
      <Units
        units={posting.units ? [posting.units] : []}
        separator={separator}
      />
      <span className="cell-cost">{costText(posting)}</span>
      <span className="cell-postings" />
    </li>
  );
}

/**
 * 単位の列。数値と通貨は別の桁に置く。`320000 JPY` を一塊で右に寄せると、
 * 通貨の綴りの長さで数字の桁がずれてしまうため。
 * 金額の無い行でも桁だけは置く。列は行をまたいで同じ幅で並ぶ。
 *
 * 通貨をまたぐ取引では金額が複数になるので、数値と通貨をそれぞれ同じ数だけ
 * 縦に積む。左右で行数が揃うので、どの数値がどの通貨かはずれない。
 */
function Units({
  units,
  separator,
}: {
  units: readonly AmountValue[];
  separator: string;
}) {
  return (
    <>
      <span className="cell-number">
        {units.map((amount) => (
          <span key={amount.currency} className="line">
            {groupDigits(amount.number, separator)}
          </span>
        ))}
      </span>
      <span className="cell-currency">
        {units.map((amount) => (
          <span key={amount.currency} className="line">
            {amount.currency}
          </span>
        ))}
      </span>
    </>
  );
}

/**
 * 明細の列。畳んだままでも仕訳の大きさが分かるよう、posting の数だけ点を打つ
 * (Fava と同じ見せ方)。
 */
function PostingCount({ count, m }: { count: number; m: Messages }) {
  if (count === 0) return <span className="cell-postings" />;
  return (
    <span className="cell-postings" aria-label={m.journal.postings(count)}>
      {Array.from({ length: count }, (_, index) => (
        <span key={index} className="dot" />
      ))}
    </span>
  );
}
