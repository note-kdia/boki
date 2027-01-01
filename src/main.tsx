import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";

import { App } from "./App";
import { LedgerProvider } from "./ledger/LedgerProvider";
import { registerServiceWorker } from "./pwa/registerServiceWorker";
import "./styles.css";

const container = document.getElementById("root");
if (!container) {
  throw new Error("#root is missing from index.html");
}

createRoot(container).render(
  <StrictMode>
    <BrowserRouter>
      <LedgerProvider>
        <App />
      </LedgerProvider>
    </BrowserRouter>
  </StrictMode>,
);

// `sw.js` はビルドでだけ作られる。最初の描画と取り合わないよう、読み終えてから
if (import.meta.env.PROD && "serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    registerServiceWorker(navigator.serviceWorker, () =>
      location.reload(),
    ).catch((error: unknown) => {
      console.error("Could not register the service worker", error);
    });
  });
}
