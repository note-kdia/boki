import { Fragment, useEffect, useMemo, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";

import type { BalanceDraft, TransactionDraft } from "../entry/draft";
import { collectSuggestions } from "../entry/suggestions";
import { isForecast } from "../ledger/forecast";
import { includedFiles } from "../ledger/includedFiles";
import { useLedger, type LedgerState } from "../ledger/ledgerContext";
import { readLocal, writeLocal } from "../ui/localMemory";
import { ConfirmDialog } from "../ui/ConfirmDialog";
import type { Messages } from "../ui/messages";
import { useUnsavedChanges } from "../ui/unsavedWork";
import { useMessages } from "../ui/useMessages";
import { convertRows, normalize, ruleApplies, type ImportedRow } from "./convert";
import {
  canBeFolderName,
  importPath,
  keepFile,
  keptFiles,
  moveKeptFiles,
} from "./files";
import { decodeCsv, guessEncoding, parseCsv, type CsvEncoding } from "./csv";
import {
  DEFAULT_PROFILE,
  type AccountMapping,
  type AmountColumns,
  type AmountMatch,
  type ImportProfile,
  type ImportRule,
  type RuleCondition,
  type RuleMatch,
} from "./profile";
import { currentImport, rememberImport, type ImportFile, type ImportSession } from "./session";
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
 * テキストから毎回導く。
 */

type ReadyLedger = Extract<LedgerState, { status: "ready" }>;

/** 取り込み済みの行を隠しているか。閲覧者の都合として覚えておく。 */
const HIDE_IMPORTED_KEY = "boki.import.hideImported";

export function ImportPage() {
  const { state } = useLedger();
  const m = useMessages();

  if (state.status === "loading") return <p className="notice">{m.status.loading}</p>;
  if (state.status === "failed") return <p className="notice error">{state.message}</p>;

  return <Import ledger={state} />;
}

function Import({ ledger }: { ledger: ReadyLedger }) {
  const { settings, ignored, save } = useImportSettings();
  const { save: saveLedger, sidecar, accountOrder } = useLedger();
  const m = useMessages();
  const navigate = useNavigate();
  // 記入フォームから戻ってきた直後だけ、書いたことと取り消す道を出す
  const carried = useLocation().state;
  const [written, setWritten] = useState(() => writtenFrom(carried));
  const [session, setSession] = useState(currentImport());
  // プロファイルを作っている / 直している最中か。閉じているときは undefined
  const [editing, setEditing] = useState<"new" | "edit" | undefined>(undefined);
  const [hideImported, setHideImported] = useState(() => readLocal(HIDE_IMPORTED_KEY) === "on");
  // そのプロファイルに溜めてある明細。置いたり移したりすると読み直す
  const [kept, setKept] = useState<{ profile: string; names: string[] }>({
    profile: "",
    names: [],
  });
  const [generation, setGeneration] = useState(0);
  const [confirmRemove, setConfirmRemove] = useState(false);

  const { snapshot } = ledger;
  const accounts = useMemo(
    () =>
      collectSuggestions(
        snapshot.directives,
        snapshot.options,
        accountOrder,
        snapshot.accountRoots,
      ).accounts,
    [snapshot, accountOrder],
  );
  // まだ何も選んでいなければ、前に使ったプロファイル (無ければ先頭) で始める
  const selected = session?.profileName ?? settings.profiles[0]?.name ?? "";
  const profile = settings.profiles.find((entry) => entry.name === selected);
  const file = session?.file;

  /**
   * 明細の表。文字コードと区切りをプロファイルが決めるので、プロファイルを
   * 選び直すたびに開き直す。
   */
  const table = useMemo(() => {
    if (file === undefined) return [];
    const encoding = profile?.encoding ?? guessEncoding(file.bytes);
    return parseCsv(decodeCsv(file.bytes, encoding), profile?.delimiter ?? ",");
  }, [file, profile]);

  // 溜めてある明細を並べる。読めなくても画面は出す (置き場がまだ無いのと同じ)
  useEffect(() => {
    if (profile === undefined) return;
    let cancelled = false;
    keptFiles(sidecar, profile.name)
      .then((names) => {
        if (!cancelled) setKept({ profile: profile.name, names });
      })
      .catch((error: unknown) => console.error(error));

    return () => {
      cancelled = true;
    };
  }, [sidecar, profile, generation]);

  // 読み直しが済むまで、前のプロファイルの明細を出さない
  const statements = kept.profile === profile?.name ? kept.names : [];

  const rows = useMemo(() => {
    if (profile === undefined) return [];
    return byDate(
      convertRows(table, {
        profile,
        rules: settings.rules,
        directives: snapshot.directives,
      }),
    );
  }, [table, profile, settings.rules, snapshot]);

  const remember = (next: ImportSession) => {
    rememberImport(next);
    setSession(next);
  };

  /**
   * まだどこにも置いていない明細を、そのプロファイルのフォルダに置く。読み方が
   * 決まっていなければ待つ (置き場所が決まらない)。置けば履歴に残り、別の端末にも
   * 渡る。置いてある明細は動かさない (移すのは `move` だけ)。
   */
  const place = async (next: ImportSession) => {
    if (next.file === undefined || next.file.folder !== undefined) return;
    if (next.profileName === "") return;
    await keepFile(sidecar, next.profileName, next.file);
    settle(next.file, next.profileName);
  };

  /** 開いている明細を、いま選んでいるプロファイルのフォルダへ移す。 */
  const move = async () => {
    const opened = currentImport()?.file;
    const from = opened?.folder;
    if (opened === undefined || from === undefined || profile === undefined) return;
    await keepFile(sidecar, profile.name, opened, from);
    settle(opened, profile.name);
  };

  /**
   * 置き終えた明細の置き場所を覚える。書いているあいだに別の明細を開いていたら、
   * そちらを上書きしない。
   */
  const settle = (placed: ImportFile, folder: string) => {
    const now = currentImport();
    if (now?.file === placed) remember({ ...now, file: { ...placed, folder } });
    setGeneration((count) => count + 1);
  };

  const start = async (dropped: File) => {
    const bytes = new Uint8Array(await dropped.arrayBuffer());
    // 前に使ったプロファイルがあれば、そのまま読む
    const next: ImportSession = { profileName: selected, file: { name: dropped.name, bytes } };
    remember(next);
    // まだ読み方を知らない明細なら、作るところから始める
    setEditing(settings.profiles.length === 0 ? "new" : undefined);
    await place(next);
  };

  /** 溜めてある明細を開く。バイト列は置いたときのまま。 */
  const open = async (name: string) => {
    if (profile === undefined) return;
    const bytes = await sidecar.readBytes(importPath(profile.name, name));
    if (bytes === undefined) return;
    remember({ profileName: profile.name, file: { name, bytes, folder: profile.name } });
  };

  /**
   * 読み方を選び直す。開いている明細は、いまのフォルダに置いたまま、選んだ
   * プロファイルで読み直す。
   *
   * 明細は描画した時点の値ではなく、いま覚えている最新の値を見る。置き場所の保存
   * 完了が再描画より先に届くことがあり、古い値を見ると、保存済みの明細をもう一度
   * 保存してしまう。
   */
  const choose = async (profileName: string, current = currentImport()?.file) => {
    const next: ImportSession = { profileName, file: current };
    remember(next);
    await place(next);
  };

  /** 記入フォームへ一件持っていく。書き込み先もプロファイルの決めたところに。 */
  const write = (draft: TransactionDraft | BalanceDraft) => {
    navigate("/new", { state: { draft, file: profile?.file } });
  };

  /**
   * ルールを一件足す関数。ルールは上から見て最初に当たった一件が効くので、
   * 先頭に足す。
   */
  const addRule = (rule: ImportRule) =>
    save({ ...settings, rules: [rule, ...settings.rules] }, "add import rule");

  const removeRule = (at: number) =>
    save(
      { ...settings, rules: settings.rules.filter((_, index) => index !== at) },
      "remove import rule",
    );

  /**
   * プロファイルを消す関数。ルールは残す。
   */
  const performRemoveProfile = async () => {
    setConfirmRemove(false);
    if (profile === undefined) return;

    const left = settings.profiles.filter((entry) => entry.name !== profile.name);
    await save({ ...settings, profiles: left }, `remove import profile ${profile.name}`);
    // 溜めた明細は消さない。同じ名前で作り直せば、またそこから読める
    await choose(left[0]?.name ?? "");
    if (left.length === 0) setEditing("new");
  };

  return (
    <section className="import">
      <FileField fileName={file?.name} onFile={start} m={m} />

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

      {(settings.profiles.length > 0 || file !== undefined) && (
        <div className="import-profile-bar">
          <label>
            {m.csvImport.profile}
            <select
              value={editing === "new" ? "" : (profile?.name ?? "")}
              onChange={(event) => {
                const name = event.target.value;
                setEditing(name === "" ? "new" : undefined);
                // 「新しいプロファイル」を選んだだけでは、いまの読み方を捨てない
                // (作り終えたときに、溜めた明細をそこから移せる)
                if (name !== "") void choose(name);
              }}
            >
              {settings.profiles.map((entry) => (
                <option key={entry.name} value={entry.name}>
                  {entry.name}
                </option>
              ))}
              {/* 列の割り当ては明細の見本から決めるので、新しいプロファイルは
                  明細を開いているときだけ作れる */}
              {file !== undefined && <option value="">{m.csvImport.newProfile}</option>}
            </select>
          </label>
          {/* そのプロファイルに溜めてある明細。別の端末で落としたものも並ぶ */}
          {profile !== undefined && editing === undefined && statements.length > 0 && (
            <label>
              {m.csvImport.statement}
              <select
                // 別のフォルダにある明細を開いているときは、ここからは選んでいない
                value={file?.folder === profile.name ? file.name : ""}
                onChange={(event) => void open(event.target.value)}
              >
                <option value="" />
                {statements.map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
              </select>
            </label>
          )}
          {profile !== undefined &&
            editing === undefined &&
            file?.folder !== undefined &&
            file.folder !== profile.name && (
              <button type="button" onClick={() => void move()}>
                {m.csvImport.moveStatement(profile.name)}
              </button>
            )}
          {profile !== undefined && editing === undefined && file !== undefined && (
            <>
              <button type="button" onClick={() => setEditing("edit")}>
                {m.csvImport.editProfile}
              </button>
              <button
                type="button"
                className="danger"
                onClick={() => setConfirmRemove(true)}
              >
                {m.csvImport.removeProfile}
              </button>
            </>
          )}
        </div>
      )}

      {editing !== undefined && file !== undefined && (
        <ProfileForm
          // 直すときは、いま選んでいるプロファイルを初期値にする
          profile={editing === "edit" ? profile : undefined}
          bytes={file.bytes}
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
            // 改名は、溜めた明細のフォルダの改名でもある
            if (before === undefined) return await choose(made.name);
            await moveKeptFiles(sidecar, before.name, made.name);
            const opened = currentImport()?.file;
            await choose(
              made.name,
              opened?.folder === before.name ? { ...opened, folder: made.name } : opened,
            );
          }}
        />
      )}

      {profile !== undefined && editing === undefined && file !== undefined && (
        <>
          <Rows
            rows={rows}
            header={table[profile.skip] ?? []}
            accounts={accounts}
            matching={(rule) =>
              rows.filter((row) => ruleApplies(rule, row, profile)).length
            }
            hideImported={hideImported}
            onHideImported={(hide) => {
              setHideImported(hide);
              writeLocal(HIDE_IMPORTED_KEY, hide ? "on" : "off");
            }}
            onWrite={write}
            onAddRule={addRule}
            m={m}
          />
          <Rules rules={settings.rules} onRemove={removeRule} m={m} />
        </>
      )}
      {confirmRemove && profile !== undefined && (
        <ConfirmDialog
          message={m.csvImport.confirmRemoveProfile(profile.name)}
          confirmLabel={m.csvImport.removeProfile}
          cancelLabel={m.confirm.cancel}
          danger
          onCancel={() => setConfirmRemove(false)}
          onConfirm={() => void performRemoveProfile()}
        />
      )}
    </section>
  );
}

/** 書き足した記入。取り消すときは、本文ごと保存の直前に戻す。 */
type WrittenEntry = { file: string; before: string; after: string };

/**
 * 記入フォームから渡ってきた、いま書いた一件。
 *
 * 履歴に残る値 (リロードでも戻ってくる) なので、形を確かめてから
 * 使う。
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
      <span className="import-drop-text">{fileName ?? m.csvImport.drop}</span>
      <span className="import-drop-btn" aria-hidden="true">
        {m.csvImport.choose}
      </span>
      <input
        type="file"
        className="sr-only"
        aria-label={m.csvImport.choose}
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
  header,
  accounts,
  matching,
  hideImported,
  onHideImported,
  onWrite,
  onAddRule,
  m,
}: {
  rows: ImportedRow[];
  header: readonly string[];
  accounts: string[];
  matching: (rule: ImportRule) => number;
  hideImported: boolean;
  onHideImported: (hide: boolean) => void;
  onWrite: (draft: TransactionDraft | BalanceDraft) => void;
  onAddRule: (rule: ImportRule) => Promise<void>;
  m: Messages;
}) {
  // 隠すのは実績と重なった行だけ。見込みと重なった行は、実績をこれから書く行として残す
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
      <div className="table-scroll">
        <table className="import-rows">
        <thead>
          <tr>
            <th>{m.csvImport.columns.date}</th>
            <th>{m.csvImport.columns.description}</th>
            <th className="cell-number">{m.csvImport.columns.amount}</th>
            <th>{m.csvImport.columns.account}</th>
            <th>{m.csvImport.columns.counter}</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {shown.map((row) => (
            <Fragment key={row.line}>
            <tr data-imported={row.match !== undefined && !isForecast(row.match)}>
              <td>{row.draft?.date ?? ""}</td>
              <td>
                {/* 台帳に入るとおりに、支払先と摘要を繋いで出す。ルールで
                    支払先だけを決めて摘要を空にすることがある */}
                {row.draft === undefined
                  ? row.cells.join(" ")
                  : [row.draft.payee, row.draft.narration]
                      .filter((part) => part !== "")
                      .join(" ")}
                {row.problem !== undefined && (
                  <span className="import-problem">{m.csvImport.problems[row.problem]}</span>
                )}
              </td>
              <td className="cell-number">{row.key?.number ?? ""}</td>
              {/* 一枚の明細が複数の口座を混ぜるので、その行が入る口座を出す */}
              <td>{row.key?.account ?? ""}</td>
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
                  <button
                    type="button"
                    className="primary"
                    onClick={() => onWrite(row.draft as TransactionDraft)}
                  >
                    {m.csvImport.write}
                  </button>
                )}
              </td>
            </tr>
            {ruleFor === row.line && row.draft !== undefined && (
              <tr>
                <td colSpan={6}>
                  <RuleForm
                    row={row}
                    header={header}
                    accounts={accounts}
                    matching={matching}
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
      </div>
    </>
  );
}

/**
 * ルールを一件書き足す。
 *
 * 最初から書くものではなく、当たらなかった行を見ながら足す。開いたときの条件は
 * 「摘要がこの行の摘要を含む」の一つだけで、そこから店ごとに揺れる部分 (店舗名や
 * 伝票番号) を削ったり、条件を足して狭めたりする。
 *
 * 書くもの (相手科目・支払先・摘要) は、その行がいまどう書かれるかを初期値に
 * する。当たった行はここに書いた通りになるので、摘要を消せば空になる。
 */
function RuleForm({
  row,
  header,
  accounts,
  matching,
  m,
  onAdd,
  onCancel,
}: {
  row: ImportedRow;
  /** 見出しの列。「列」を見る条件で選ばせる。 */
  header: readonly string[];
  accounts: string[];
  /** そのルールがいま何行に当たるか。押す前に行き過ぎに気付けるように。 */
  matching: (rule: ImportRule) => number;
  m: Messages;
  onAdd: (rule: ImportRule) => Promise<void>;
  onCancel: () => void;
}) {
  const [conditions, setConditions] = useState<RuleCondition[]>(() => [
    { field: "description", how: "contains", value: row.draft?.narration ?? "" },
  ]);
  const [account, setAccount] = useState(row.draft?.postings[1].account ?? "");
  const [payee, setPayee] = useState(row.draft?.payee ?? "");
  const [narration, setNarration] = useState(row.draft?.narration ?? "");

  // 支払先と摘要はいつも書き出す。空欄なら空文字として書き、画面で見たとおりに
  // 台帳へ入る。相手科目の空欄だけは「決めない」なので載せない
  const rule: ImportRule = {
    when: conditions,
    then: { ...(account === "" ? {} : { account }), payee, narration },
  };
  useUnsavedChanges(rule);

  const change = (index: number, next: RuleCondition) =>
    setConditions((current) =>
      current.map((condition, at) => (at === index ? next : condition)),
    );

  return (
    <form
      className="import-rule"
      onSubmit={(event) => {
        event.preventDefault();
        if (conditions.length === 0) return;
        void onAdd(rule);
      }}
    >
      <fieldset>
        <legend>{m.csvImport.when}</legend>
        {conditions.map((condition, index) => (
          <Condition
            key={index}
            condition={condition}
            at={index}
            header={header}
            row={row}
            m={m}
            onChange={(next) => change(index, next)}
            onRemove={
              conditions.length === 1
                ? undefined
                : () =>
                    setConditions((current) =>
                      current.filter((_, at) => at !== index),
                    )
            }
          />
        ))}
        <button
          type="button"
          onClick={() =>
            setConditions((current) => [
              ...current,
              { field: "description", how: "contains", value: "" },
            ])
          }
        >
          {m.csvImport.addCondition}
        </button>
      </fieldset>

      <fieldset>
        <legend>{m.csvImport.writes}</legend>
        <label>
          {m.csvImport.ruleAccount}
          <select value={account} onChange={(event) => setAccount(event.target.value)}>
            <option value="" />
            {accounts.map((entry) => (
              <option key={entry} value={entry}>
                {entry}
              </option>
            ))}
          </select>
        </label>
        <label>
          {m.csvImport.fields.payee}
          <input value={payee} onChange={(event) => setPayee(event.target.value)} />
        </label>
        <label>
          {m.csvImport.fields.description}
          <input
            value={narration}
            onChange={(event) => setNarration(event.target.value)}
          />
        </label>
      </fieldset>

      <div className="import-rule-bar">
        <span className="count">{m.csvImport.matching(matching(rule))}</span>
        <button type="submit">{m.csvImport.addRule}</button>
        <button type="button" onClick={onCancel}>
          {m.csvImport.cancel}
        </button>
      </div>
    </form>
  );
}

/** 条件が見るもの。並びは打つ回数の多い順。 */
const CONDITION_FIELDS = ["description", "payee", "column", "amount", "day"] as const;

type ConditionField = (typeof CONDITION_FIELDS)[number];

/** 一つの条件。見るものを選ぶと、その先の欄が入れ替わる。 */
function Condition({
  condition,
  at,
  header,
  row,
  m,
  onChange,
  onRemove,
}: {
  condition: RuleCondition;
  /** 何番目の条件か。読み上げの名前に使う。 */
  at: number;
  header: readonly string[];
  row: ImportedRow;
  m: Messages;
  onChange: (condition: RuleCondition) => void;
  onRemove: (() => void) | undefined;
}) {
  const nth = at + 1;
  const day = Number((row.key?.date ?? "").slice(8, 10)) || 1;

  return (
    <div className="import-condition">
      <select
        aria-label={`${m.csvImport.condition} ${nth}`}
        value={condition.field}
        onChange={(event) =>
          onChange(startCondition(event.target.value as ConditionField, condition, row, day))
        }
      >
        {CONDITION_FIELDS.map((field) => (
          <option key={field} value={field}>
            {m.csvImport.fields[field]}
          </option>
        ))}
      </select>

      {condition.field === "column" && (
        <select
          aria-label={`${m.csvImport.column} ${nth}`}
          value={condition.column}
          onChange={(event) =>
            onChange({ ...condition, column: Number(event.target.value) })
          }
        >
          {header.map((title, column) => (
            <option key={column} value={column}>
              {title}
            </option>
          ))}
        </select>
      )}

      {condition.field === "day" ? (
        <>
          <input
            type="number"
            min={1}
            max={31}
            aria-label={`${m.csvImport.dayFrom} ${nth}`}
            value={condition.from}
            onChange={(event) => onChange({ ...condition, from: Number(event.target.value) })}
          />
          <span>–</span>
          <input
            type="number"
            min={1}
            max={31}
            aria-label={`${m.csvImport.dayTo} ${nth}`}
            value={condition.to}
            onChange={(event) => onChange({ ...condition, to: Number(event.target.value) })}
          />
        </>
      ) : (
        <>
          <select
            aria-label={`${m.csvImport.conditionHow} ${nth}`}
            value={condition.how}
            onChange={(event) =>
              onChange(
                condition.field === "amount"
                  ? { ...condition, how: event.target.value as AmountMatch }
                  : { ...condition, how: event.target.value as RuleMatch },
              )
            }
          >
            {(condition.field === "amount"
              ? (["equals", "at_least", "at_most"] as const)
              : (["contains", "equals", "regex"] as const)
            ).map((how) => (
              <option key={how} value={how}>
                {condition.field === "amount"
                  ? m.csvImport.amountHows[how as AmountMatch]
                  : m.csvImport.hows[how as RuleMatch]}
              </option>
            ))}
          </select>
          <input
            aria-label={`${m.csvImport.conditionValue} ${nth}`}
            inputMode={condition.field === "amount" ? "decimal" : undefined}
            value={condition.value}
            onChange={(event) => onChange({ ...condition, value: event.target.value })}
          />
        </>
      )}

      {onRemove !== undefined && (
        <button
          type="button"
          className="remove-posting"
          aria-label={`${m.csvImport.removeCondition} ${nth}`}
          onClick={onRemove}
        >
          ×
        </button>
      )}
    </div>
  );
}

/** 見るものを変えたときの、新しい条件の初期値。打った値は移せるだけ移す。 */
function startCondition(
  field: ConditionField,
  before: RuleCondition,
  row: ImportedRow,
  day: number,
): RuleCondition {
  const value = "value" in before ? before.value : "";

  switch (field) {
    case "description":
    case "payee":
      return { field, how: "contains", value };
    case "column":
      return { field, column: 0, how: "contains", value };
    case "amount":
      // その行の額を入れておく。一覧に出ている数と同じものを書けるように
      return { field, how: "equals", value: row.key?.number ?? value };
    case "day":
      return { field, from: day, to: day };
  }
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
              <span>{ruleText(rule, m)}</span>
              <button
                type="button"
                className="danger"
                onClick={() => void onRemove(index)}
              >
                {m.csvImport.removeRule}
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** ルール一件を一行で。語順は文言側が決める。 */
function ruleText(rule: ImportRule, m: Messages): string {
  const conditions = rule.when
    .map((condition) => conditionText(condition, m))
    .join(" / ");
  const writes = [
    rule.then.account,
    rule.then.payee === undefined
      ? undefined
      : `${m.csvImport.fields.payee} ${rule.then.payee || m.csvImport.emptyValue}`,
    rule.then.narration === undefined
      ? undefined
      : `${m.csvImport.fields.description} ${rule.then.narration || m.csvImport.emptyValue}`,
  ]
    .filter((part) => part !== undefined && part !== "")
    .join(" / ");

  return m.csvImport.ruleText(conditions, writes);
}

function conditionText(condition: RuleCondition, m: Messages): string {
  if (condition.field === "day") {
    return m.csvImport.conditionText.day(condition.from, condition.to);
  }
  if (condition.field === "amount") {
    return m.csvImport.conditionText.amount(
      m.csvImport.amountHows[condition.how],
      condition.value,
    );
  }
  return m.csvImport.conditionText.text(
    condition.field === "column"
      ? `${m.csvImport.fields.column} ${condition.column + 1}`
      : m.csvImport.fields[condition.field],
    m.csvImport.hows[condition.how],
    condition.value,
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
  "account",
] as const;

type Role = (typeof ROLES)[number];

/**
 * 新しいプロファイルを作る。
 *
 * 列の割り当ては、見出しの列を並べて一つずつ何として読むかを選ぶ形にする。
 * 金額の列がどう分かれているか (符号つき一列、支出だけの一列、入金と出金の
 * 二列) も、選んだ役割から決める。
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
  const { accountOrder } = useLedger();
  const { snapshot, files } = ledger;
  const suggestions = useMemo(
    () =>
      collectSuggestions(
        snapshot.directives,
        snapshot.options,
        accountOrder,
        snapshot.accountRoots,
      ),
    [snapshot, accountOrder],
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
  const [skipAfterHeader, setSkipAfterHeader] = useState(profile?.skipAfterHeader ?? 0);
  const [currency, setCurrency] = useState(
    profile?.currency || (suggestions.currencies[0] ?? ""),
  );
  const [file, setFile] = useState(profile?.file ?? "");
  const [roles, setRoles] = useState<Role[]>(() =>
    profile === undefined ? [] : rolesOf(profile),
  );
  const [accounts, setAccounts] = useState<AccountMapping[]>(profile?.accounts ?? []);
  const [problem, setProblem] = useState<string | undefined>(undefined);
  useUnsavedChanges({
    name,
    account,
    encoding,
    skip,
    skipAfterHeader,
    currency,
    file,
    roles,
    accounts,
  });

  // 見本は、いま選んでいる文字コードで開き直す
  const table = useMemo(
    () => parseCsv(decodeCsv(bytes, encoding), profile?.delimiter ?? ","),
    [bytes, encoding, profile],
  );
  const header = table[skip] ?? [];
  const start = skip + 1 + skipAfterHeader;
  const sample = table[start] ?? [];
  const roleOf = (column: number): Role => roles[column] ?? "none";
  const accountColumn = roles.indexOf("account");

  /**
   * 列を「どの口座か」にしたときの振り分けの初期値。
   *
   * その列に出てくる値を多い順に並べて、口座を選ぶだけにする。値は打てるので、
   * カード番号のように揺れる末尾はその場で削れる。口座を選んでいない値は、
   * 保存のときに落ちる。
   */
  const startAccounts = (column: number) =>
    setAccounts((current) => {
      const decided = current.filter((mapping) => mapping.account !== "");
      const fresh = columnValues(table, start, column)
        .filter((value) => !decided.some((mapping) => value.includes(mapping.value)))
        .map((value) => ({ value, account: "" }));
      return [...decided, ...fresh];
    });

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    const made = buildProfile({
      name,
      account,
      accounts,
      encoding,
      skip,
      skipAfterHeader,
      currency,
      file,
      roles,
      table,
    });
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
          {m.csvImport.skipAfterHeader}
          <input
            type="number"
            min={0}
            value={skipAfterHeader}
            onChange={(event) => setSkipAfterHeader(Math.max(0, Number(event.target.value)))}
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

      <div className="table-scroll">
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
                  onChange={(event) => {
                    const role = event.target.value as Role;
                    setRoles((current) => {
                      const next = [...current];
                      while (next.length < header.length) next.push("none");
                      next[column] = role;
                      return next;
                    });
                    if (role === "account") startAccounts(column);
                  }}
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
      </div>

      {accountColumn >= 0 && (
        <fieldset className="import-accounts">
          <legend>{m.csvImport.accounts}</legend>
          {accounts.map((mapping, index) => (
            <div className="import-account" key={index}>
              <input
                aria-label={`${m.csvImport.accountValue} ${index + 1}`}
                value={mapping.value}
                onChange={(event) =>
                  setAccounts((current) =>
                    current.map((entry, at) =>
                      at === index ? { ...entry, value: event.target.value } : entry,
                    ),
                  )
                }
              />
              <select
                aria-label={`${m.csvImport.account} ${index + 1}`}
                value={mapping.account}
                onChange={(event) =>
                  setAccounts((current) =>
                    current.map((entry, at) =>
                      at === index ? { ...entry, account: event.target.value } : entry,
                    ),
                  )
                }
              >
                <option value="" />
                {suggestions.accounts.map((entry) => (
                  <option key={entry} value={entry}>
                    {entry}
                  </option>
                ))}
              </select>
              {/* 打った値が何行に当たるか。揺れる末尾を削りすぎていないか見る */}
              <span className="count">
                {m.csvImport.matching(matchingRows(table, start, accountColumn, mapping.value))}
              </span>
              <button
                type="button"
                className="remove-posting"
                aria-label={`${m.csvImport.removeAccount} ${index + 1}`}
                onClick={() =>
                  setAccounts((current) => current.filter((_, at) => at !== index))
                }
              >
                ×
              </button>
            </div>
          ))}
          <button
            type="button"
            onClick={() => setAccounts((current) => [...current, { value: "", account: "" }])}
          >
            {m.csvImport.addAccount}
          </button>
        </fieldset>
      )}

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
  accounts: AccountMapping[];
  encoding: CsvEncoding;
  skip: number;
  skipAfterHeader: number;
  currency: string;
  file: string;
  roles: Role[];
  table: string[][];
};

/** 選んだ役割からプロファイルを組む。足りなければ、どこが足りないかを返す。 */
function buildProfile(
  fields: ProfileFields,
): ImportProfile | "needName" | "badName" | "needAccount" | "needDate" | "needAmount" {
  const { name, account, accounts, encoding, skip, skipAfterHeader, currency, file, roles, table } =
    fields;
  if (name.trim() === "") return "needName";
  // 名前はそのまま `imports/<名前>/` のフォルダ名になる
  if (!canBeFolderName(name)) return "badName";
  if (account === "") return "needAccount";

  const columnsOf = (role: Role) =>
    roles.flatMap((found, column) => (found === role ? [column] : []));
  const [date] = columnsOf("date");
  if (date === undefined) return "needDate";

  const amount = amountColumns(columnsOf);
  if (amount === undefined) return "needAmount";

  const accountColumn = columnsOf("account")[0];

  return {
    ...DEFAULT_PROFILE,
    name: name.trim(),
    account,
    // 値か口座の決まっていない振り分けは落とす。列が無ければ振り分けそのものが
    // 効かない
    accounts:
      accountColumn === undefined
        ? []
        : accounts.filter(({ value, account: to }) => value !== "" && to !== ""),
    encoding,
    skip,
    skipAfterHeader,
    currency,
    file,
    columns: {
      date,
      amount,
      description: columnsOf("description"),
      payee: columnsOf("payee")[0],
      currency: columnsOf("currency")[0],
      balance: columnsOf("balance")[0],
      account: accountColumn,
    },
    // 日付の見本は、明細の最初の行のその列。人に打たせない
    dateSample: table[skip + 1 + skipAfterHeader]?.[date] ?? "",
    // 空欄の代わりに `-` を置く明細がある。見えている値から決める
    empty: table.slice(skip + 1 + skipAfterHeader).some((row) => row.includes("-")) ? "-" : "",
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
  put(columns.account, "account");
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

/**
 * その列に出てくる値を、多い順に返す関数。
 *
 * 口座を決める列が取引方法や決済手段で、値の種類が数個なので、
 * 返す数を切る。切られた値は利用者が手で足せる。
 */
function columnValues(
  table: readonly string[][],
  start: number,
  column: number,
): string[] {
  const counts = new Map<string, number>();
  for (const cells of table.slice(start)) {
    const value = normalize(cells[column] ?? "");
    // 空を表す `-` は値ではない
    if (value === "" || value === "-") continue;
    counts.set(value, (counts.get(value) ?? 0) + 1);
  }
  return [...counts]
    .sort(([, left], [, right]) => right - left)
    .slice(0, 20)
    .map(([value]) => value);
}

/** その値が当たる行の数。当てるところは `accountOf` と同じ部分一致。 */
function matchingRows(
  table: readonly string[][],
  start: number,
  column: number,
  value: string,
): number {
  if (value === "") return 0;
  return table
    .slice(start)
    .filter((cells) => normalize(cells[column] ?? "").includes(normalize(value))).length;
}

/** 日付の早い順。読めなかった行は末尾にまとめる。 */
function byDate(rows: ImportedRow[]): ImportedRow[] {
  return [...rows].sort((left, right) => {
    const here = left.draft?.date ?? "9999-12-31";
    const there = right.draft?.date ?? "9999-12-31";
    return here === there ? left.line - right.line : here.localeCompare(there);
  });
}
