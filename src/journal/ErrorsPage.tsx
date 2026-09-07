import { useMemo } from "react";

import { findDuplicates, type DuplicateCandidate } from "../ledger/duplicates";
import { isForecast } from "../ledger/forecast";
import { useLedger } from "../ledger/ledgerContext";
import type { BeancountError, DirectiveJson } from "../ledger/rustledger";
import type { Messages } from "../ui/messages";
import { useMessages } from "../ui/useMessages";

/**
 * 台帳の誤り一覧。
 *
 * パースエラーも検証エラーも、編集中には当たり前に起きる。直す場所が分かる
 * ように、ファイルと行、直し方の助言をそのまま出す。
 *
 * 同じ記入を二度書いた候補も、直す場所が要るという点では同じなのでここに出す。
 * ただし台帳の誤りではない (同じ日に同じ額を二度買うことはある) ので、誤りとは
 * 別の節に、消すかどうかは人が決めるものとして並べる。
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
 * 台帳を丸ごと見るが、突き合わせるのは日付の窓に入るものだけなので、開くたびに
 * 数え直しても軽い。手で押すボタンは置かない。
 *
 * 片方が見込み (`#`) の組は別の節にする。二度書いたのではなく、見込みが実績に
 * なったということで、人がすることも違う (消すのは見込みの側と決まっている)。
 */
function Duplicates({
  directives,
  m,
}: {
  directives: readonly DirectiveJson[];
  m: Messages;
}) {
  const candidates = useMemo(() => findDuplicates(directives), [directives]);
  const happened = candidates.filter(involvesForecast);
  const written = candidates.filter((candidate) => !involvesForecast(candidate));

  return (
    <>
      {written.length > 0 && (
        <DuplicateList
          title={m.errors.duplicates}
          hint={m.errors.duplicatesHint}
          candidates={written}
        />
      )}
      {happened.length > 0 && (
        <DuplicateList
          title={m.errors.forecastDuplicates}
          hint={m.errors.forecastDuplicatesHint}
          candidates={happened}
        />
      )}
    </>
  );
}

/** 見込みが片方にある組か。 */
function involvesForecast(candidate: DuplicateCandidate): boolean {
  return isForecast(candidate.earlier) || isForecast(candidate.entry);
}

function DuplicateList({
  title,
  hint,
  candidates,
}: {
  title: string;
  hint: string;
  candidates: readonly DuplicateCandidate[];
}) {
  return (
    <section className="duplicates">
      <h2>{title}</h2>
      <p className="hint">{hint}</p>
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

/** 候補の一件。何を書いたものかと、台帳のどこに書いてあるか。 */
function Written({ directive }: { directive: DirectiveJson }) {
  return (
    <p className="message">
      {directive.date} {titleOf(directive)}
      {directive.location && (
        <span className="where">
          {`${directive.location.file}:${directive.location.line}`}
        </span>
      )}
    </p>
  );
}

/** 候補は取引だけなので、支払先と摘要をつないだものを見出しにする。 */
function titleOf(directive: DirectiveJson): string {
  if (directive.type !== "transaction") return "";
  return [directive.payee, directive.narration]
    .filter((part) => part !== undefined && part !== "")
    .join(" ");
}
