import { NavLink, Navigate, Route, Routes } from "react-router-dom";

import { useLedger } from "./ledger/ledgerContext";
import { ErrorsPage } from "./journal/ErrorsPage";
import { JournalPage } from "./journal/JournalPage";
import { OptionsPage } from "./options/OptionsPage";

/**
 * 画面の骨格。台帳の題名と誤りの件数を常に出し、仕訳帳と誤り一覧を切り替える。
 */

export function App() {
  const { state } = useLedger();
  const snapshot = state.status === "ready" ? state.snapshot : undefined;

  return (
    <div className="app">
      <header className="app-header">
        <h1>{snapshot?.options.title ?? "ray"}</h1>
        <nav>
          <NavLink to="/journal">仕訳帳</NavLink>
          <NavLink to="/errors">
            誤り
            {snapshot && snapshot.errors.length > 0 && (
              <span className="count-badge">{snapshot.errors.length}</span>
            )}
          </NavLink>
          <NavLink to="/options">オプション</NavLink>
        </nav>
      </header>
      <main>
        <Routes>
          <Route path="/journal" element={<JournalPage />} />
          <Route path="/errors" element={<ErrorsPage />} />
          <Route path="/options" element={<OptionsPage />} />
          <Route path="*" element={<Navigate to="/journal" replace />} />
        </Routes>
      </main>
    </div>
  );
}
