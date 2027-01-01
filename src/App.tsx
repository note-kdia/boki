import {
  Add,
  Branch,
  ChartLineData,
  Code,
  DocumentImport,
  List,
  Menu,
  Meter,
  Scales,
  Settings,
  SidePanelClose,
  SidePanelOpen,
  TreeViewAlt,
  WarningAlt,
} from "@carbon/icons-react";
import { useEffect, useState } from "react";
import {
  NavLink,
  Navigate,
  Route,
  Routes,
  useLocation,
} from "react-router-dom";

import { useLedger } from "./ledger/ledgerContext";
import { LedgerSwitcher } from "./ledger/LedgerSwitcher";
import { useBokiOptions } from "./ledger/useBokiOptions";
import { ActionFab } from "./ui/ActionFab";
import { readLocal, removeLocal, writeLocal } from "./ui/localMemory";
import type { Messages } from "./ui/messages";
import { useMessages } from "./ui/useMessages";
import { AccountsPage } from "./accounts/AccountsPage";
import { BalanceSheetPage } from "./balances/BalanceSheetPage";
import { IncomeStatementPage } from "./balances/IncomeStatementPage";
import { BudgetPage } from "./plan/BudgetPage";
import { EditorPage } from "./editor/EditorPage";
import { EntryFormDialog } from "./entry/EntryFormDialog";
import { EntryFormPage } from "./entry/EntryFormPage";
import { ImportPage } from "./import/ImportPage";
import { ErrorsPage } from "./journal/ErrorsPage";
import { GitHubCallbackPage } from "./git/GitHubCallbackPage";
import { CALLBACK_PATH } from "./git/githubLogin";
import { GitPage } from "./git/GitPage";
import { SyncBar } from "./git/SyncBar";
import { JournalPage } from "./journal/JournalPage";
import { OptionsPage } from "./options/OptionsPage";
import { UpdateBar } from "./pwa/UpdateBar";

/**
 * 画面の骨格。台帳の題名と誤りの件数を常に出し、画面を切り替える。
 *
 * 上のバーに台帳の題名と同期を置き、その下を左のサイドバーとメイン領域に分ける。
 * 新規入力は PC ではサイドバー最上部のプライマリボタン (モーダル) に一本化し、
 * スマホでは右下の固定 `+` ボタン (`ActionFab`) から簡易入力 (`/new`) を開く。
 */

function titleForPath(pathname: string, m: Messages): string | undefined {
  switch (pathname) {
    case "/balance-sheet":
      return m.nav.balanceSheet;
    case "/income-statement":
      return m.nav.incomeStatement;
    case "/budget":
      return m.nav.budget;
    case "/journal":
      return m.nav.journal;
    case "/accounts":
      return m.nav.accounts;
    case "/import":
      return m.nav.csvImport;
    case "/editor":
      return m.nav.editor;
    case "/errors":
      return m.nav.errors;
    case "/git":
      return m.nav.git;
    case "/options":
      return m.nav.options;
    default:
      return undefined;
  }
}

/** PC で左サイドバーをアイコンレールに格納しているか。端末ごとに覚えておく。 */
const SIDEBAR_COLLAPSED_KEY = "boki.nav.collapsed";

export function App() {
  const { state, git } = useLedger();
  const { options } = useBokiOptions();
  const { pathname } = useLocation();
  const m = useMessages();
  /** 記入の窓を開いているか。どの画面の上にも開く。 */
  const [adding, setAdding] = useState(false);
  /** 行き先の柱を引き出しているか。狭い画面でだけ意味を持つ。 */
  const [menuOpen, setMenuOpen] = useState(false);
  /** 左サイドバーをアイコンのみの細レール (48px) に格納しているか。PC 幅で効く。 */
  const [collapsed, setCollapsed] = useState(
    () => readLocal(SIDEBAR_COLLAPSED_KEY) === "on",
  );
  const snapshot = state.status === "ready" ? state.snapshot : undefined;
  const pageTitle = titleForPath(pathname, m);
  const errorCount = snapshot?.errors.length ?? 0;
  const hasGitActivity =
    git.tracking !== undefined &&
    (git.tracking.ahead > 0 || git.tracking.behind > 0);

  const toggleCollapsed = () => {
    setCollapsed((prev) => {
      const next = !prev;
      if (next) writeLocal(SIDEBAR_COLLAPSED_KEY, "on");
      else removeLocal(SIDEBAR_COLLAPSED_KEY);
      return next;
    });
  };

  // 引き出した柱は Escape でも閉じる。開いているあいだだけ見張る
  useEffect(() => {
    if (!menuOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMenuOpen(false);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [menuOpen]);

  // 文書の言語 (`lang`) を台帳の言語に合わせる
  useEffect(() => {
    document.documentElement.lang = options.language;
  }, [options.language]);

  return (
    <div className="app" data-collapsed={collapsed}>
      <header className="app-top">
        <button
          type="button"
          className="nav-toggle"
          aria-label={m.nav.menu}
          aria-expanded={menuOpen}
          aria-controls="app-side"
          onClick={() => setMenuOpen(!menuOpen)}
        >
          <Menu size={20} aria-hidden="true" />
        </button>
        <LedgerSwitcher title={snapshot?.options.title ?? "boki"} />
        <SyncBar />
      </header>
      {/* 引き出しているあいだ、後ろを覆う。押せば閉じる */}
      {menuOpen && (
        <button
          type="button"
          className="nav-scrim"
          aria-label={m.nav.closeMenu}
          onClick={() => setMenuOpen(false)}
        />
      )}
      <nav
        id="app-side"
        className="app-side"
        data-open={menuOpen}
        data-collapsed={collapsed}
        onClick={() => setMenuOpen(false)}
      >
        <button
          type="button"
          className="primary nav-primary-add"
          aria-label={m.entry.add}
          title={collapsed ? m.entry.add : undefined}
          onClick={() => setAdding(true)}
        >
          <Add size={16} aria-hidden="true" />
          <span className="nav-label">{m.entry.add}</span>
        </button>
        <div className="nav-group">
          <p className="nav-group-label">{m.nav.groups.reports}</p>
          <NavLink
            to="/balance-sheet"
            title={collapsed ? m.nav.balanceSheet : undefined}
          >
            <Scales size={16} aria-hidden="true" className="nav-icon" />
            <span className="nav-label">{m.nav.balanceSheet}</span>
          </NavLink>
          <NavLink
            to="/income-statement"
            title={collapsed ? m.nav.incomeStatement : undefined}
          >
            <ChartLineData size={16} aria-hidden="true" className="nav-icon" />
            <span className="nav-label">{m.nav.incomeStatement}</span>
          </NavLink>
          <NavLink
            to="/budget"
            title={collapsed ? m.nav.budget : undefined}
          >
            <Meter size={16} aria-hidden="true" className="nav-icon" />
            <span className="nav-label">{m.nav.budget}</span>
          </NavLink>
          <NavLink
            to="/journal"
            title={collapsed ? m.nav.journal : undefined}
          >
            <List size={16} aria-hidden="true" className="nav-icon" />
            <span className="nav-label">{m.nav.journal}</span>
          </NavLink>
        </div>
        <div className="nav-group">
          <p className="nav-group-label">{m.nav.groups.ledger}</p>
          <NavLink
            to="/accounts"
            title={collapsed ? m.nav.accounts : undefined}
          >
            <TreeViewAlt size={16} aria-hidden="true" className="nav-icon" />
            <span className="nav-label">{m.nav.accounts}</span>
          </NavLink>
          <NavLink
            to="/import"
            title={collapsed ? m.nav.csvImport : undefined}
          >
            <DocumentImport size={16} aria-hidden="true" className="nav-icon" />
            <span className="nav-label">{m.nav.csvImport}</span>
          </NavLink>
          <NavLink
            to="/editor"
            title={collapsed ? m.nav.editor : undefined}
          >
            <Code size={16} aria-hidden="true" className="nav-icon" />
            <span className="nav-label">{m.nav.editor}</span>
          </NavLink>
          <NavLink
            to="/errors"
            title={
              collapsed
                ? errorCount > 0
                  ? `${m.nav.errors} (${errorCount})`
                  : m.nav.errors
                : undefined
            }
          >
            <WarningAlt size={16} aria-hidden="true" className="nav-icon" />
            <span className="nav-label">{m.nav.errors}</span>
            {errorCount > 0 && (
              <span className="count-badge">{errorCount}</span>
            )}
          </NavLink>
        </div>
        <div className="nav-group">
          <p className="nav-group-label">{m.nav.groups.system}</p>
          <NavLink
            to="/git"
            data-activity={hasGitActivity || undefined}
            title={
              collapsed
                ? git.tracking !== undefined
                  ? `${m.nav.git} (${m.git.trackingLabel(git.tracking.ahead, git.tracking.behind)})`
                  : m.nav.git
                : undefined
            }
          >
            <Branch size={16} aria-hidden="true" className="nav-icon" />
            <span className="nav-label">{m.nav.git}</span>
            {git.tracking !== undefined && (
              <span
                className="tracking"
                title={m.git.trackingLabel(
                  git.tracking.ahead,
                  git.tracking.behind,
                )}
              >
                <span data-some={git.tracking.ahead > 0}>
                  ↑{git.tracking.ahead}
                </span>
                <span data-some={git.tracking.behind > 0}>
                  ↓{git.tracking.behind}
                </span>
              </span>
            )}
          </NavLink>
          <NavLink
            to="/options"
            title={collapsed ? m.nav.options : undefined}
          >
            <Settings size={16} aria-hidden="true" className="nav-icon" />
            <span className="nav-label">{m.nav.options}</span>
          </NavLink>
        </div>
        <button
          type="button"
          className="nav-collapse-toggle"
          aria-label={collapsed ? m.nav.expandNav : m.nav.collapseNav}
          aria-expanded={!collapsed}
          aria-controls="app-side"
          title={collapsed ? m.nav.expandNav : m.nav.collapseNav}
          onClick={(event) => {
            event.stopPropagation();
            toggleCollapsed();
          }}
        >
          {collapsed ? (
            <SidePanelOpen size={16} aria-hidden="true" className="nav-icon" />
          ) : (
            <SidePanelClose size={16} aria-hidden="true" className="nav-icon" />
          )}
          <span className="nav-label">
            {collapsed ? m.nav.expandNav : m.nav.collapseNav}
          </span>
        </button>
      </nav>
      <main>
        <UpdateBar />
        {pageTitle !== undefined && (
          <header className="page-header">
            <h2>{pageTitle}</h2>
          </header>
        )}
        <Routes>
          <Route path="/journal" element={<JournalPage />} />
          <Route path="/balance-sheet" element={<BalanceSheetPage />} />
          <Route path="/income-statement" element={<IncomeStatementPage />} />
          <Route path="/budget" element={<BudgetPage />} />
          <Route path="/new" element={<EntryFormPage />} />
          <Route path="/accounts" element={<AccountsPage />} />
          <Route path="/import" element={<ImportPage />} />
          <Route path="/editor" element={<EditorPage />} />
          <Route path="/errors" element={<ErrorsPage />} />
          <Route path="/git" element={<GitPage />} />
          <Route path={CALLBACK_PATH} element={<GitHubCallbackPage />} />
          <Route path="/options" element={<OptionsPage />} />
          <Route path="*" element={<Navigate to="/journal" replace />} />
        </Routes>
      </main>
      <ActionFab suppressed={adding || menuOpen} />
      {adding && <EntryFormDialog onClose={() => setAdding(false)} />}
    </div>
  );
}
