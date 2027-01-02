import { useState } from "react";
import { useLocation, useNavigate, useSearchParams } from "react-router-dom";

import type { DirectiveJson } from "../ledger/rustledger";
import { useNarrowScreen } from "../ui/useNarrowScreen";
import type { BalanceDraft, TransactionDraft } from "./draft";
import { EntryForm } from "./EntryForm";
import { SimpleEntryForm, type SimpleStep } from "./SimpleEntryForm";
import type { SimpleState } from "./simpleDraft";

/**
 * 台帳に一件書き足す画面。
 *
 * 欄を並べるのは `EntryForm` (詳細) と `SimpleEntryForm` (簡易) の仕事で、この
 * 画面はどちらを出すかを決め、履歴から渡ってきたもの (仕訳帳からの複製、取り
 * 込み画面からの一行) をフォームに渡し、書けたあとの行き先を決めるだけにする。
 *
 * どちらで始めるかは URL が決める (`?form=simple` / `?form=full`)。指していない
 * ときだけ画面の広さで決め、柱が畳まれる狭さなら簡易から始める。簡易と詳細は、
 * 種別の右肩のリンクで行き来できる。
 *
 * 簡易の段 (金額 → 詳細) も URL に持ち (`?step=details`)、端末の戻る操作で一つ
 * 前の段に戻れるようにする。勘定科目の選択が別の段だったころの URL
 * (`?step=account`、`?step=funding`) は、その欄を選んだ詳細の段として開く。
 *
 * 打ちかけの値は URL に載せず、フォームが持つ。段を移っても同じ部品が出続ける。
 * 簡易から詳細へ移るときだけ、打ちかけの値を draft にしてこの画面が預かる。
 *
 * 渡ってくる記入 (明細が三つ、残高の宣言) が簡易では表せないので、
 * 複製や取り込みから来たときは、いつも詳細で開く。
 */

export function EntryFormPage() {
  const location = useLocation();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const narrow = useNarrowScreen();

  const fromImport = carriedDraft(location.state);
  const duplicate = duplicated(location.state);
  // 簡易から詳細へ移るときに持っていく、打ちかけの記入
  const [carried, setCarried] = useState<
    TransactionDraft | BalanceDraft | undefined
  >(undefined);
  // 詳細から簡易へ戻るときに持っていく、写した状態
  const [carriedSimple, setCarriedSimple] = useState<SimpleState | undefined>(
    undefined,
  );

  const chosen = params.get("form");
  const simple =
    chosen === "simple" ||
    (chosen !== "full" &&
      fromImport === undefined &&
      duplicate === undefined &&
      narrow);

  if (simple) {
    const drillPath = drillPathOf(params.get("in"));
    const pushedDepth = drillDepthOf(location.state);
    const keepState = (depth: number) => ({
      ...(typeof location.state === "object" && location.state !== null
        ? location.state
        : {}),
      drillDepth: depth,
    });

    return (
      <SimpleEntryForm
        initial={carriedSimple}
        step={stepOf(params.get("step"))}
        startAt={params.get("step") === "funding" ? "funding" : "account"}
        drillPath={drillPath}
        onStep={(step, { replace = false } = {}) => {
          const next = new URLSearchParams(params);
          // 金額の段は入口で、URL に段の印を付けない (`/new` がその段)
          if (step === "amount") {
            next.delete("step");
            next.delete("in");
          } else {
            next.set("step", step);
          }
          setParams(next, { replace });
        }}
        onDrillOpen={(account) => {
          const next = new URLSearchParams(params);
          next.set("in", account);
          // 下の階層へ進むたびに履歴に積み、端末の戻る操作で一つずつ戻れるようにする
          setParams(next, {
            replace: false,
            state: keepState(pushedDepth + 1),
          });
        }}
        onDrillBack={() => {
          if (pushedDepth > 0) {
            navigate(-1);
            return;
          }
          const next = new URLSearchParams(params);
          const parent = drillPath.at(-2);
          if (parent === undefined) next.delete("in");
          else next.set("in", parent);
          setParams(next, { replace: true, state: keepState(0) });
        }}
        onDrillReset={() => {
          if (pushedDepth > 0) {
            navigate(-pushedDepth);
            return;
          }
          if (!params.has("in")) return;
          const next = new URLSearchParams(params);
          next.delete("in");
          setParams(next, { replace: true, state: keepState(0) });
        }}
        onDetailed={(draft) => {
          setCarried(draft);
          // 履歴は置き換える
          setParams({ form: "full" }, { replace: true });
        }}
        onSaved={(saved) => {
          // 簡易入力は保存したら仕訳帳へ移り、取り消しに使う保存結果を渡す
          navigate("/journal", { state: { saved }, replace: true });
        }}
        /*
         * 段を移るたびに履歴が積もるので、記入をやめたら一つ戻る
         * (`navigate(-1)`) のではなく仕訳帳へ移る。
         */
        onClose={() => navigate("/journal")}
      />
    );
  }

  return (
    <EntryForm
      seed={{
        duplicate,
        // 簡易から戻ってきた分が新しい。取り込みの一行はその元になっている
        draft: carried ?? fromImport,
        typed: carried !== undefined,
        file: carriedFile(location.state),
      }}
      onSimple={(state) => {
        setCarriedSimple(state);
        setParams({ form: "simple" }, { replace: true });
      }}
      onSaved={(saved) => {
        // 取り込みから来た一件は、保存したら取り込み画面へ戻る。取り消しに使う
        // 保存結果 (`saved`) も渡す
        if (fromImport === undefined) return;
        navigate("/import", { state: { saved } });
      }}
    />
  );
}

/** URL が指している段。知らない値なら入口 (金額の段) から始める。 */
function stepOf(written: string | null): SimpleStep {
  switch (written) {
    case "details":
    case "account":
    case "funding":
      return "details";
    default:
      return "amount";
  }
}

/**
 * URL の `in` から、根の直下から開いている科目までの経路を復元する。
 *
 * `Expenses:Food:Grocery` なら `["Expenses:Food", "Expenses:Food:Grocery"]`。
 */
function drillPathOf(written: string | null): string[] {
  if (written === null || written === "") return [];
  const segments = written.split(":");
  const path: string[] = [];
  for (let i = 2; i <= segments.length; i += 1) {
    path.push(segments.slice(0, i).join(":"));
  }
  return path;
}

/** 現在の階層を開くまでに履歴へ積んだ段数。戻る操作で履歴が戻ると自動で減る。 */
function drillDepthOf(state: unknown): number {
  if (typeof state !== "object" || state === null) return 0;
  const depth = (state as { drillDepth?: unknown }).drillDepth;
  return typeof depth === "number" && Number.isInteger(depth) && depth > 0
    ? depth
    : 0;
}

/**
 * 取り込み画面から渡ってきた、明細一行分の記入。
 *
 * 渡すのはこちらの画面同士だが、履歴に残る値 (リロードでも戻ってくる) である
 * ので、形を確かめてから使う。中身の正しさは `validateDraft` が確かめる。
 */
function carriedDraft(state: unknown): TransactionDraft | BalanceDraft | undefined {
  if (typeof state !== "object" || state === null) return undefined;
  const carried = (state as { draft?: unknown }).draft;
  if (typeof carried !== "object" || carried === null) return undefined;
  const { type, date, postings, account } = carried as {
    type?: unknown;
    date?: unknown;
    postings?: unknown;
    account?: unknown;
  };
  if (typeof date !== "string") return undefined;
  if (type === "transaction" && Array.isArray(postings)) {
    return carried as TransactionDraft;
  }
  if (type === "balance" && typeof account === "string") {
    return carried as BalanceDraft;
  }
  return undefined;
}

/** 取り込み画面が決めた書き込み先 (プロファイルの `file`)。 */
function carriedFile(state: unknown): string | undefined {
  if (typeof state !== "object" || state === null) return undefined;
  const file = (state as { file?: unknown }).file;
  return typeof file === "string" && file !== "" ? file : undefined;
}

/**
 * 仕訳帳の窓から渡ってきた、複製したい directive。
 *
 * 渡すのはこちらの画面同士だが、履歴に残る値 (リロードでも戻ってくる) である
 * ので、形を確かめてから使う。
 */
function duplicated(state: unknown): DirectiveJson | undefined {
  if (typeof state !== "object" || state === null) return undefined;
  const carried = (state as { duplicate?: unknown }).duplicate;
  if (typeof carried !== "object" || carried === null) return undefined;
  const { type, date } = carried as { type?: unknown; date?: unknown };
  if (typeof type !== "string" || typeof date !== "string") return undefined;
  return carried as DirectiveJson;
}
