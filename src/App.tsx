import {
  Add,
  Branch,
  ChartLineData,
  Code,
  DocumentImport,
  List,
  Menu,
  Meter,
  Scale,
  Settings,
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
import type { Messages } from "./ui/messages";
import { useMessages } from "./ui/useMessages";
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

export function App() {
  const { state, git } = useLedger();
  const { options } = useBokiOptions();
  const { pathname } = useLocation();
  const m = useMessages();
  /** 記入の窓を開いているか。どの画面の上にも開く。 */
  const [adding, setAdding] = useState(false);
  /** 行き先の柱を引き出しているか。狭い画面でだけ意味を持つ。 */
  const [menuOpen, setMenuOpen] = useState(false);
  const snapshot = state.status === "ready" ? state.snapshot : undefined;
  const pageTitle = titleForPath(pathname, m);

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
    <div className="app">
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
        onClick={() => setMenuOpen(false)}
      >
        <button
          type="button"
          className="primary nav-primary-add"
          onClick={() => setAdding(true)}
        >
          <Add size={16} aria-hidden="true" />
          <span>{m.entry.add}</span>
        </button>
        <div className="nav-group">
          <p className="nav-group-label">{m.nav.groups.reports}</p>
          <NavLink to="/balance-sheet">
            <Scale size={16} aria-hidden="true" className="nav-icon" />
            <span>{m.nav.balanceSheet}</span>
          </NavLink>
          <NavLink to="/income-statement">
            <ChartLineData size={16} aria-hidden="true" className="nav-icon" />
            <span>{m.nav.incomeStatement}</span>
          </NavLink>
          <NavLink to="/budget">
            <Meter size={16} aria-hidden="true" className="nav-icon" />
            <span>{m.nav.budget}</span>
          </NavLink>
          <NavLink to="/journal">
            <List size={16} aria-hidden="true" className="nav-icon" />
            <span>{m.nav.journal}</span>
          </NavLink>
        </div>
        <div className="nav-group">
          <p className="nav-group-label">{m.nav.groups.ledger}</p>
          <NavLink to="/import">
            <DocumentImport size={16} aria-hidden="true" className="nav-icon" />
            <span>{m.nav.csvImport}</span>
          </NavLink>
          <NavLink to="/editor">
            <Code size={16} aria-hidden="true" className="nav-icon" />
            <span>{m.nav.editor}</span>
          </NavLink>
          <NavLink to="/errors">
            <WarningAlt size={16} aria-hidden="true" className="nav-icon" />
            <span>{m.nav.errors}</span>
            {snapshot && snapshot.errors.length > 0 && (
              <span className="count-badge">{snapshot.errors.length}</span>
            )}
          </NavLink>
        </div>
        <div className="nav-group">
          <p className="nav-group-label">{m.nav.groups.system}</p>
          <NavLink to="/git">
            <Branch size={16} aria-hidden="true" className="nav-icon" />
            <span>{m.nav.git}</span>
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
          <NavLink to="/options">
            <Settings size={16} aria-hidden="true" className="nav-icon" />
            <span>{m.nav.options}</span>
          </NavLink>
        </div>
      </nav>
      <main>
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
