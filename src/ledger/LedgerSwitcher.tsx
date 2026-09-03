import { useEffect, useState } from "react";

import { useMessages } from "../ui/useMessages";
import { useLedger } from "./ledgerContext";

/**
 * 台帳の切り替え。見出し (台帳の題名) を押すと、この端末にある台帳が並ぶ。
 *
 * 一覧に出る名前は、その台帳を最後に開いたときの題名の控え。他の台帳の題名を
 * 出すためだけに、台帳を全部開いてパースはしない (`storage/ledgers.ts`)。
 */

export function LedgerSwitcher({ title }: { title: string }) {
  const { ledgers } = useLedger();
  const m = useMessages();

  const [open, setOpen] = useState(false);
  const [problem, setProblem] = useState<string | undefined>(undefined);

  // 外を押すか Escape で閉じる。開いているあいだだけ見張る
  useEffect(() => {
    if (!open) return;

    const close = () => setOpen(false);
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("click", close);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("click", close);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const choose = (id: string) => {
    setOpen(false);
    if (id === ledgers.current) return;
    setProblem(undefined);
    ledgers
      .select(id)
      .catch((error: unknown) =>
        setProblem(error instanceof Error ? error.message : String(error)),
      );
  };

  return (
    <div
      className="ledger-switcher"
      // 外を押したら閉じる見張りに、この中の押下を拾わせない
      onClick={(event) => event.stopPropagation()}
    >
      <h1>
        <button
          type="button"
          aria-haspopup="menu"
          aria-expanded={open}
          title={m.ledgers.switch}
          onClick={() => setOpen(!open)}
        >
          {title}
        </button>
      </h1>

      {open && (
        <ul className="ledger-menu" aria-label={m.ledgers.switch}>
          {ledgers.entries.map((entry) => (
            <li key={entry.id}>
              <button
                type="button"
                aria-current={entry.id === ledgers.current}
                onClick={() => choose(entry.id)}
              >
                {entry.name}
              </button>
            </li>
          ))}
        </ul>
      )}

      {problem !== undefined && <p className="notice error">{problem}</p>}
    </div>
  );
}
