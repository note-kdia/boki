import { useEffect, useState, type FormEvent } from "react";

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
  // 台帳を増やしているあいだは、一覧の代わりに入力欄を出す
  const [adding, setAdding] = useState(false);
  const [source, setSource] = useState<"here" | "remote">("here");
  const [value, setValue] = useState("");
  const [problem, setProblem] = useState<string | undefined>(undefined);

  // 外を押すか Escape で閉じる。開いているあいだだけ見張る
  useEffect(() => {
    if (!open) return;

    const close = () => {
      setOpen(false);
      setAdding(false);
    };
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

  /** ここに作るか、リモートから引いてくるか。どちらも台帳が一つ増える。 */
  const add = (event: FormEvent) => {
    event.preventDefault();
    const text = value.trim();
    setOpen(false);
    setAdding(false);
    setProblem(undefined);
    setValue("");

    if (source === "here") {
      ledgers.create(text).catch(fail);
      return;
    }
    ledgers
      .clone(text)
      .then((outcome) => {
        if (outcome.status === "empty") setProblem(m.ledgers.empty);
        else if (outcome.status === "unreachable") {
          setProblem(m.git.unreachable(outcome.reason));
        }
      })
      .catch(fail);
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

      {open &&
        (adding ? (
          <form className="ledger-menu ledger-new" onSubmit={add}>
            <div className="toggles">
              <button
                type="button"
                className="toggle"
                aria-pressed={source === "here"}
                onClick={() => setSource("here")}
              >
                {m.ledgers.here}
              </button>
              <button
                type="button"
                className="toggle"
                aria-pressed={source === "remote"}
                onClick={() => setSource("remote")}
              >
                {m.ledgers.fromRemote}
              </button>
            </div>
            <div className="ledger-new-row">
              <label>
                {source === "here" ? m.ledgers.name : m.ledgers.remoteUrl}
                <input
                  type={source === "here" ? "text" : "url"}
                  value={value}
                  autoFocus
                  // 台帳の名前も URL も、覚えさせたい類のものではない。
                  // パスワードマネージャが割り込まないよう、それぞれの印を置く
                  autoComplete="off"
                  data-1p-ignore
                  data-lpignore="true"
                  data-form-type="other"
                  onChange={(event) => setValue(event.target.value)}
                />
              </label>
              <button type="submit" disabled={value.trim() === ""}>
                {source === "here" ? m.ledgers.create : m.ledgers.clone}
              </button>
            </div>
          </form>
        ) : (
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
              <button type="button" onClick={() => setAdding(true)}>
                {m.ledgers.new}
              </button>
            </li>
          </ul>
        ))}

      {problem !== undefined && <p className="notice error">{problem}</p>}
    </div>
  );
}
