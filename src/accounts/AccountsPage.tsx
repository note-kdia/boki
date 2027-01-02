import {
  Add,
  ArrowDown,
  ArrowUp,
  ChevronRight,
  CloseOutline,
  Draggable,
  Edit,
  Reset,
} from "@carbon/icons-react";
import { useMemo, useState, type FormEvent } from "react";

import { isoDate } from "../balances/monthRange";
import { addEntry } from "../entry/addEntry";
import { validateDraft, type CloseDraft, type OpenDraft } from "../entry/draft";
import { chooseTarget, TARGET_KEY } from "../entry/target";
import { EntryDialog } from "../journal/EntryDialog";
import { rootNames, type AccountRoots } from "../ledger/accountRoots";
import { showDate } from "../ledger/dateFormat";
import { includedFiles } from "../ledger/includedFiles";
import { useLedger, type LedgerState } from "../ledger/ledgerContext";
import type { DirectiveJson, SourceLocationJson } from "../ledger/rustledger";
import { useBokiOptions } from "../ledger/useBokiOptions";
import { readLocal } from "../ui/localMemory";
import type { Messages } from "../ui/messages";
import { useMessages } from "../ui/useMessages";
import {
  buildAccountCatalog,
  defaultAccountsFile,
  filterAccountCatalog,
  type AccountCatalogNode,
  type AccountStatusFilter,
} from "./accountCatalog";
import {
  EMPTY_ACCOUNT_ORDER,
  hasCustomOrder,
  moveSibling,
} from "./accountOrder";
import {
  appearanceKey,
  resolveAppearance,
  withAppearance,
  type AccountAppearance,
} from "./accountAppearance";
import { AccountIcon } from "./AccountIcon";
import { AppearanceEditor } from "./AppearanceEditor";

type ReadyLedger = Extract<LedgerState, { status: "ready" }>;

const STATUS_FILTERS: readonly AccountStatusFilter[] = [
  "all",
  "open",
  "closed",
  "unused",
];

type EditingTarget = {
  location: SourceLocationJson;
  directive: DirectiveJson;
};

type DragState = {
  parent: string;
  account: string;
};

/**
 * 勘定科目の確認・整理（開閉・並び替え）を行う専用画面。
 *
 * 通常時は科目名（と例外バッジ）だけの1行表示とし、行をタップして補助情報と
 * 操作を展開する。並び替えはツールバーの「並び替え」モードに切り替えて行う。
 */
export function AccountsPage() {
  const { state } = useLedger();
  const m = useMessages();

  if (state.status === "loading") {
    return <p className="notice">{m.status.loading}</p>;
  }
  if (state.status === "failed") {
    return <p className="notice error">{state.message}</p>;
  }

  return <AccountsContent ledger={state} />;
}

function AccountsContent({ ledger }: { ledger: ReadyLedger }) {
  const {
    check,
    save,
    accountOrder,
    saveAccountOrder,
    accountAppearance,
    saveAccountAppearance,
  } = useLedger();
  const { options } = useBokiOptions();
  const m = useMessages();
  const { snapshot, files } = ledger;
  const roots = snapshot.accountRoots;

  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<AccountStatusFilter>("all");
  const [reordering, setReordering] = useState(false);
  const [expandedAccount, setExpandedAccount] = useState<string | undefined>(
    undefined,
  );
  const [addingPrefix, setAddingPrefix] = useState<string | undefined>(
    undefined,
  );
  const [closingAccount, setClosingAccount] = useState<
    AccountCatalogNode | undefined
  >(undefined);
  const [opened, setOpened] = useState<EditingTarget | undefined>(undefined);
  const [dragging, setDragging] = useState<DragState | undefined>(undefined);
  const [dropTarget, setDropTarget] = useState<string | undefined>(undefined);
  const [settingsError, setSettingsError] = useState<string | undefined>(undefined);

  const candidates = useMemo(
    () => includedFiles(files, snapshot.entryPoint),
    [files, snapshot.entryPoint],
  );
  const fallbackTarget = chooseTarget(candidates, {
    chosen: readLocal(TARGET_KEY),
    defaultFile: options.defaultFile,
    entryPoint: snapshot.entryPoint,
  });
  const preferredFile = useMemo(
    () => defaultAccountsFile(snapshot.directives, candidates, fallbackTarget),
    [snapshot.directives, candidates, fallbackTarget],
  );

  const sections = useMemo(
    () => buildAccountCatalog(snapshot.directives, roots, accountOrder),
    [snapshot.directives, roots, accountOrder],
  );
  const visibleSections = useMemo(
    () =>
      reordering ? sections : filterAccountCatalog(sections, { status, query }),
    [sections, reordering, status, query],
  );

  const openAccounts = useMemo(() => {
    const set = new Set<string>();
    const walk = (node: AccountCatalogNode) => {
      if (node.status === "open") set.add(node.account);
      for (const child of node.children) walk(child);
    };
    for (const section of sections) walk(section.node);
    return set;
  }, [sections]);

  const currentYear = new Date().getFullYear();
  const formatDate = (iso: string) => showDate(iso, options.dates, currentYear);

  const applyOrder = async (
    parent: string,
    siblings: readonly AccountCatalogNode[],
    fromIndex: number,
    toIndex: number,
  ) => {
    const next = moveSibling(
      accountOrder,
      parent,
      siblings.map((s) => s.account),
      fromIndex,
      toIndex,
    );
    if (next === accountOrder) return;
    setSettingsError(undefined);
    try {
      await saveAccountOrder(next);
    } catch (error: unknown) {
      setSettingsError(error instanceof Error ? error.message : String(error));
    }
  };

  const resetOrder = async () => {
    setSettingsError(undefined);
    try {
      await saveAccountOrder(EMPTY_ACCOUNT_ORDER);
    } catch (error: unknown) {
      setSettingsError(error instanceof Error ? error.message : String(error));
    }
  };

  const applyAppearance = async (
    account: string,
    next: AccountAppearance | undefined,
  ) => {
    setSettingsError(undefined);
    try {
      await saveAccountAppearance(
        withAppearance(accountAppearance, account, next),
      );
    } catch (error: unknown) {
      setSettingsError(error instanceof Error ? error.message : String(error));
    }
  };

  const toggleReordering = () => {
    setReordering((prev) => {
      const next = !prev;
      if (next) {
        setExpandedAccount(undefined);
        setAddingPrefix(undefined);
        setClosingAccount(undefined);
      }
      return next;
    });
  };

  const openAddForm = (prefix = "") => {
    setReordering(false);
    setClosingAccount(undefined);
    setAddingPrefix(prefix);
  };

  const renderNodes = (nodes: readonly AccountCatalogNode[]) =>
    nodes.map((node, index) => {
      const siblingDraggable = reordering && nodes.length > 1;
      const isDropTarget =
        dragging !== undefined &&
        dragging.parent === node.parent &&
        dragging.account !== node.account &&
        dropTarget === node.account;
      const isExpanded = !reordering && expandedAccount === node.account;
      const isClosing = !reordering && closingAccount?.account === node.account;
      const editableDirective =
        node.status === "closed"
          ? (node.closeDirective ?? node.openDirective)
          : node.openDirective;
      const editableLocation = editableDirective?.location;
      // アイコンを決める階層の行にだけ出す。子孫は同じものになるので繰り返さない
      const appearance =
        node.depth === 1
          ? resolveAppearance(node.account, accountAppearance, roots)
          : undefined;
      const indent = `${Math.max(0, node.depth - 1) * 1.25}rem`;

      return (
        <li key={node.account} className="account-item">
          {reordering ? (
            <div
              className="account-row"
              data-status={node.status}
              data-reordering="true"
              data-drop-target={isDropTarget ? "true" : undefined}
              draggable={siblingDraggable}
              onDragStart={(event) => {
                if (!siblingDraggable) return;
                event.dataTransfer.effectAllowed = "move";
                event.dataTransfer.setData("text/plain", node.account);
                setDragging({ parent: node.parent, account: node.account });
              }}
              onDragOver={(event) => {
                if (
                  dragging === undefined ||
                  dragging.parent !== node.parent ||
                  dragging.account === node.account
                ) {
                  return;
                }
                event.preventDefault();
                event.dataTransfer.dropEffect = "move";
                if (dropTarget !== node.account) setDropTarget(node.account);
              }}
              onDragLeave={() => {
                if (dropTarget === node.account) setDropTarget(undefined);
              }}
              onDrop={(event) => {
                if (dragging === undefined || dragging.parent !== node.parent) {
                  return;
                }
                event.preventDefault();
                const fromIndex = nodes.findIndex(
                  (each) => each.account === dragging.account,
                );
                setDragging(undefined);
                setDropTarget(undefined);
                if (fromIndex !== -1 && fromIndex !== index) {
                  void applyOrder(node.parent, nodes, fromIndex, index);
                }
              }}
              onDragEnd={() => {
                setDragging(undefined);
                setDropTarget(undefined);
              }}
            >
              <div className="account-name-cell" style={{ paddingLeft: indent }}>
                {siblingDraggable && (
                  <span className="account-drag-handle" aria-hidden="true">
                    <Draggable size={14} />
                  </span>
                )}
                {appearance && <AccountIcon appearance={appearance} />}
                <span className="account-name-text">{node.name}</span>
                {node.status === "closed" && (
                  <span className="kind-badge">{m.accounts.status.closed}</span>
                )}
                {node.status === "unopened" && (
                  <span className="kind-badge flag-pending">
                    {m.accounts.status.unopened}
                  </span>
                )}
              </div>

              <div className="account-actions-cell">
                {siblingDraggable && (
                  <>
                    <button
                      type="button"
                      className="account-icon-btn"
                      disabled={index === 0}
                      aria-label={m.accounts.moveUp(node.account)}
                      title={m.accounts.moveUp(node.account)}
                      onClick={() =>
                        void applyOrder(node.parent, nodes, index, index - 1)
                      }
                    >
                      <ArrowUp size={14} aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      className="account-icon-btn"
                      disabled={index === nodes.length - 1}
                      aria-label={m.accounts.moveDown(node.account)}
                      title={m.accounts.moveDown(node.account)}
                      onClick={() =>
                        void applyOrder(node.parent, nodes, index, index + 1)
                      }
                    >
                      <ArrowDown size={14} aria-hidden="true" />
                    </button>
                  </>
                )}
              </div>
            </div>
          ) : (
            <button
              type="button"
              className="account-row account-row-toggle"
              data-status={node.status}
              data-expanded={isExpanded ? "true" : undefined}
              aria-expanded={isExpanded}
              onClick={() => {
                setExpandedAccount((current) =>
                  current === node.account ? undefined : node.account,
                );
                if (closingAccount?.account === node.account) {
                  setClosingAccount(undefined);
                }
              }}
            >
              <span
                className="account-name-cell"
                style={{ paddingLeft: indent }}
              >
                {appearance && <AccountIcon appearance={appearance} />}
                <span className="account-name-text">{node.name}</span>
                {node.status === "closed" && (
                  <span className="kind-badge">{m.accounts.status.closed}</span>
                )}
                {node.status === "unopened" && (
                  <span className="kind-badge flag-pending">
                    {m.accounts.status.unopened}
                  </span>
                )}
              </span>
              <span className="row-expand-slot" aria-hidden="true">
                <ChevronRight size={14} className="row-chevron" />
              </span>
            </button>
          )}

          {isExpanded && (
            <div className="account-detail-panel">
              {node.status !== "group" && (
                <dl className="account-detail-meta">
                  {node.openDate !== undefined && (
                    <div className="account-detail-pair">
                      <dt>{m.accounts.openDate}</dt>
                      <dd>{formatDate(node.openDate)}</dd>
                    </div>
                  )}
                  {node.closeDate !== undefined && (
                    <div className="account-detail-pair">
                      <dt>{m.accounts.closeDate}</dt>
                      <dd>{formatDate(node.closeDate)}</dd>
                    </div>
                  )}
                  {node.currencies.length > 0 && (
                    <div className="account-detail-pair">
                      <dt>{m.accounts.currenciesLabel}</dt>
                      <dd>{node.currencies.join(", ")}</dd>
                    </div>
                  )}
                  <div className="account-detail-pair">
                    <dt>{m.accounts.usage}</dt>
                    <dd>
                      {node.txCount > 0 ? (
                        <>
                          {m.accounts.txCount(node.txCount)}
                          {node.lastUsed !== undefined &&
                            `・${formatDate(node.lastUsed)}`}
                        </>
                      ) : (
                        m.accounts.unused
                      )}
                    </dd>
                  </div>
                </dl>
              )}

              <div className="account-detail-actions">
                <button
                  type="button"
                  className="btn"
                  aria-label={m.accounts.addChild(node.account)}
                  onClick={() => openAddForm(`${node.account}:`)}
                >
                  <Add size={14} aria-hidden="true" />
                  <span>{m.accounts.addChildLabel}</span>
                </button>
                {editableDirective !== undefined &&
                  editableLocation !== undefined && (
                    <button
                      type="button"
                      className="btn"
                      aria-label={m.accounts.editAccount(node.account)}
                      onClick={() =>
                        setOpened({
                          location: editableLocation,
                          directive: editableDirective,
                        })
                      }
                    >
                      <Edit size={14} aria-hidden="true" />
                      <span>{m.accounts.edit}</span>
                    </button>
                  )}
                {node.status === "open" && (
                  <button
                    type="button"
                    className="btn"
                    aria-label={m.accounts.closeAccount(node.account)}
                    onClick={() => {
                      setAddingPrefix(undefined);
                      setClosingAccount(isClosing ? undefined : node);
                    }}
                  >
                    <CloseOutline size={14} aria-hidden="true" />
                    <span>{m.accounts.close}</span>
                  </button>
                )}
              </div>

              {appearance && (
                <AppearanceEditor
                  account={node.account}
                  appearance={appearance}
                  custom={Object.hasOwn(
                    accountAppearance,
                    appearanceKey(node.account),
                  )}
                  onChange={(next) => void applyAppearance(node.account, next)}
                />
              )}

              {isClosing && (
                <CloseAccountForm
                  node={node}
                  candidates={candidates}
                  defaultFile={
                    node.openDirective?.location?.file !== undefined &&
                    candidates.includes(node.openDirective.location.file)
                      ? node.openDirective.location.file
                      : preferredFile
                  }
                  ledger={ledger}
                  currencyColumn={options.currencyColumn}
                  check={check}
                  save={save}
                  m={m}
                  onDone={() => setClosingAccount(undefined)}
                  onCancel={() => setClosingAccount(undefined)}
                />
              )}
            </div>
          )}

          {node.children.length > 0 && (
            <ol className="account-children">{renderNodes(node.children)}</ol>
          )}
        </li>
      );
    });

  return (
    <div className="accounts-page">
      <div className="accounts-controls">
        {!reordering && (
          <>
            <input
              type="search"
              className="accounts-search"
              aria-label={m.accounts.searchPlaceholder}
              placeholder={m.accounts.searchPlaceholder}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
            <div className="toggles" role="group">
              {STATUS_FILTERS.map((each) => (
                <button
                  key={each}
                  type="button"
                  className="toggle"
                  aria-pressed={status === each}
                  onClick={() => setStatus(each)}
                >
                  {m.accounts.filters[each]}
                </button>
              ))}
            </div>
          </>
        )}
        <div className="accounts-toolbar-actions">
          <button
            type="button"
            className="toggle"
            aria-pressed={reordering}
            onClick={toggleReordering}
          >
            {m.accounts.reorder}
          </button>
          {reordering && hasCustomOrder(accountOrder) && (
            <button
              type="button"
              className="btn"
              onClick={() => void resetOrder()}
            >
              <Reset size={14} aria-hidden="true" />
              <span>{m.accounts.resetOrder}</span>
            </button>
          )}
          {!reordering && (
            <button
              type="button"
              className="toggle"
              aria-pressed={addingPrefix !== undefined}
              onClick={() =>
                addingPrefix === undefined
                  ? openAddForm(`${roots.expenses}:`)
                  : setAddingPrefix(undefined)
              }
            >
              + {m.accounts.add}
            </button>
          )}
        </div>
      </div>

      {settingsError !== undefined && (
        <p className="notice error" role="alert">
          {settingsError}
        </p>
      )}

      {addingPrefix !== undefined && (
        <OpenAccountForm
          key={addingPrefix}
          initialAccount={addingPrefix}
          openAccounts={openAccounts}
          candidates={candidates}
          defaultFile={preferredFile}
          ledger={ledger}
          currencyColumn={options.currencyColumn}
          check={check}
          save={save}
          m={m}
          onDone={() => setAddingPrefix(undefined)}
          onCancel={() => setAddingPrefix(undefined)}
        />
      )}

      {visibleSections.length === 0 ? (
        <p className="notice">{m.accounts.empty}</p>
      ) : (
        <div className="accounts-list">
          {visibleSections.map((section) => (
            <section key={section.root} className="accounts-section">
              <div className="accounts-section-head">
                <span className="accounts-section-title">{section.root}</span>
                {!reordering && (
                  <button
                    type="button"
                    className="account-icon-btn"
                    aria-label={m.accounts.addChild(section.root)}
                    title={m.accounts.addChild(section.root)}
                    onClick={() => openAddForm(`${section.root}:`)}
                  >
                    <Add size={14} aria-hidden="true" />
                  </button>
                )}
              </div>
              {section.node.children.length === 0 ? (
                <p className="accounts-section-empty">
                  {m.accounts.emptySection}
                </p>
              ) : (
                <ol className="account-children">
                  {renderNodes(section.node.children)}
                </ol>
              )}
            </section>
          ))}
        </div>
      )}

      {opened !== undefined && (
        <EntryDialog
          location={opened.location}
          directive={opened.directive}
          text={files[opened.location.file] ?? ""}
          isEntryPoint={opened.location.file === snapshot.entryPoint}
          onClose={() => setOpened(undefined)}
        />
      )}
    </div>
  );
}

function OpenAccountForm({
  initialAccount,
  openAccounts,
  candidates,
  defaultFile,
  ledger,
  currencyColumn,
  check,
  save,
  m,
  onDone,
  onCancel,
}: {
  initialAccount: string;
  openAccounts: ReadonlySet<string>;
  candidates: readonly string[];
  defaultFile: string;
  ledger: ReadyLedger;
  currencyColumn: number;
  check: ReturnType<typeof useLedger>["check"];
  save: ReturnType<typeof useLedger>["save"];
  m: Messages;
  onDone(): void;
  onCancel(): void;
}) {
  const { snapshot, files } = ledger;
  const defaultCurrency = snapshot.options.operating_currencies[0] ?? "";
  const [account, setAccount] = useState(initialAccount);
  const [date, setDate] = useState(() => isoDate(new Date()));
  const [currenciesText, setCurrenciesText] = useState(defaultCurrency);
  const [target, setTarget] = useState(defaultFile);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | undefined>(undefined);

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const trimmed = account.trim();
    if (openAccounts.has(trimmed)) {
      setError(m.accounts.alreadyOpen);
      return;
    }

    const currencies = currenciesText
      .split(/[\s,]+/)
      .map((each) => each.trim())
      .filter((each) => each !== "");
    const draft: OpenDraft = {
      type: "open",
      date,
      account: trimmed,
      currencies,
    };

    const problems = validateDraft(draft, snapshot.accountRoots);
    if (problems.length > 0) {
      setError(describeProblem(problems[0].reason, snapshot.accountRoots, m));
      return;
    }

    setSaving(true);
    setError(undefined);
    try {
      const result = await addEntry(draft, {
        files,
        target,
        roots: snapshot.accountRoots,
        currencyColumn,
        errors: snapshot.errors,
        check,
        save,
      });
      if (result.status === "ledger_broken") {
        setError(m.accounts.ledgerBroken);
        return;
      }
      if (result.status === "generated_broken") {
        setError(m.accounts.generatedBroken);
        return;
      }
      onDone();
    } catch (caught: unknown) {
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setSaving(false);
    }
  };

  return (
    <form className="account-inline-form" onSubmit={(e) => void onSubmit(e)}>
      <div className="account-inline-fields">
        <label className="account-field-name">
          {m.accounts.accountName}
          <input
            type="text"
            value={account}
            placeholder={m.accounts.accountExample(
              snapshot.accountRoots.expenses,
            )}
            autoFocus
            onChange={(event) => {
              setAccount(event.target.value);
              setError(undefined);
            }}
          />
        </label>
        <label>
          {m.accounts.openDate}
          <input
            type="date"
            value={date}
            onChange={(event) => setDate(event.target.value)}
          />
        </label>
        <label>
          {m.accounts.currencies}
          <input
            type="text"
            value={currenciesText}
            placeholder={m.accounts.currenciesExample}
            onChange={(event) => setCurrenciesText(event.target.value)}
          />
        </label>
        {candidates.length > 1 && (
          <label>
            {m.accounts.targetFile}
            <select
              value={target}
              onChange={(event) => setTarget(event.target.value)}
            >
              {candidates.map((file) => (
                <option key={file} value={file}>
                  {file}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
      {error !== undefined && (
        <p className="notice error" role="alert">
          {error}
        </p>
      )}
      <div className="account-inline-actions">
        <button type="submit" className="primary" disabled={saving}>
          {saving ? m.accounts.saving : m.accounts.save}
        </button>
        <button type="button" className="btn" onClick={onCancel}>
          {m.accounts.cancel}
        </button>
      </div>
    </form>
  );
}

function CloseAccountForm({
  node,
  candidates,
  defaultFile,
  ledger,
  currencyColumn,
  check,
  save,
  m,
  onDone,
  onCancel,
}: {
  node: AccountCatalogNode;
  candidates: readonly string[];
  defaultFile: string;
  ledger: ReadyLedger;
  currencyColumn: number;
  check: ReturnType<typeof useLedger>["check"];
  save: ReturnType<typeof useLedger>["save"];
  m: Messages;
  onDone(): void;
  onCancel(): void;
}) {
  const { snapshot, files } = ledger;
  const [date, setDate] = useState(() => isoDate(new Date()));
  const [target, setTarget] = useState(defaultFile);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | undefined>(undefined);

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const draft: CloseDraft = {
      type: "close",
      date,
      account: node.account,
    };

    const problems = validateDraft(draft, snapshot.accountRoots);
    if (problems.length > 0) {
      setError(describeProblem(problems[0].reason, snapshot.accountRoots, m));
      return;
    }

    setSaving(true);
    setError(undefined);
    try {
      const result = await addEntry(draft, {
        files,
        target,
        roots: snapshot.accountRoots,
        currencyColumn,
        errors: snapshot.errors,
        check,
        save,
      });
      if (result.status === "ledger_broken") {
        setError(m.accounts.ledgerBroken);
        return;
      }
      if (result.status === "generated_broken") {
        setError(m.accounts.generatedBroken);
        return;
      }
      onDone();
    } catch (caught: unknown) {
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setSaving(false);
    }
  };

  return (
    <form
      className="account-inline-form account-close-form"
      onSubmit={(e) => void onSubmit(e)}
    >
      <div className="account-inline-fields">
        <label>
          {m.accounts.closeDate}
          <input
            type="date"
            value={date}
            onChange={(event) => setDate(event.target.value)}
          />
        </label>
        {candidates.length > 1 && (
          <label>
            {m.accounts.targetFile}
            <select
              value={target}
              onChange={(event) => setTarget(event.target.value)}
            >
              {candidates.map((file) => (
                <option key={file} value={file}>
                  {file}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
      {error !== undefined && (
        <p className="notice error" role="alert">
          {error}
        </p>
      )}
      <div className="account-inline-actions">
        <button type="submit" className="primary" disabled={saving}>
          {saving ? m.accounts.closing : m.accounts.close}
        </button>
        <button type="button" className="btn" onClick={onCancel}>
          {m.accounts.cancel}
        </button>
      </div>
    </form>
  );
}

function describeProblem(
  reason: ReturnType<typeof validateDraft>[number]["reason"],
  roots: AccountRoots,
  m: Messages,
): string {
  return reason === "account_name"
    ? m.entry.problems.account_name(rootNames(roots))
    : m.entry.problems[reason];
}
