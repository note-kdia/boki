import { ChevronDown } from "@carbon/icons-react";
import { useEffect, useState } from "react";

import { useMessages } from "../ui/useMessages";
import { useLedger } from "./ledgerContext";
import { NewLedgerDialog } from "./NewLedgerDialog";

/**
 * 台帳の切り替え。見出し (台帳の題名) を押すと、この端末にある台帳が並ぶ。
 *
 * 一覧に出る名前は、その台帳を最後に開いたときの題名の控え
 * (`storage/ledgers.ts`)。
 */

export function LedgerSwitcher({ title }: { title: string }) {
  const { ledgers } = useLedger();
  const m = useMessages();

  const [open, setOpen] = useState(false);
  // 台帳を増やすときは、一覧ではなく窓で訊く
  const [adding, setAdding] = useState(false);
  const [problem, setProblem] = useState<string | undefined>(undefined);

  // 外を押すか Escape で閉じる。開いているあいだだけ見張る
  useEffect(() => {
    if (!open) return;

    const close = () => setOpen(false);
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") close();
    };
    document.addEventListener("click", close);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("click", close);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const fail = (error: unknown) =>
    setProblem(error instanceof Error ? error.message : String(error));

  const choose = (id: string) => {
    setOpen(false);
    if (id === ledgers.current) return;
    setProblem(undefined);
    ledgers.select(id).catch(fail);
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
          <span>{title}</span>
          <ChevronDown
            size={16}
            aria-hidden="true"
            className="ledger-switcher-chevron"
          />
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
          <li className="ledger-menu-divider">
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                setAdding(true);
              }}
            >
              {m.ledgers.new}
            </button>
          </li>
        </ul>
      )}

      {adding && <NewLedgerDialog onClose={() => setAdding(false)} />}

      {problem !== undefined && <p className="notice error">{problem}</p>}
    </div>
  );
}
