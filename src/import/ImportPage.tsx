import { Fragment, useMemo, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";

import type { BalanceDraft, TransactionDraft } from "../entry/draft";
import { collectSuggestions } from "../entry/suggestions";
import { isForecast } from "../ledger/forecast";
import { includedFiles } from "../ledger/includedFiles";
import { useLedger, type LedgerState } from "../ledger/ledgerContext";
import { useBokiOptions } from "../ledger/useBokiOptions";
import type { Messages } from "../ui/messages";
import { useMessages } from "../ui/useMessages";
import { convertRows, type ImportedRow } from "./convert";
import { decodeCsv, guessEncoding, parseCsv, type CsvEncoding } from "./csv";
import {
  DEFAULT_PROFILE,
  type AmountColumns,
  type ImportProfile,
  type ImportRule,
  type RuleMatch,
} from "./profile";
import { currentImport, rememberImport } from "./session";
import { useImportSettings } from "./useImportSettings";

/**
 * 明細 CSV を取り込む画面。
 *
 * 三つしかない。ファイルを投げ込む、どのプロファイルで読むかを決める、行を
 * 一覧する。行を押すと記入フォームへ持っていき、そこから先は手で打ったときと
 * 同じ道を通る。この画面には金額や科目を直す欄を作らない。同じものを二つ持つと
 * 必ずずれるし、フォームのほうが候補入力を持っていて打ちやすい。
 *
 * 台帳に入れた行は、戻ってきたときに「台帳にあり」に変わる。判定は台帳の
 * テキストから毎回導くので、この画面は何も覚えない。
 */

type ReadyLedger = Extract<LedgerState, { status: "ready" }>;

export function ImportPage() {
  const { state } = useLedger();
  const m = useMessages();

  if (state.status === "loading") return <p className="notice">{m.status.loading}</p>;
  if (state.status === "failed") return <p className="notice error">{state.message}</p>;

  return <Import ledger={state} />;
}

function Import({ ledger }: { ledger: ReadyLedger }) {
  const { settings, ignored, save } = useImportSettings();
  const { options } = useBokiOptions();
  const { save: saveLedger } = useLedger();
  const m = useMessages();
  const navigate = useNavigate();
  // 記入フォームから戻ってきた直後だけ、書いたことと取り消す道を出す
  const carried = useLocation().state;
  const [written, setWritten] = useState(() => writtenFrom(carried));
  const [session, setSession] = useState(currentImport());
  // プロファイルを作っている / 直している最中か。閉じているときは undefined
  const [editing, setEditing] = useState<"new" | "edit" | undefined>(undefined);
  const [hideImported, setHideImported] = useState(false);

  const { snapshot } = ledger;
  const accounts = useMemo(
    () => collectSuggestions(snapshot.directives, snapshot.options).accounts,
    [snapshot],
  );
  const profile = settings.profiles.find((entry) => entry.name === session?.profileName);

  /** 文字コードと区切りはプロファイルが決めるので、選び直すたびに開き直す。 */
  const table = useMemo(() => {
    if (session === undefined) return [];
    const encoding = profile?.encoding ?? guessEncoding(session.bytes);
    return parseCsv(decodeCsv(session.bytes, encoding), profile?.delimiter ?? ",");
  }, [session, profile]);

  const rows = useMemo(() => {
    if (profile === undefined) return [];
    return byDate(
      convertRows(table, {
        profile,
        rules: settings.rules,
        directives: snapshot.directives,
        tag: options.importTag,
      }),
    );
  }, [table, profile, settings.rules, snapshot, options.importTag]);

  const start = async (file: File) => {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const next = {
      fileName: file.name,
      bytes,
      // 前に使ったプロファイルがあれば、そのまま読む
      profileName: session?.profileName ?? settings.profiles[0]?.name ?? "",
    };
    rememberImport(next);
    setSession(next);
    // まだ読み方を知らない明細なら、作るところから始める
    setEditing(settings.profiles.length === 0 ? "new" : undefined);
  };

  const choose = (profileName: string) => {
    if (session === undefined) return;
    const next = { ...session, profileName };
    rememberImport(next);
    setSession(next);
  };

  /** 記入フォームへ一件持っていく。書き込み先もプロファイルの決めたところに。 */
  const write = (draft: TransactionDraft | BalanceDraft) => {
    navigate("/new", { state: { draft, file: profile?.file } });
  };

  /**
   * ルールを一件足す。頭に足すのは、いま足したものが効くようにするため
   * (当たるのは上から見て最初の一件)。
   */
  const addRule = (rule: ImportRule) =>
    save({ ...settings, rules: [rule, ...settings.rules] }, "add import rule");

  const removeRule = (at: number) =>
    save(
      { ...settings, rules: settings.rules.filter((_, index) => index !== at) },
      "remove import rule",
    );

  /**
   * プロファイルを消す。ルールは残す。ルールは明細の形ではなく店と科目の
   * 対応なので、別の明細でも当たる。
   */
  const removeProfile = async () => {
    if (profile === undefined) return;
    if (!window.confirm(m.csvImport.confirmRemoveProfile(profile.name))) return;

    const left = settings.profiles.filter((entry) => entry.name !== profile.name);
    await save({ ...settings, profiles: left }, `remove import profile ${profile.name}`);
    choose(left[0]?.name ?? "");
    if (left.length === 0) setEditing("new");
  };

  return (
    <section className="import">
      <FileField fileName={session?.fileName} onFile={start} m={m} />

      {written !== undefined && (
        <Written
          written={written}
          // 書いたものがそのまま残っているときだけ取り消せる。誰かがその
          // ファイルを触ったあとに戻すと、その編集まで消してしまう
          onUndo={
            ledger.files[written.file] === written.after
              ? async () => {
                  await saveLedger(written.file, written.before);
                  setWritten(undefined);
                }
              : undefined
          }
          m={m}
        />
      )}

      {ignored.length > 0 && <p className="notice error">{m.csvImport.ignored(ignored.length)}</p>}

      {session !== undefined && (
        <div className="import-profile-bar">
          <label>
            {m.csvImport.profile}
            <select
              value={editing === "new" ? "" : (profile?.name ?? "")}
              onChange={(event) => {
                setEditing(event.target.value === "" ? "new" : undefined);
                choose(event.target.value);
              }}
            >
              {settings.profiles.map((entry) => (
                <option key={entry.name} value={entry.name}>
                  {entry.name}
                </option>
              ))}
              <option value="">{m.csvImport.newProfile}</option>
            </select>
          </label>
          {profile !== undefined && editing === undefined && (
            <>
              <button type="button" onClick={() => setEditing("edit")}>
                {m.csvImport.editProfile}
              </button>
              <button type="button" onClick={() => void removeProfile()}>
                {m.csvImport.removeProfile}
              </button>
            </>
          )}
        </div>
      )}

      {session !== undefined && editing !== undefined && (
        <ProfileForm
          // 直すときは、いま選んでいるプロファイルを初期値にする
          profile={editing === "edit" ? profile : undefined}
          bytes={session.bytes}
          ledger={ledger}
          m={m}
          onCancel={
            settings.profiles.length === 0 ? undefined : () => setEditing(undefined)
          }
          onSubmit={async (made) => {
            const before = editing === "edit" ? profile : undefined;
            const profiles =
              before === undefined
                ? [...settings.profiles, made]
                : settings.profiles.map((entry) =>
                    entry.name === before.name ? made : entry,
                  );
            await save(
              { ...settings, profiles },
              `${before === undefined ? "add" : "update"} import profile ${made.name}`,
            );
            setEditing(undefined);
            choose(made.name);
          }}
        />
      )}

      {profile !== undefined && editing === undefined && (
        <>
          <Rows
            rows={rows}
            accounts={accounts}
            hideImported={hideImported}
            onHideImported={setHideImported}
            onWrite={write}
            onAddRule={addRule}
            m={m}
          />
          <Rules rules={settings.rules} onRemove={removeRule} m={m} />
        </>
      )}
    </section>
  );
}

/** 書き足した記入。取り消すときは、本文ごと保存の直前に戻す。 */
type WrittenEntry = { file: string; before: string; after: string };

/**
 * 記入フォームから渡ってきた、いま書いた一件。
 *
 * 履歴に残る値なので (リロードでも戻ってくる) 素性を確かめてから使う。
 */
function writtenFrom(state: unknown): WrittenEntry | undefined {
  if (typeof state !== "object" || state === null) return undefined;
  const saved = (state as { saved?: unknown }).saved;
  if (typeof saved !== "object" || saved === null) return undefined;
  const { file, before, after } = saved as Record<string, unknown>;
  if (typeof file !== "string") return undefined;
  if (typeof before !== "string" || typeof after !== "string") return undefined;
  return { file, before, after };
}

function Written({
  written,
  onUndo,
  m,
}: {
  written: WrittenEntry;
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

function FileField({
  fileName,
  onFile,
  m,
}: {
  fileName: string | undefined;
  onFile: (file: File) => Promise<void>;
  m: Messages;
}) {
  return (
    <label
      className="import-drop"
      onDragOver={(event) => event.preventDefault()}
      onDrop={(event) => {
        event.preventDefault();
        const [file] = event.dataTransfer.files;
        if (file !== undefined) void onFile(file);
      }}
    >
      <span>{fileName ?? m.csvImport.drop}</span>
      <input
        type="file"
        accept=".csv,text/csv"
        onChange={(event) => {
          const [file] = event.target.files ?? [];
          if (file !== undefined) void onFile(file);
        }}
      />
    </label>
  );
}

/** 明細の行。日付の早い順に出す (台帳に書く順と同じ)。 */
function Rows({
  rows,
  accounts,
  hideImported,
  onHideImported,
  onWrite,
  onAddRule,
  m,
}: {
  rows: ImportedRow[];
  accounts: string[];
  hideImported: boolean;
  onHideImported: (hide: boolean) => void;
  onWrite: (draft: TransactionDraft | BalanceDraft) => void;
  onAddRule: (rule: ImportRule) => Promise<void>;
  m: Messages;
}) {
  // 隠すのは実績と重なった行だけ。見込みと重なった行は、実績をこれから書く
  const shown = hideImported
    ? rows.filter((row) => row.match === undefined || isForecast(row.match))
    : rows;
  // ルールを書いている行。一度に一件だけ開く
  const [ruleFor, setRuleFor] = useState<number | undefined>(undefined);

  if (rows.length === 0) return <p className="notice">{m.csvImport.empty}</p>;

  return (
    <>
      <div className="import-bar">
        <label>
          <input
            type="checkbox"
            checked={hideImported}
            onChange={(event) => onHideImported(event.target.checked)}
          />
          {m.csvImport.hideImported}
        </label>
        <span className="count">{m.csvImport.rows(shown.length, rows.length)}</span>
      </div>
      <table className="import-rows">
        <thead>
          <tr>
            <th>{m.csvImport.columns.date}</th>
            <th>{m.csvImport.columns.description}</th>
            <th className="cell-number">{m.csvImport.columns.amount}</th>
            <th>{m.csvImport.columns.account}</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {shown.map((row) => (
            <Fragment key={row.line}>
            <tr data-imported={row.match !== undefined && !isForecast(row.match)}>
              <td>{row.draft?.date ?? ""}</td>
              <td>
                {row.draft?.narration ?? row.cells.join(" ")}
                {row.problem !== undefined && (
                  <span className="import-problem">{m.csvImport.problems[row.problem]}</span>
                )}
              </td>
              <td className="cell-number">{row.key?.number ?? ""}</td>
              <td>{row.draft?.postings[1].account ?? ""}</td>
              <td className="import-actions">
                {row.balance !== undefined && (
                  <button
                    type="button"
                    onClick={() => onWrite(row.balance as BalanceDraft)}
                  >
                    {m.csvImport.balance}
                  </button>
                )}
                {row.draft !== undefined && (
                  <button type="button" onClick={() => setRuleFor(row.line)}>
                    {m.csvImport.rule}
                  </button>
                )}
                {row.match !== undefined && (
                  <span className="import-mark">
                    {isForecast(row.match) ? m.csvImport.inForecast : m.csvImport.inLedger}
                  </span>
                )}
                {/* 重なっていても押せる。判定が外すことはあるし (同じ日に同じ額を
                    二度買うことは実際にある)、押すかどうかは人が決める */}
                {row.draft !== undefined && (
                  <button type="button" onClick={() => onWrite(row.draft as TransactionDraft)}>
                    {m.csvImport.write}
                  </button>
                )}
              </td>
            </tr>
            {ruleFor === row.line && row.draft !== undefined && (
              <tr>
                <td colSpan={5}>
                  <RuleForm
                    narration={row.draft.narration}
                    account={row.draft.postings[1].account}
                    accounts={accounts}
                    m={m}
                    onCancel={() => setRuleFor(undefined)}
                    onAdd={async (rule) => {
                      await onAddRule(rule);
                      setRuleFor(undefined);
                    }}
                  />
                </td>
              </tr>
            )}
            </Fragment>
          ))}
        </tbody>
      </table>
    </>
  );
}

/**
 * 相手科目の決め方を一件書き足す。
 *
 * 最初から書くものではなく、当たらなかった行を見ながら足す。摘要は行のものを
 * 初期値にして、店ごとに揺れる部分 (店舗名や伝票番号) を人が削る。
 */
function RuleForm({
  narration,
  account,
  accounts,
  m,
  onAdd,
  onCancel,
}: {
  narration: string;
  account: string;
  accounts: string[];
  m: Messages;
  onAdd: (rule: ImportRule) => Promise<void>;
  onCancel: () => void;
}) {
  const [how, setHow] = useState<RuleMatch>("contains");
  const [value, setValue] = useState(narration);
  const [chosen, setChosen] = useState(account);

  return (
    <form
      className="import-rule"
      onSubmit={(event) => {
        event.preventDefault();
        if (value.trim() === "" || chosen === "") return;
        void onAdd({
          when: [{ field: "description", how, value: value.trim() }],
          then: { account: chosen },
        });
      }}
    >
      <span>{m.csvImport.ruleWhen}</span>
      <select
        aria-label={m.csvImport.rule}
        value={how}
        onChange={(event) => setHow(event.target.value as RuleMatch)}
      >
        {(["contains", "equals", "regex"] as const).map((kind) => (
          <option key={kind} value={kind}>
            {m.csvImport.hows[kind]}
          </option>
        ))}
      </select>
      <input
        aria-label={m.csvImport.ruleWhen}
        value={value}
        onChange={(event) => setValue(event.target.value)}
      />
      <span>{m.csvImport.ruleAccount}</span>
      <select
        aria-label={m.csvImport.ruleAccount}
        value={chosen}
        onChange={(event) => setChosen(event.target.value)}
      >
        <option value="" />
        {accounts.map((entry) => (
          <option key={entry} value={entry}>
            {entry}
          </option>
        ))}
      </select>
      <button type="submit">{m.csvImport.addRule}</button>
      <button type="button" onClick={onCancel}>
        {m.csvImport.cancel}
      </button>
    </form>
  );
}

/** いま効いているルール。上にあるものから当たる。 */
function Rules({
  rules,
  onRemove,
  m,
}: {
  rules: readonly ImportRule[];
  onRemove: (at: number) => Promise<void>;
  m: Messages;
}) {
  return (
    <section className="import-rules" aria-label={m.csvImport.rules}>
      <h2>{m.csvImport.rules}</h2>
      {rules.length === 0 ? (
        <p className="hint">{m.csvImport.noRules}</p>
      ) : (
        <ul>
          {rules.map((rule, index) => (
            <li key={index}>
              <span>
                {rule.when
                  .map((condition) =>
                    m.csvImport.ruleText(
                      condition.value,
                      m.csvImport.hows[condition.how],
                      rule.then.account ?? "",
                    ),
                  )
                  .join(" / ")}
              </span>
              <button type="button" onClick={() => void onRemove(index)}>
                {m.csvImport.removeRule}
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** 列の使い道。見出しの列ごとにこれを選ぶと、プロファイルが決まる。 */
const ROLES = [
  "none",
  "date",
  "description",
  "payee",
  "amount",
  "outflow",
  "inflow",
  "currency",
  "balance",
] as const;

type Role = (typeof ROLES)[number];

/**
 * 新しいプロファイルを作る。
 *
 * 列の割り当ては、見出しの列を並べて一つずつ何として読むかを選ぶ形にする。
 * 金額の列がどう分かれているか (符号つき一列、支出だけの一列、入金と出金の
 * 二列) も、選んだ役割から決まるので、別に聞かない。
 */
function ProfileForm({
  profile,
  bytes,
  ledger,
  m,
  onSubmit,
  onCancel,
}: {
  /** 直すときの元。新しく作るときは無い。 */
  profile: ImportProfile | undefined;
  bytes: Uint8Array;
  ledger: ReadyLedger;
  m: Messages;
  onSubmit: (profile: ImportProfile) => Promise<void>;
  onCancel: (() => void) | undefined;
}) {
  const { snapshot, files } = ledger;
  const suggestions = useMemo(
    () => collectSuggestions(snapshot.directives, snapshot.options),
    [snapshot],
  );
  const candidates = useMemo(
    () => includedFiles(files, snapshot.entryPoint),
    [files, snapshot],
  );

  const [name, setName] = useState(profile?.name ?? "");
  const [account, setAccount] = useState(profile?.account ?? "");
  const [encoding, setEncoding] = useState<CsvEncoding>(
    () => profile?.encoding ?? guessEncoding(bytes),
  );
  const [skip, setSkip] = useState(profile?.skip ?? 0);
  const [currency, setCurrency] = useState(
    profile?.currency || (suggestions.currencies[0] ?? ""),
  );
  const [file, setFile] = useState(profile?.file ?? "");
  const [roles, setRoles] = useState<Role[]>(() =>
    profile === undefined ? [] : rolesOf(profile),
  );
  const [problem, setProblem] = useState<string | undefined>(undefined);

  // 見本は、いま選んでいる文字コードで開き直す。取り違えていれば字が化けるので、
  // 選び直したその場で直るようにする
  const table = useMemo(
    () => parseCsv(decodeCsv(bytes, encoding), profile?.delimiter ?? ","),
    [bytes, encoding, profile],
  );
  const header = table[skip] ?? [];
  const sample = table[skip + 1] ?? [];
  const roleOf = (column: number): Role => roles[column] ?? "none";

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    const made = buildProfile({ name, account, encoding, skip, currency, file, roles, table });
    if (typeof made === "string") {
      setProblem(m.csvImport[made]);
      return;
    }
    setProblem(undefined);
    void onSubmit(made);
  };

  return (
    <form className="entry-form import-profile" onSubmit={submit}>
      <div className="import-profile-fields">
        <label>
          {m.csvImport.name}
          <input value={name} onChange={(event) => setName(event.target.value)} />
        </label>
        <label>
          {m.csvImport.account}
          <select value={account} onChange={(event) => setAccount(event.target.value)}>
            <option value="" />
            {suggestions.accounts.map((entry) => (
              <option key={entry} value={entry}>
                {entry}
              </option>
            ))}
          </select>
        </label>
        <label>
          {m.csvImport.encoding}
          <select
            value={encoding}
            onChange={(event) => setEncoding(event.target.value as CsvEncoding)}
          >
            <option value="utf-8">UTF-8</option>
            <option value="shift_jis">Shift_JIS</option>
          </select>
        </label>
        <label>
          {m.csvImport.skip}
          <input
            type="number"
            min={0}
            value={skip}
            onChange={(event) => setSkip(Math.max(0, Number(event.target.value)))}
          />
        </label>
        <label>
          {m.csvImport.currency}
          <select value={currency} onChange={(event) => setCurrency(event.target.value)}>
            {suggestions.currencies.map((entry) => (
              <option key={entry} value={entry}>
                {entry}
              </option>
            ))}
          </select>
        </label>
        <label>
          {m.csvImport.writeTo}
          <select value={file} onChange={(event) => setFile(event.target.value)}>
            <option value="" />
            {candidates.map((entry) => (
              <option key={entry} value={entry}>
                {entry}
              </option>
            ))}
          </select>
        </label>
      </div>

      <table className="import-columns">
        <thead>
          <tr>
            <th>{m.csvImport.column}</th>
            <th>{m.csvImport.role}</th>
          </tr>
        </thead>
        <tbody>
          {header.map((title, column) => (
            <tr key={column}>
              <td>
                <span className="import-column-name">{title}</span>
                <span className="import-column-sample">{sample[column] ?? ""}</span>
              </td>
              <td>
                <select
                  aria-label={title}
                  value={roleOf(column)}
                  onChange={(event) =>
                    setRoles((current) => {
                      const next = [...current];
                      while (next.length < header.length) next.push("none");
                      next[column] = event.target.value as Role;
                      return next;
                    })
                  }
                >
                  {ROLES.map((role) => (
                    <option key={role} value={role}>
                      {m.csvImport.roles[role]}
                    </option>
                  ))}
                </select>
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      {problem !== undefined && <p className="notice error">{problem}</p>}

      <div className="entry-bar">
        <button type="submit">
          {profile === undefined ? m.csvImport.create : m.csvImport.saveProfile}
        </button>
        {onCancel !== undefined && (
          <button type="button" onClick={onCancel}>
            {m.csvImport.cancel}
          </button>
        )}
      </div>
    </form>
  );
}

type ProfileFields = {
  name: string;
  account: string;
  encoding: CsvEncoding;
  skip: number;
  currency: string;
  file: string;
  roles: Role[];
  table: string[][];
};

/** 選んだ役割からプロファイルを組む。足りなければ、どこが足りないかを返す。 */
function buildProfile(
  fields: ProfileFields,
): ImportProfile | "needName" | "needAccount" | "needDate" | "needAmount" {
  const { name, account, encoding, skip, currency, file, roles, table } = fields;
  if (name.trim() === "") return "needName";
  if (account === "") return "needAccount";

  const columnsOf = (role: Role) =>
    roles.flatMap((found, column) => (found === role ? [column] : []));
  const [date] = columnsOf("date");
  if (date === undefined) return "needDate";

  const amount = amountColumns(columnsOf);
  if (amount === undefined) return "needAmount";

  return {
    ...DEFAULT_PROFILE,
    name: name.trim(),
    account,
    encoding,
    skip,
    currency,
    file,
    columns: {
      date,
      amount,
      description: columnsOf("description"),
      payee: columnsOf("payee")[0],
      currency: columnsOf("currency")[0],
      balance: columnsOf("balance")[0],
    },
    // 日付の見本は、明細の最初の行のその列。人に打たせない
    dateSample: table[skip + 1]?.[date] ?? "",
    // 空欄の代わりに `-` を置く明細がある。見えている値から決める
    empty: table.slice(skip + 1).some((row) => row.includes("-")) ? "-" : "",
  };
}

/** プロファイルの列の割り当てを、選び直せる形 (列ごとの役割) に戻す。 */
function rolesOf(profile: ImportProfile): Role[] {
  const { columns } = profile;
  const roles: Role[] = [];
  const put = (column: number | undefined, role: Role) => {
    if (column !== undefined) roles[column] = role;
  };

  put(columns.date, "date");
  for (const column of columns.description) put(column, "description");
  put(columns.payee, "payee");
  put(columns.currency, "currency");
  put(columns.balance, "balance");
  if (columns.amount.kind === "pair") {
    put(columns.amount.inflow, "inflow");
    put(columns.amount.outflow, "outflow");
  } else {
    // 符号つき一列は画面では「金額」。役割の名前だけが違う
    put(columns.amount.column, columns.amount.kind === "signed" ? "amount" : columns.amount.kind);
  }

  return [...roles].map((role: Role | undefined) => role ?? "none");
}

function amountColumns(columnsOf: (role: Role) => number[]): AmountColumns | undefined {
  const [signed] = columnsOf("amount");
  const [inflow] = columnsOf("inflow");
  const [outflow] = columnsOf("outflow");

  if (inflow !== undefined && outflow !== undefined) return { kind: "pair", inflow, outflow };
  if (signed !== undefined) return { kind: "signed", column: signed };
  if (outflow !== undefined) return { kind: "outflow", column: outflow };
  if (inflow !== undefined) return { kind: "inflow", column: inflow };
  return undefined;
}

/** 日付の早い順。読めなかった行は末尾にまとめる。 */
function byDate(rows: ImportedRow[]): ImportedRow[] {
  return [...rows].sort((left, right) => {
    const here = left.draft?.date ?? "9999-12-31";
    const there = right.draft?.date ?? "9999-12-31";
    return here === there ? left.line - right.line : here.localeCompare(there);
  });
}
