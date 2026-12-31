import { useEffect, useState } from "react";
import { NavLink, Navigate, Route, Routes } from "react-router-dom";

import { useLedger } from "./ledger/ledgerContext";
import { LedgerSwitcher } from "./ledger/LedgerSwitcher";
import { useBokiOptions } from "./ledger/useBokiOptions";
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
 * 上のバーに台帳の題名と同期 (pull / push) を置き、その下を柱と中身に分ける。
 * 行き先は左の柱に縦に並べる。
 *
 * 記入だけは行き先の脇に「+」を添える。記入が他の画面を見ている途中で挟まる
 * ので、いま見ている画面のまま窓で書けるようにする。
 *
 * 柱を置くには狭い画面 (スマホ) では、柱を画面の外に隠し、上のバーの左端の
 * ボタンで左から引き出す。行き先を押せば柱はそのまま閉じる。
 */

export function App() {
  const { state, git } = useLedger();
  const { options } = useBokiOptions();
  const m = useMessages();
  /** 記入の窓を開いているか。どの画面の上にも開く。 */
  const [adding, setAdding] = useState(false);
  /** 行き先の柱を引き出しているか。狭い画面でだけ意味を持つ。 */
  const [menuOpen, setMenuOpen] = useState(false);
  const snapshot = state.status === "ready" ? state.snapshot : undefined;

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
          <MenuIcon />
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
      {/* 見る画面・書く画面・設定の三組に分け、組のあいだに区切り線を引く */}
      <nav
        id="app-side"
        className="app-side"
        data-open={menuOpen}
        // 行き先も「+」も、押せば用は済む。引き出したままにしない
        onClick={() => setMenuOpen(false)}
      >
        <div className="nav-group">
          <NavLink to="/balance-sheet">{m.nav.balanceSheet}</NavLink>
          <NavLink to="/income-statement">{m.nav.incomeStatement}</NavLink>
          <NavLink to="/budget">{m.nav.budget}</NavLink>
          <NavLink to="/journal">{m.nav.journal}</NavLink>
        </div>
        <div className="nav-group">
          <div className="nav-row">
            <NavLink to="/new">{m.nav.newEntry}</NavLink>
            {/* 記入の画面へ移らずに、いまの画面のまま一件書く */}
            <button
              type="button"
              className="nav-add"
              aria-label={m.entry.add}
              title={m.entry.add}
              onClick={() => setAdding(true)}
            >
              +
            </button>
          </div>
          <NavLink to="/import">{m.nav.csvImport}</NavLink>
          <NavLink to="/editor">{m.nav.editor}</NavLink>
          <NavLink to="/errors">
            {m.nav.errors}
            {snapshot && snapshot.errors.length > 0 && (
              <span className="count-badge">{snapshot.errors.length}</span>
            )}
          </NavLink>
        </div>
        <div className="nav-group">
          <NavLink to="/git">
            {m.nav.git}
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
          <NavLink to="/options">{m.nav.options}</NavLink>
        </div>
      </nav>
      <main>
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
      {adding && <EntryFormDialog onClose={() => setAdding(false)} />}
    </div>
  );
}

/**
 * 三本線。柱を引き出すボタンの印として広く使われている形をそのまま描く。
 *
 * SVG で描く (`SyncBar` の印と同じ)。
 */
function MenuIcon() {
  return (
    <svg
      viewBox="0 0 16 16"
      width="16"
      height="16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      aria-hidden="true"
    >
      <path d="M2 4h12M2 8h12M2 12h12" />
    </svg>
  );
}
