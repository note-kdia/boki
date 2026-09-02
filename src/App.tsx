import { useEffect } from "react";
import { NavLink, Navigate, Route, Routes } from "react-router-dom";

import { useLedger } from "./ledger/ledgerContext";
import { useRayOptions } from "./ledger/useRayOptions";
import { useMessages } from "./ui/useMessages";
import { BalancesPage } from "./balances/BalancesPage";
import { EditorPage } from "./editor/EditorPage";
import { EntryFormPage } from "./entry/EntryFormPage";
import { ErrorsPage } from "./journal/ErrorsPage";
import { JournalPage } from "./journal/JournalPage";
import { OptionsPage } from "./options/OptionsPage";

/**
 * 画面の骨格。台帳の題名と誤りの件数を常に出し、仕訳帳と誤り一覧を切り替える。
 */

export function App() {
  const { state } = useLedger();
  const { options } = useRayOptions();
  const m = useMessages();
  const snapshot = state.status === "ready" ? state.snapshot : undefined;

  // 台帳が言語を決めるので、文書の言語もそれに従わせる
  useEffect(() => {
    document.documentElement.lang = options.language;
  }, [options.language]);

  return (
    <div className="app">
      <header className="app-header">
        <h1>{snapshot?.options.title ?? "ray"}</h1>
        <nav>
          <NavLink to="/journal">{m.nav.journal}</NavLink>
          <NavLink to="/balances">{m.nav.balances}</NavLink>
          <NavLink to="/new">{m.nav.newEntry}</NavLink>
          <NavLink to="/editor">{m.nav.editor}</NavLink>
          <NavLink to="/errors">
            {m.nav.errors}
            {snapshot && snapshot.errors.length > 0 && (
              <span className="count-badge">{snapshot.errors.length}</span>
            )}
          </NavLink>
          <NavLink to="/options">{m.nav.options}</NavLink>
        </nav>
      </header>
      <main>
        <Routes>
          <Route path="/journal" element={<JournalPage />} />
          <Route path="/balances" element={<BalancesPage />} />
          <Route path="/new" element={<EntryFormPage />} />
          <Route path="/editor" element={<EditorPage />} />
          <Route path="/errors" element={<ErrorsPage />} />
          <Route path="/options" element={<OptionsPage />} />
          <Route path="*" element={<Navigate to="/journal" replace />} />
        </Routes>
      </main>
    </div>
  );
}
