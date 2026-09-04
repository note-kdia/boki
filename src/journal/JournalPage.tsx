import { useLayoutEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";

import { SuggestInput } from "../entry/SuggestInput";
import { EntryDialog } from "./EntryDialog";
import { DEFAULT_ACCOUNT_ROOTS } from "../ledger/accountRoots";
import { useLedger } from "../ledger/ledgerContext";
import { useBokiOptions } from "../ledger/useBokiOptions";
import { useComposingText } from "../ui/composingText";
import { readLocal, writeLocal } from "../ui/localMemory";
import type { Messages } from "../ui/messages";
import { useMessages } from "../ui/useMessages";
import type { AmountValue, PostingJson } from "../ledger/rustledger";
import { groupDigits } from "./amounts";
import {
  ENTRY_TOGGLES,
  collectAccounts,
  costText,
  filterEntries,
  matchesAccount,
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
 *
 * そのうえで、前回の条件を localStorage に覚えておき、条件の付いていない
 * URL で開いたときだけ戻す。覚えているのは閲覧者の都合なので台帳には書かず、
 * URL が条件を持っていればそちらが勝つ (残高からの絞り込みや、人からもらった
 * URL を、覚えているもので上書きしない)。
 */

/** 前回の絞り込み。URL のクエリ文字列をそのまま覚える。 */
const CRITERIA_KEY = "boki.journal.criteria";

/**
 * 「条件を消す」で消す条件。絞り込み欄に出ているものだけで、種別 (`hide`) は
 * 残す。種別は見え方の設定で、絞り込みとは別に扱う。
 */
const FILTER_KEYS = ["account", "from", "to", "q"] as const;

export function JournalPage() {
  const { state } = useLedger();
  const { options } = useBokiOptions();
  const m = useMessages();
  const [params, setParams] = useSearchParams();
  /** 台帳の該当箇所を開いている記入。閉じているあいだは undefined。 */
  const [opened, setOpened] = useState<JournalEntry | undefined>(undefined);

  const snapshot = state.status === "ready" ? state.snapshot : undefined;

  /**
   * 条件の付いていない URL で開いたときに戻す、前回の条件。
   *
   * URL に入れるのを待たず、最初の描画からこれを条件として使う。react-router の
   * `setParams` は transition なので、描く前には流し込まれない (useLayoutEffect
   * から呼んでも同じ)。効果を待つと、条件なしの一覧が一度描かれてちらつく。
   */
  const [restored, setRestored] = useState(() =>
    params.toString() === "" ? (readLocal(CRITERIA_KEY) ?? "") : "",
  );
  // URL にも入れる。条件をそのまま人に渡せる状態は保つ。履歴には積まない
  useLayoutEffect(() => {
    if (restored === "") return;
    setParams(new URLSearchParams(restored), { replace: true });
  }, [restored, setParams]);

  // 戻した条件が URL に入るまでのあいだだけ、覚えているほうを見る
  const effective = useMemo(
    () =>
      restored !== "" && params.toString() === ""
        ? new URLSearchParams(restored)
        : params,
    [params, restored],
  );

  const criteria = useMemo<JournalCriteria>(
    () => ({
      account: effective.get("account") ?? undefined,
      from: effective.get("from") ?? undefined,
      to: effective.get("to") ?? undefined,
      text: effective.get("q") ?? undefined,
      hidden: readHidden(effective),
    }),
    [effective],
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

  // 覚えるのは人が条件を触ったときだけ。URL の移り変わりを見て覚えると、
  // 他の画面から渡された条件や、戻した条件そのものまで覚えてしまう。
  const remember = (next: URLSearchParams) => {
    // 人が触ったからには、戻すものはもう無い (消したときに戻ってこないように)
    setRestored("");
    writeLocal(CRITERIA_KEY, next.toString());
    setParams(next, { replace: true });
  };

  const update = (key: string, value: string) => {
    const next = new URLSearchParams(effective);
    if (value === "") next.delete(key);
    else next.set(key, value);
    remember(next);
  };

  return (
    <>
      <FilterBar
        m={m}
        criteria={criteria}
        accounts={collectAccounts(entries)}
        example={state.snapshot.accountRoots.expenses}
        onChange={update}
        // 消したことも覚える。消したのに次で戻ってくるのがいちばん困る
        onClear={() => {
          const next = new URLSearchParams(effective);
          for (const key of FILTER_KEYS) next.delete(key);
          remember(next);
        }}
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
        <div className="journal-table">
          {/* 桁の名前。行と同じ桁組みに乗せて、幅がずれないようにする */}
          <div className="row journal-columns">
            <span className="cell-date">{m.journal.columns.date}</span>
            <span className="cell-flag">{m.journal.columns.kind}</span>
            <span className="cell-main">{m.journal.columns.description}</span>
            <span className="cell-number">{m.journal.columns.amount}</span>
            <span className="cell-currency" />
            <span className="cell-cost">{m.journal.columns.cost}</span>
            <span className="cell-postings">{m.journal.columns.postings}</span>
          </div>
          <ol className="journal">
            {shown.map((entry) => (
              <EntryRow
                key={entry.id}
                entry={entry}
                separator={options.thousandsSeparator}
                m={m}
                account={criteria.account}
                onOpen={setOpened}
              />
            ))}
          </ol>
        </div>
      )}
      {opened?.location !== undefined && (
        <EntryDialog
          location={opened.location}
          directive={opened.directive}
          // 開くのは保存済みのテキスト。仕訳帳が見ている台帳と同じもの
          text={state.files[opened.location.file] ?? ""}
          isEntryPoint={opened.location.file === state.snapshot.entryPoint}
          onClose={() => setOpened(undefined)}
        />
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
        <SuggestInput
          options={accounts}
          value={criteria.account ?? ""}
          onChange={(account) => onChange("account", account)}
          label={m.journal.account}
          field="account"
          placeholder={example}
        />
      </label>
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
        <TextFilter
          placeholder={m.journal.searchExample}
          value={criteria.text ?? ""}
          onChange={(text) => onChange("q", text)}
        />
      </label>
      <button type="button" onClick={onClear}>
        {m.journal.clear}
      </button>
    </form>
  );
}

/**
 * 打っている途中の字を自分で持つ入力欄。
 *
 * 条件は URL に置いてあり、`setParams` は transition なので、打った字が値として
 * 戻ってくるまでに間がある。変換中 (IME) の書き戻しで字が二重にならないよう、
 * 見えている字はここで持つ。
 */
function TextFilter({
  value,
  placeholder,
  onChange,
}: {
  value: string;
  placeholder?: string;
  onChange(value: string): void;
}) {
  const typed = useComposingText(value, onChange);

  return (
    <input
      type="search"
      placeholder={placeholder}
      value={typed.text}
      {...typed.handlers}
    />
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
  account,
  onOpen,
}: {
  entry: JournalEntry;
  separator: string;
  m: Messages;
  /** いま絞り込んでいる口座。展開した明細のうち、当たったものに印を付ける。 */
  account?: string;
  /** 日付を押したとき。台帳のどこに書いてあるか分かる行だけ渡ってくる。 */
  onOpen(entry: JournalEntry): void;
}) {
  const [expanded, setExpanded] = useState(false);
  const expandable = entry.postings.length > 0;

  const rest = (
    <>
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
  const rowClass = `row row-${entry.directive.type}`;

  return (
    <li className="entry">
      {/*
        行の中に押せるところが二つある (日付は台帳の該当箇所、残りは明細の
        開閉) ので、行そのものはボタンにしない。桁は外の一つと内の五つで
        合計が変わらないので、金額の縦の揃いは行をまたいで保たれる。
      */}
      <div className={rowClass}>
        {entry.location === undefined ? (
          // 台帳のテキストに無い directive (プラグインが足した open)
          <time className="cell-date" dateTime={entry.date}>
            {entry.date}
          </time>
        ) : (
          <button
            type="button"
            className="cell-date open-entry"
            aria-label={m.journal.openEntry(entry.date)}
            onClick={() => onOpen(entry)}
          >
            {entry.date}
          </button>
        )}
        {expandable ? (
          <button
            type="button"
            className="row-rest"
            aria-expanded={expanded}
            onClick={() => setExpanded((open) => !open)}
          >
            {rest}
          </button>
        ) : (
          <span className="row-rest">{rest}</span>
        )}
      </div>
      {expandable && expanded && (
        <ul className="postings">
          {entry.postings.map((posting, index) => (
            <PostingRow
              key={`${posting.account}-${index}`}
              posting={posting}
              separator={separator}
              matched={
                account !== undefined &&
                account !== "" &&
                matchesAccount(posting.account, account)
              }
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
  matched,
}: {
  posting: PostingJson;
  separator: string;
  /** 絞り込んでいる口座に当たった明細か。 */
  matched: boolean;
}) {
  return (
    <li className={matched ? "row posting posting-match" : "row posting"}>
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
