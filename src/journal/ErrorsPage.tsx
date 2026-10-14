import { useMemo } from "react";

import { findDuplicates } from "../ledger/duplicates";
import { useLedger } from "../ledger/ledgerContext";
import type { BeancountError, DirectiveJson } from "../ledger/rustledger";
import type { Messages } from "../ui/messages";
import { useMessages } from "../ui/useMessages";

/**
 * 台帳の誤り一覧。
 *
 * パースエラーと検証エラーを、ファイルと行、直し方の助言とともに出す。
 *
 * 同じ記入を二度書いた候補も、誤りとは別の節に出す。候補は台帳の誤りではない
 * (同じ日に同じ額を二度買うことはある) ことを前提に、消すかどうかは利用者が
 * 決める。
 */

export function ErrorsPage() {
  const { state } = useLedger();
  const m = useMessages();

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
        <ErrorList errors={errors} entryPoint={state.snapshot.entryPoint} />
      )}
      <Duplicates directives={state.snapshot.directives} m={m} />
    </>
  );
}

function ErrorList({
  errors,
  entryPoint,
}: {
  errors: readonly BeancountError[];
  entryPoint: string;
}) {
  return (
    <ul className="errors">
      {errors.map((error, index) => (
        <li key={index} className={`error-item severity-${error.severity}`}>
          <p className="where">
            {error.file ?? entryPoint}
            {error.line !== null && `:${error.line}`}
            {error.column !== null && `:${error.column}`}
            <span className="phase">
              {[error.phase, error.code].filter((part) => part).join(" ")}
            </span>
          </p>
          <p className="message">{error.message}</p>
          {error.hint && <p className="hint">{error.hint}</p>}
        </li>
      ))}
    </ul>
  );
}

/**
 * 重なっている記入の候補。
 *
 * 台帳を丸ごと見るが、突き合わせるのは日付の許容幅に入るものだけで、開くたびに
 * 数え直しても軽いことを前提に、数え直すボタンは置かない。
 *
 * 片方が見込み (`#`) の組も同じ一覧に出し、台帳に書いてある記号をそのまま
 * 添える。
 */
function Duplicates({
  directives,
  m,
}: {
  directives: readonly DirectiveJson[];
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
            <Written directive={candidate.earlier} />
            <Written directive={candidate.entry} />
          </li>
        ))}
      </ul>
    </section>
  );
}

/**
 * 候補の一件。何を書いたものかと、台帳のどこに書いてあるか。
 *
 * 記号 (`*` `!` `#`) も台帳に書いてあるとおりに添える。
 */
function Written({ directive }: { directive: DirectiveJson }) {
  return (
    <p className="message">
      {directive.date} {flagOf(directive)} {titleOf(directive)}
      {directive.location && (
        <span className="where">
          {`${directive.location.file}:${directive.location.line}`}
        </span>
      )}
    </p>
  );
}

/** 台帳に書いてある記号そのもの。 */
function flagOf(directive: DirectiveJson): string {
  return directive.type === "transaction" ? directive.flag : "";
}

/** 候補が取引だけであることを前提に、支払先と摘要をつないだものを見出しにする。 */
function titleOf(directive: DirectiveJson): string {
  if (directive.type !== "transaction") return "";
  return [directive.payee, directive.narration]
    .filter((part) => part !== undefined && part !== "")
    .join(" ");
}
