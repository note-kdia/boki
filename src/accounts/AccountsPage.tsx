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
import { Link } from "react-router-dom";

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
 * 勘定科目の一覧・棚卸し・開閉・並び替えを行う画面。
 *
 * ここで決めた並び順は `accounts.json` に保存され、モバイルの簡易入力・
 * サジェスト候補・仕訳帳フィルタ・貸借対照表・損益計算書へ反映される。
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
  const { check, save, accountOrder, saveAccountOrder } = useLedger();
  const { options } = useBokiOptions();
  const m = useMessages();
  const { snapshot, files } = ledger;
  const roots = snapshot.accountRoots;

  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<AccountStatusFilter>("all");
  const [addingPrefix, setAddingPrefix] = useState<string | undefined>(
    undefined,
  );
  const [closingAccount, setClosingAccount] = useState<
    AccountCatalogNode | undefined
  >(undefined);
  const [opened, setOpened] = useState<EditingTarget | undefined>(undefined);
  const [dragging, setDragging] = useState<DragState | undefined>(undefined);
  const [dropTarget, setDropTarget] = useState<string | undefined>(undefined);
  const [orderError, setOrderError] = useState<string | undefined>(undefined);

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
    () => filterAccountCatalog(sections, { status, query }),
    [sections, status, query],
  );

  const isFiltered = status !== "all" || query.trim() !== "";
  const canReorder = !isFiltered;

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
    setOrderError(undefined);
    try {
      await saveAccountOrder(next);
    } catch (error: unknown) {
      setOrderError(error instanceof Error ? error.message : String(error));
    }
  };

  const resetOrder = async () => {
    setOrderError(undefined);
    try {
      await saveAccountOrder(EMPTY_ACCOUNT_ORDER);
    } catch (error: unknown) {
      setOrderError(error instanceof Error ? error.message : String(error));
    }
  };

  const openAddForm = (prefix = "") => {
    setClosingAccount(undefined);
    setAddingPrefix(prefix);
  };

  const renderNodes = (nodes: readonly AccountCatalogNode[]) =>
    nodes.map((node, index) => {
      const siblingDraggable = canReorder && nodes.length > 1;
      const isDropTarget =
        dragging !== undefined &&
        dragging.parent === node.parent &&
        dragging.account !== node.account &&
        dropTarget === node.account;
      const editableDirective =
        node.status === "closed"
          ? (node.closeDirective ?? node.openDirective)
          : node.openDirective;
      const editableLocation = editableDirective?.location;
      const isClosing = closingAccount?.account === node.account;

      return (
        <li key={node.account} className="account-item">
          <div
            className="account-row"
            data-status={node.status}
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
            <div
              className="account-name-cell"
              style={{
                paddingLeft: `${Math.max(0, node.depth - 1) * 1.25}rem`,
              }}
            >
              {siblingDraggable && (
                <span className="account-drag-handle" aria-hidden="true">
                  <Draggable size={14} />
                </span>
              )}
              {node.status === "group" ? (
                <span className="account-group-name">{node.name}</span>
              ) : (
                <Link
                  to={`/journal?account=${encodeURIComponent(node.account)}`}
                  className="tree-link"
                >
                  <span className="tree-link-name">{node.name}</span>
                  <ChevronRight
                    size={14}
                    aria-hidden="true"
                    className="tree-link-chevron"
                  />
                </Link>
              )}
              {node.status === "closed" && (
                <span className="kind-badge">{m.accounts.status.closed}</span>
              )}
              {node.status === "unopened" && (
                <span className="kind-badge flag-pending">
                  {m.accounts.status.unopened}
                </span>
              )}
            </div>

            <div className="account-meta-cell">
              {node.currencies.length > 0 && (
                <span className="account-currencies">
                  {node.currencies.join(", ")}
                </span>
              )}
              {node.status !== "group" && (
                <span className="account-usage">
                  {node.txCount > 0 ? (
                    <>
                      {m.accounts.txCount(node.txCount)}
                      {node.lastUsed !== undefined &&
                        `・${formatDate(node.lastUsed)}`}
                    </>
                  ) : (
                    m.accounts.unused
                  )}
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
              <button
                type="button"
                className="account-icon-btn"
                aria-label={m.accounts.addChild(node.account)}
                title={m.accounts.addChild(node.account)}
                onClick={() => openAddForm(`${node.account}:`)}
              >
                <Add size={14} aria-hidden="true" />
              </button>
              {editableDirective !== undefined &&
                editableLocation !== undefined && (
                  <button
                    type="button"
                    className="account-icon-btn"
                    aria-label={m.accounts.editAccount(node.account)}
                    title={m.accounts.editAccount(node.account)}
                    onClick={() =>
                      setOpened({
                        location: editableLocation,
                        directive: editableDirective,
                      })
                    }
                  >
                    <Edit size={14} aria-hidden="true" />
                  </button>
                )}
              {node.status === "open" && (
                <button
                  type="button"
                  className="account-icon-btn"
                  aria-label={m.accounts.closeAccount(node.account)}
                  title={m.accounts.closeAccount(node.account)}
                  onClick={() => {
                    setAddingPrefix(undefined);
                    setClosingAccount(isClosing ? undefined : node);
                  }}
                >
                  <CloseOutline size={14} aria-hidden="true" />
                </button>
              )}
            </div>
          </div>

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

          {node.children.length > 0 && (
            <ol className="account-children">{renderNodes(node.children)}</ol>
          )}
        </li>
      );
    });

  return (
    <div className="accounts-page">
      <div className="accounts-controls">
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
        <div className="accounts-toolbar-actions">
          {hasCustomOrder(accountOrder) && (
            <button
              type="button"
              className="btn"
              onClick={() => void resetOrder()}
            >
              <Reset size={14} aria-hidden="true" />
              <span>{m.accounts.resetOrder}</span>
            </button>
          )}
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
        </div>
      </div>

      {orderError !== undefined && (
        <p className="notice error" role="alert">
          {orderError}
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
                <button
                  type="button"
                  className="account-icon-btn"
                  aria-label={m.accounts.addChild(section.root)}
                  title={m.accounts.addChild(section.root)}
                  onClick={() => openAddForm(`${section.root}:`)}
                >
                  <Add size={14} aria-hidden="true" />
                </button>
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
