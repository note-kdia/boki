import { useMemo, useState } from "react";
import { Link } from "react-router-dom";

import { findDuplicates } from "../ledger/duplicates";
import { useLedger } from "../ledger/ledgerContext";
import type { BeancountError, DirectiveJson } from "../ledger/rustledger";
import type { Messages } from "../ui/messages";
import { useMessages } from "../ui/useMessages";
import { EntryDialog } from "./EntryDialog";

/**
 * 台帳の誤り一覧。
 *
 * パースエラーと検証エラーを、ファイルと行、直し方の助言とともに出す。
 * 各エラー位置はエディタの該当行へのリンクになり、重複候補はその場で
 * EntryDialog を開いて修正・削除できる (Breakdown からの即座の回復)。
 */

export function ErrorsPage() {
  const { state } = useLedger();
  const m = useMessages();
  const [opened, setOpened] = useState<DirectiveJson | undefined>(undefined);

  if (state.status === "loading") {
    return <p className="notice">{m.status.loading}</p>;
  }
  if (state.status === "failed") {
    return <p className="notice error">{state.message}</p>;
  }

  const { errors } = state.snapshot;

  return (
    <>
      {errors.length === 0 ? (
        <p className="notice">{m.errors.none}</p>
      ) : (
        <ErrorList
          errors={errors}
          entryPoint={state.snapshot.entryPoint}
          m={m}
        />
      )}
      <Duplicates
        directives={state.snapshot.directives}
        onOpen={setOpened}
        m={m}
      />
      {opened?.location !== undefined && (
        <EntryDialog
          location={opened.location}
          directive={opened}
          text={state.files[opened.location.file] ?? ""}
          isEntryPoint={opened.location.file === state.snapshot.entryPoint}
          onClose={() => setOpened(undefined)}
        />
      )}
    </>
  );
}

function ErrorList({
  errors,
  entryPoint,
  m,
}: {
  errors: readonly BeancountError[];
  entryPoint: string;
  m: Messages;
}) {
  return (
    <ul className="errors">
      {errors.map((error, index) => {
        const file = error.file ?? entryPoint;
        const at =
          file +
          (error.line !== null ? `:${error.line}` : "") +
          (error.column !== null ? `:${error.column}` : "");
        const params = new URLSearchParams({ file });
        if (error.line !== null) params.set("line", String(error.line));
        return (
          <li key={index} className={`error-item severity-${error.severity}`}>
            <p className="where">
              <Link
                to={`/editor?${params.toString()}`}
                className="where-link"
                aria-label={m.errors.openInEditor(at)}
              >
                {at}
              </Link>
              <span className="phase">
                {[error.phase, error.code].filter((part) => part).join(" ")}
              </span>
            </p>
            <p className="message">{error.message}</p>
            {error.hint && <p className="hint">{error.hint}</p>}
          </li>
        );
      })}
    </ul>
  );
}

/**
 * 重なっている記入の候補。
 *
 * 台帳を丸ごと見るが、突き合わせるのは日付の許容幅に入るものだけで、開くたびに
 * 数え直しても軽いので、数え直すボタンは置かない。
 *
 * 片方が見込み (`#`) の組も同じ一覧に出し、台帳に書いてある記号をそのまま
 * 添える。
 */
function Duplicates({
  directives,
  onOpen,
  m,
}: {
  directives: readonly DirectiveJson[];
  onOpen(directive: DirectiveJson): void;
  m: Messages;
}) {
  const candidates = useMemo(() => findDuplicates(directives), [directives]);
  if (candidates.length === 0) return null;

  return (
    <section className="duplicates">
      <h2>{m.errors.duplicates}</h2>
      <p className="hint">{m.errors.duplicatesHint}</p>
      <ul className="errors">
        {candidates.map((candidate, index) => (
          <li key={index} className="error-item severity-warning">
            <Written directive={candidate.earlier} onOpen={onOpen} m={m} />
            <Written directive={candidate.entry} onOpen={onOpen} m={m} />
          </li>
        ))}
      </ul>
    </section>
  );
}

/**
 * 候補の一件。何を書いたものかと、台帳のどこに書いてあるか。
 * 位置を押すとその場で EntryDialog が開き、重複した予測などを即座に削除できる。
 */
function Written({
  directive,
  onOpen,
  m,
}: {
  directive: DirectiveJson;
  onOpen(directive: DirectiveJson): void;
  m: Messages;
}) {
  return (
    <p className="message">
      {directive.date} {flagOf(directive)} {titleOf(directive)}
      {directive.location && (
        <button
          type="button"
          className="link-button where"
          aria-label={m.journal.openEntry(directive.date)}
          onClick={() => onOpen(directive)}
        >
          {`${directive.location.file}:${directive.location.line}`}
        </button>
      )}
    </p>
  );
}

/** 台帳に書いてある記号そのもの。 */
function flagOf(directive: DirectiveJson): string {
  return directive.type === "transaction" ? directive.flag : "";
}

/** 候補が取引だけなので、支払先と摘要をつないだものを見出しにする。 */
function titleOf(directive: DirectiveJson): string {
  if (directive.type !== "transaction") return "";
  return [directive.payee, directive.narration]
    .filter((part) => part !== undefined && part !== "")
    .join(" ");
}
