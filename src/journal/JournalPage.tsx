import { ChevronRight, Edit } from "@carbon/icons-react";
import {
  useMemo,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import { useLocation, useNavigate } from "react-router-dom";

import { EntryForm, type EntrySaved } from "../entry/EntryForm";
import { SuggestInput } from "../entry/SuggestInput";
import { EntryDialog } from "./EntryDialog";
import { DEFAULT_ACCOUNT_ROOTS } from "../ledger/accountRoots";
import { showDate, textColumns } from "../ledger/dateFormat";
import { useLedger } from "../ledger/ledgerContext";
import { useBokiOptions } from "../ledger/useBokiOptions";
import { useComposingText } from "../ui/composingText";
import type { Messages } from "../ui/messages";
import { useMessages } from "../ui/useMessages";
import { useRememberedParams } from "../ui/useRememberedParams";
import type { AmountValue, PostingJson } from "../ledger/rustledger";
import { groupDigits } from "./amounts";
import {
  ENTRY_TOGGLES,
  collectAccounts,
  costText,
  filterEntries,
  groupByDay,
  matchesAccount,
  toJournalEntries,
  type EntryToggle,
  type JournalCriteria,
  type JournalDay,
  type JournalEntry,
} from "./journalEntries";

/**
 * 仕訳帳。日付順に台帳の中身をそのまま並べ、取引は posting まで展開できる。
 *
 * 一覧全体が一枚の表になっていて、仕訳の行も展開した posting の行も同じ列に
 * 乗る。列は 日付 / フラグ / 摘要 (展開時は勘定科目) / 単位 / 原価 / 明細。
 *
 * 絞り込みの条件は URL に置く。
 *
 * そのうえで、前回の条件を localStorage に覚えておき、条件の付いていない
 * URL で開いたときだけ戻す (`useRememberedParams`)。URL が条件を持っていれば
 * URL の条件を使う。
 *
 * 頭には記入のフォームを出せる。書いた一件はその場で一覧に増える。
 */

/** 前回の絞り込み。URL のクエリ文字列をそのまま覚える。 */
const CRITERIA_KEY = "boki.journal.criteria";

/**
 * 「条件を消す」で消す条件。絞り込み欄に出ているものだけで、種別 (`hide`) は
 * 残す。種別は見え方の設定で、絞り込みとは別に扱う。
 */
const FILTER_KEYS = ["account", "from", "to", "q"] as const;

/**
 * 頭に記入のフォームを出しているか。
 *
 * URL にも localStorage にも置かず、モジュールの変数に持つ。他の画面へ移って
 * 戻っても開いたままで、リロードすると閉じる。
 */
let addingForm = false;

/**
 * 表示形式。種別のトグルと同じく、「条件を消す」を押しても残す。
 *
 * - `description`: 摘要優先（日付｜摘要｜金額、最大幅40rem）
 * - `description-by-day`: 摘要優先（日別）（既定。日付帯＋日計、子行インデント）
 * - `amount`: 金額優先（日付｜金額｜摘要）
 * - `amount-compact`: 金額優先（日付省略）（同日の2件目以降は日付省略）
 */
const VIEWS = [
  "description",
  "description-by-day",
  "amount",
  "amount-compact",
] as const;
type JournalView = (typeof VIEWS)[number];

const VIEW_LABEL_KEY: Record<JournalView, keyof Messages["journal"]["views"]> =
  {
    description: "description",
    "description-by-day": "descriptionByDay",
    amount: "amount",
    "amount-compact": "amountCompact",
  };

export function JournalPage() {
  const { state, save, accountOrder } = useLedger();
  const { options } = useBokiOptions();
  const m = useMessages();
  const location = useLocation();
  const navigate = useNavigate();
  const [effective, remember] = useRememberedParams(CRITERIA_KEY);
  /** 簡易入力から戻ってきた直後の保存結果。元に戻すに使う。 */
  const [written, setWritten] = useState(() => writtenFrom(location.state));
  /** 台帳の該当箇所を開いている記入。閉じているあいだは undefined。 */
  const [opened, setOpened] = useState<JournalEntry | undefined>(undefined);

  const snapshot = state.status === "ready" ? state.snapshot : undefined;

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
  const [adding, setAdding] = useState(addingForm);
  const viewParam = effective.get("view");
  const legacyGroupParam = effective.get("group");
  const view = useMemo<JournalView>(() => {
    const explicit = VIEWS.find((each) => each === viewParam);
    if (explicit !== undefined) return explicit;
    // 旧 URL (`?group=day` / `?group=none`) との互換を保つ
    if (legacyGroupParam === "day") return "description-by-day";
    if (legacyGroupParam === "none") return "description";
    return "description-by-day";
  }, [viewParam, legacyGroupParam]);
  const grouped = view === "description-by-day";
  const compactDates = view === "amount-compact";
  const layoutStyle =
    view === "description" || view === "description-by-day"
      ? "description"
      : "amount";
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

  /**
   * 日付は台帳のテキストのまま持ち、出すときだけ設定の書き方に直す。今年かは
   * 描くときに決める (日付をまたいで開きっぱなしにしても、次に描けば直る)。
   */
  const thisYear = new Date().getFullYear();

  /**
   * 日付の桁の幅。いま並んでいる日付のうち、いちばん長いものに合わせる。年を
   * 省いた形ばかりが並ぶあいだは桁が詰まり、古い記録が並びに入れば広がる。
   * 桁の名前より狭くはしない (見出しが切れるため)。
   */
  const dateColumns = useMemo(
    () =>
      shown.reduce(
        (width, entry) =>
          Math.max(
            width,
            textColumns(showDate(entry.date, options.dates, thisYear)),
          ),
        textColumns(m.journal.columns.date),
      ),
    [shown, options.dates, thisYear, m],
  );

  if (state.status === "loading") {
    return <p className="notice">{m.status.loading}</p>;
  }
  if (state.status === "failed") {
    return <p className="notice error">{state.message}</p>;
  }

  const update = (key: string, value: string) => {
    const next = new URLSearchParams(effective);
    if (value === "") next.delete(key);
    else next.set(key, value);
    remember(next);
  };

  const dateText = (date: string) => showDate(date, options.dates, thisYear);

  /**
   * 期間の終わり (`until:`)。日付として読めるものだけ書き方を直し、読めない
   * ものは書いてあるまま出す。
   */
  const untilText = (until: string | undefined) =>
    until === undefined
      ? undefined
      : /^\d{4}-\d{2}-\d{2}$/.test(until)
        ? dateText(until)
        : until;

  const row = (entry: JournalEntry, hideDate = false) => (
    <EntryRow
      key={entry.id}
      entry={entry}
      date={dateText(entry.date)}
      until={untilText(entry.until)}
      separator={options.thousandsSeparator}
      m={m}
      account={criteria.account}
      // まとめたときは日付が見出し側へ出るので、行の日付列を省く
      grouped={grouped}
      hideDate={hideDate}
      onOpen={setOpened}
    />
  );

  return (
    <div className="journal-page" data-layout={layoutStyle}>
      {written !== undefined && (
        <SavedNotice
          written={written}
          // 書いたものがそのまま残っているときだけ取り消せる
          onUndo={
            state.files[written.file] === written.after
              ? async () => {
                  await save(written.file, written.before);
                  setWritten(undefined);
                  navigate(`${location.pathname}${location.search}`, {
                    replace: true,
                    state: null,
                  });
                }
              : undefined
          }
          m={m}
        />
      )}
      <FilterBar
        m={m}
        criteria={criteria}
        accounts={collectAccounts(
          entries,
          accountOrder,
          state.snapshot.accountRoots,
        )}
        example={state.snapshot.accountRoots.expenses}
        onChange={update}
        // 消したことも覚える。消したのに次で戻ってくるのがいちばん困る
        onClear={() => {
          const next = new URLSearchParams(effective);
          for (const key of FILTER_KEYS) next.delete(key);
          remember(next);
        }}
      />
      <div className="journal-toolbar">
        <div className="toggles">
          <KindToggles
            hidden={criteria.hidden ?? []}
            onToggle={(toggle) =>
              update("hide", writeHidden(criteria.hidden ?? [], toggle))
            }
            m={m}
          />
        </div>
        <div className="journal-meta">
          <span className="count-text">
            {m.journal.count(shown.length, entries.length)}
          </span>
          <ViewSelect
            m={m}
            view={view}
            onChange={(value) => {
              const next = new URLSearchParams(effective);
              next.set("view", value);
              next.delete("group");
              next.delete("layout");
              remember(next);
            }}
          />
          <button
            type="button"
            className="toggle journal-add-btn"
            aria-pressed={adding}
            onClick={() => {
              addingForm = !adding;
              setAdding(addingForm);
            }}
          >
            + {m.journal.add}
          </button>
        </div>
      </div>
      {adding && <EntryForm />}
      {shown.length === 0 ? (
        <p className="notice">{m.journal.empty}</p>
      ) : (
        <div
          className="journal-table"
          data-layout={layoutStyle}
          data-grouped={grouped ? "true" : undefined}
          data-compact-dates={compactDates ? "true" : undefined}
          style={{ "--date-columns": dateColumns } as CSSProperties}
        >
          {/* 桁の名前。表示案ごとに CSS Grid で列順を切り替える */}
          <div className="row journal-columns">
            <span className="cell-date">{m.journal.columns.date}</span>
            <span className="cell-number">{m.journal.columns.amount}</span>
            <span className="cell-currency" />
            <span className="cell-main">{m.journal.columns.description}</span>
            <span className="cell-actions" />
          </div>
          <ol className="journal">
            {grouped
              ? groupByDay(shown).map((day) => (
                  <DayGroup
                    key={day.date}
                    day={day}
                    date={dateText(day.date)}
                    separator={options.thousandsSeparator}
                  >
                    {day.entries.map((entry) => row(entry))}
                  </DayGroup>
                ))
              : shown.map((entry, index) =>
                  row(
                    entry,
                    compactDates &&
                      index > 0 &&
                      shown[index - 1].date === entry.date,
                  ),
                )}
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
    </div>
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

/** ボタンに出す名前。`*` `!` `#` は台帳に書く記号そのもの。 */
const TOGGLE_LABELS: Record<EntryToggle, string> = {
  open: "Open",
  close: "Close",
  txn: "Txn",
  cleared: "*",
  pending: "!",
  forecast: "#",
  balance: "Balance",
};

const TXN_SUB_TOGGLES: readonly EntryToggle[] = ["cleared", "pending", "forecast"];

/**
 * 種別のトグル。押されている (aria-pressed) 種別が仕訳帳に出る。
 *
 * `*` `!` `#` は `Txn` の下にあり、`Txn` を出しているときだけ効く。
 * グループ枠とツールチップで関係と意味を明示する。
 */
function KindToggles({
  hidden,
  onToggle,
  m,
}: {
  hidden: readonly EntryToggle[];
  onToggle(toggle: EntryToggle): void;
  m: Messages;
}) {
  const txnOff = hidden.includes("txn");
  const button = (toggle: EntryToggle, dimmed = false) => (
    <button
      key={toggle}
      type="button"
      className={`toggle toggle-${toggle}`}
      aria-pressed={!hidden.includes(toggle)}
      data-dimmed={dimmed ? "true" : undefined}
      title={m.journal.toggleHints[toggle]}
      onClick={() => onToggle(toggle)}
    >
      {TOGGLE_LABELS[toggle]}
    </button>
  );

  return (
    <>
      {button("open")}
      {button("close")}
      <span className="toggle-group">
        {button("txn")}
        {TXN_SUB_TOGGLES.map((sub) => button(sub, txnOff))}
      </span>
      {button("balance")}
    </>
  );
}

/** 表示形式のプルダウン。件数と同じ行の右端に置く。 */
function ViewSelect({
  m,
  view,
  onChange,
}: {
  m: Messages;
  view: JournalView;
  onChange(value: JournalView): void;
}) {
  return (
    <select
      className="group-by"
      aria-label={m.journal.view}
      value={view}
      onChange={(event) => onChange(event.target.value as JournalView)}
    >
      {VIEWS.map((each) => (
        <option key={each} value={each}>
          {m.journal.views[VIEW_LABEL_KEY[each]]}
        </option>
      ))}
    </select>
  );
}

/**
 * 日付でまとめた一日分。見出しには日付と、その日の取引の合計だけを置く。
 * 桁は仕訳の行と同じ組みに乗せるので、合計は下に並ぶ金額と縦に揃う。
 *
 * 見出しを押すと、その日の仕訳を折りたためる。折りたたんだかどうかは、明細の
 * 開閉と同じく URL には載せない。
 */
function DayGroup({
  day,
  date,
  separator,
  children,
}: {
  day: JournalDay;
  /** 見出しに出す日付。台帳の日付を設定の書き方に直したもの。 */
  date: string;
  separator: string;
  children: ReactNode;
}) {
  const [expanded, setExpanded] = useState(true);

  return (
    <li className="day">
      <button
        type="button"
        className="row day-head"
        aria-expanded={expanded}
        onClick={() => setExpanded((open) => !open)}
      >
        <time className="cell-date" dateTime={day.date}>
          {date}
        </time>
        <Units units={day.total} separator={separator} />
        <span className="cell-main">
          {/* 畳んでいるあいだの印。中身が続いていることだけを示す */}
          {!expanded && <span className="day-more">…</span>}
        </span>
        <span className="cell-actions">
          <span className="row-expand-slot">
            <ChevronRight
              size={14}
              aria-hidden="true"
              className="row-chevron"
            />
          </span>
        </span>
      </button>
      {expanded && <ol className="day-entries">{children}</ol>}
    </li>
  );
}

function EntryRow({
  entry,
  date,
  until,
  separator,
  m,
  account,
  grouped,
  hideDate = false,
  onOpen,
}: {
  entry: JournalEntry;
  /** 行に出す日付。台帳の日付を設定の書き方に直したもの。 */
  date: string;
  /** 期間の終わり (`until:`)。書いてある行にだけ渡ってくる。 */
  until?: string;
  separator: string;
  m: Messages;
  /** いま絞り込んでいる口座。展開した明細のうち、当たったものに印を付ける。 */
  account?: string;
  /** 日付でまとめた中の行か。日付は見出しに出ているので、桁を空ける。 */
  grouped: boolean;
  /** 前の行と同じ日付なので日付表示を省略するか（金額優先・日付省略時）。 */
  hideDate?: boolean;
  /** 台帳への入口を押したとき。どこに書いてあるか分かる行だけ渡ってくる。 */
  onOpen(entry: JournalEntry): void;
}) {
  const [expanded, setExpanded] = useState(false);
  const expandable = entry.postings.length > 0;
  const isBalance = entry.directive.type === "balance";
  const rowUnits = isBalance ? [] : entry.units;
  // 確定済み取引 (*) は無印とし、要確認 (!)・予測 (#) など例外フラグだけ強調表示する
  const showFlagBadge =
    entry.kind === undefined && entry.flag !== "" && entry.flag !== "*";
  const flagBadgeClass =
    entry.flag === "!"
      ? "flag-badge flag-pending"
      : entry.flag === "#"
        ? "flag-badge flag-forecast"
        : "flag-badge";

  const bodyContent = (
    <>
      {!grouped && (
        <time className="cell-date" dateTime={entry.date}>
          {hideDate ? "" : date}
        </time>
      )}
      <Units units={rowUnits} separator={separator} />
      <span className="cell-main">
        {showFlagBadge && <span className={flagBadgeClass}>{entry.flag}</span>}
        {entry.kind && <span className="kind-badge">{entry.kind}</span>}
        <Title entry={entry} />
        {isBalance && entry.units.length > 0 && (
          <span className="balance-amount">
            {"= "}
            {entry.units
              .map(
                (amount) =>
                  `${groupDigits(amount.number, separator)} ${amount.currency}`,
              )
              .join(", ")}
          </span>
        )}
        {/* 予算枠は期間を持つ。終わりはタグと同じ並びで、摘要の右に出す */}
        {until !== undefined && (
          <span className="until">{m.journal.until(until)}</span>
        )}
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
        {entry.postings.length >= 3 && (
          <span
            className="posting-count"
            title={m.journal.postings(entry.postings.length)}
          >
            {entry.postings.length}
          </span>
        )}
      </span>
    </>
  );

  // 種別ごとに地色や金額表記を変えられるよう、行に種別を持たせる
  const rowClass = `row row-${entry.directive.type}`;

  const emptyUnits = rowUnits.length === 0 ? "true" : undefined;

  const bodyNode = expandable ? (
    <button
      type="button"
      className="row-body"
      data-empty-units={emptyUnits}
      aria-expanded={expanded}
      title={m.journal.postings(entry.postings.length)}
      onClick={() => setExpanded((open) => !open)}
    >
      {bodyContent}
    </button>
  ) : (
    <div className="row-body" data-empty-units={emptyUnits}>
      {bodyContent}
    </div>
  );

  const editButton = entry.location !== undefined && (
    <button
      type="button"
      className="open-entry"
      aria-label={m.journal.openEntry(date)}
      title={m.journal.openEntry(date)}
      onClick={() => onOpen(entry)}
    >
      <Edit size={14} aria-hidden="true" />
    </button>
  );

  const actionsNode = (
    <span className="cell-actions">
      {expandable ? (
        <span className="row-expand-slot" aria-hidden="true">
          <ChevronRight size={14} className="row-chevron" />
        </span>
      ) : (
        (editButton || <span className="row-expand-slot" />)
      )}
    </span>
  );

  return (
    <li
      className="entry"
      data-kind={entry.kind ?? entry.flag}
      data-same-date={hideDate ? "true" : undefined}
    >
      {/*
        行のクリックは明細の展開・格納に統一 (明細がない行は何も起きない)。
        取引行のソース編集アイコンは展開後の明細パネル右下に、明細がない行
        (open / balance) だけ右端の単一スロットに置く。
      */}
      <div
        className={rowClass}
        data-expanded={expanded ? "true" : undefined}
        data-grouped={grouped ? "true" : undefined}
        data-expandable={expandable ? "true" : undefined}
      >
        {grouped ? (
          <div className="row-inset">
            {bodyNode}
            {actionsNode}
          </div>
        ) : (
          <>
            {bodyNode}
            {actionsNode}
          </>
        )}
      </div>
      {expandable && expanded && (
        <div
          className="postings-panel"
          data-grouped={grouped ? "true" : undefined}
        >
          <ul className="postings" data-grouped={grouped ? "true" : undefined}>
            {entry.postings.map((posting, index) => (
              <PostingRow
                key={`${posting.account}-${index}`}
                posting={posting}
                separator={separator}
                grouped={grouped}
                matched={
                  account !== undefined &&
                  account !== "" &&
                  matchesAccount(posting.account, account)
                }
              />
            ))}
          </ul>
          {editButton && <div className="postings-actions">{editButton}</div>}
        </div>
      )}
    </li>
  );
}

/**
 * 見出し。取引は支払先と摘要を別の要素で出す。あいだの中黒は CSS で描き、
 * 支払先と摘要の両方があるときだけ出る。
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
  grouped,
  matched,
}: {
  posting: PostingJson;
  separator: string;
  /** 日付でまとめた中の明細か。インセット矩形の内側に揃える。 */
  grouped: boolean;
  /** 絞り込んでいる口座に当たった明細か。 */
  matched: boolean;
}) {
  const cost = costText(posting);
  return (
    <li
      className={matched ? "row posting posting-match" : "row posting"}
      data-grouped={grouped ? "true" : undefined}
    >
      {/* 親の行と同じ CSS Grid に揃え、金額の縦位置を一致させる */}
      {!grouped && <span className="cell-date" />}
      <Units
        units={posting.units ? [posting.units] : []}
        separator={separator}
      />
      <span className="cell-main account">
        {posting.flag && <span className="posting-flag">{posting.flag}</span>}
        <span className="posting-account">{posting.account}</span>
        {cost !== "" && <span className="posting-cost">{cost}</span>}
      </span>
      <span className="cell-actions" />
    </li>
  );
}

/**
 * 単位の列。数値と通貨は別の桁に置く。
 * 金額の無い行でも桁だけは置く。列は行をまたいで同じ幅で並ぶ。
 *
 * 通貨をまたぐ取引では金額が複数になるので、数値と通貨をそれぞれ同じ数だけ
 * 縦に積む。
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
          <span
            key={amount.currency}
            className="line"
            title={amount.currency}
          >
            {amount.currency}
          </span>
        ))}
      </span>
    </>
  );
}

/** 記入画面から渡ってきた保存結果。履歴に残る値なので形を確かめてから使う。 */
function writtenFrom(state: unknown): EntrySaved | undefined {
  if (typeof state !== "object" || state === null) return undefined;
  const saved = (state as { saved?: unknown }).saved;
  if (typeof saved !== "object" || saved === null) return undefined;
  const { file, before, after } = saved as Record<string, unknown>;
  if (typeof file !== "string") return undefined;
  if (typeof before !== "string" || typeof after !== "string") return undefined;
  return { file, before, after };
}

function SavedNotice({
  written,
  onUndo,
  m,
}: {
  written: EntrySaved;
  onUndo: (() => Promise<void>) | undefined;
  m: Messages;
}) {
  const [undoing, setUndoing] = useState(false);

  return (
    <div className="notice entry-saved" role="status">
      <p>{m.entry.savedTo(written.file)}</p>
      {onUndo !== undefined && (
        <button
          type="button"
          className="link-button"
          disabled={undoing}
          onClick={() => {
            setUndoing(true);
            void onUndo().finally(() => setUndoing(false));
          }}
        >
          {m.entry.cancelSaved}
        </button>
      )}
    </div>
  );
}
