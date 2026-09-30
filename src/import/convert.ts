import Decimal from "decimal.js";

import { isRealDate, type BalanceDraft, type TransactionDraft } from "../entry/draft";
import type { DirectiveJson } from "../ledger/rustledger";
import { matchRows, indexLedger, type ImportKey } from "./matches";
import type {
  ImportProfile,
  ImportRule,
  RuleCondition,
  RuleMatch,
} from "./profile";

/**
 * 明細の表を、台帳に書く形 (`TransactionDraft`) に直す。
 *
 * 出口を記入フォームと同じ型にしてあるのが肝で、書き足す道はここから先すべて
 * 手で打ったときと同じ (`validateDraft` → `formatEntry` → `insertEntry` →
 * `addEntry`)。取り込み専用の保存の道は作らない。
 *
 * 金額はその行が動かす口座から見た符号に畳む (出ていくものが負)。台帳には、
 * その口座の増減として書く。口座は行ごとに決まる (一枚の明細が残高払いとカード
 * 払いを混ぜることがある。`accountOf`)。明細から確定しているのはそこだけで、
 * 相手科目の側は一つとはかぎらない (一度の買い物を費用の科目に割る、立て替えを
 * 分ける)。
 * 額を持たない相手科目の posting を一つ添え、帳尻は台帳に任せる。人は科目を
 * 選び、要れば posting を足して割る。
 *
 * 相手科目は ルール → 過去の台帳の同じ支払先 → 空欄 の順に決める。空欄のまま
 * 画面に出し、人がフォームで選ぶ。
 */

export type ImportOptions = {
  profile: ImportProfile;
  rules: readonly ImportRule[];
  /** 台帳の directive。取り込み済みの判定と、過去の科目を引くのに使う。 */
  directives: readonly DirectiveJson[];
  /**
   * 取り込んだ取引に付けるタグ。非 ASCII のタグはパースエラー (P0012) になるので、
   * 受け取る前に確かめておく (`import_tag` を読むところの仕事)。
   */
  tag: string;
};

/** 明細の一行。台帳に書けない行も、理由を添えて返す (黙って落とさない)。 */
export type ImportedRow = {
  /** CSV の何行目か (1 始まり)。人に場所を指すためのもの。 */
  line: number;
  /** 生のセル。画面の一覧はこれも見せる。 */
  cells: string[];
  /** 取り込み済みの判定に使う鍵。日付か額を読めなければ無い。 */
  key?: ImportKey;
  /** 台帳に書く形。日付か額を読めなければ無い。 */
  draft?: TransactionDraft;
  /** 読めなかったところ。文言は画面側で訳す。 */
  problem?: RowProblem;
  /**
   * 台帳にある、同じ日・同じ額でこの口座を動かした取引。無ければ重なっていない。
   *
   * 見込み (`#`) とも重なる。見込みが実績になったということなので、そちらは
   * 記入したうえで見込みを片付ける (`plans/forecast.md`)。実績と見込みの
   * どちらと重なったかは、`flag` を見て呼ぶ側が決める。
   */
  match?: DirectiveJson;
  /**
   * その日の残高の宣言。残高の列があり、かつその日の最後の行のときだけ付く。
   *
   * beancount の `balance` はその日の始まりで突き合わせるので、日付は明細の
   * 翌日にする。明細の残高はその日が終わったところの額なので、そのまま同じ
   * 日付で書くと、その日の取引の分だけ食い違う。
   */
  balance?: BalanceDraft;
};

export type RowProblem = "date" | "amount";

/**
 * 表を明細の行に直す。
 *
 * 読み飛ばした次の行が見出しで、見出しの後の行をさらに読み飛ばした次からが
 * 明細。見出しと列数の違う行は落とす。明細の前後に、合計や口座情報のような別の形の行が混ざるため。
 */
export function convertRows(
  table: readonly string[][],
  options: ImportOptions,
): ImportedRow[] {
  const { profile, directives } = options;
  const header = table[profile.skip];
  if (header === undefined) return [];

  const layout = readDateLayout(profile.dateSample);
  const start = profile.skip + 1 + profile.skipAfterHeader;
  const rows = table
    .slice(start)
    .map((cells, index) => ({ cells, line: start + 1 + index }))
    .filter(({ cells }) => cells.length === header.length)
    .map(({ cells, line }) => convertRow(cells, line, layout, options));

  const matches = matchRows(
    rows.map((row) => row.key),
    // 明細に出てきた口座だけを集める。鍵に口座が入っているので混ざらない
    indexLedger(directives, rows.flatMap((row) => row.key?.account ?? [])),
  );
  const closing = closingRows(rows, profile);
  return rows.map((row, index) => ({
    ...row,
    match: matches[index],
    balance: closing.get(index),
  }));
}

/**
 * 残高を書ける行と、その宣言。
 *
 * 一日に何行もあるとき、その日の残高になっているのは最後の一行だけ。どれが
 * 最後かは明細の並び方で決まるので、日付が下るほど新しいのか古いのかを、
 * 最初と最後の行から見る。並び方は明細に一つなので、口座ごとには見ない。
 *
 * 残高は口座ごとの額なので、最後の一行も口座ごとに採る。
 *
 * 額はそのまま使う。口座から見た残高が書いてある前提で、符号を勝手に返さない
 * (負債の明細が残高を正で書くことはあるが、どちらの向きかは明細ごとに違う)。
 */
function closingRows(
  rows: readonly ImportedRow[],
  profile: ImportProfile,
): Map<number, BalanceDraft> {
  const column = profile.columns.balance;
  if (column === undefined) return new Map();

  const dated = rows.filter((row) => row.key !== undefined);
  const first = dated[0]?.key?.date;
  const last = dated[dated.length - 1]?.key?.date;
  const descending = first !== undefined && last !== undefined && first > last;

  const closing = new Map<string, number>();
  rows.forEach((row, index) => {
    if (row.key === undefined) return;
    const day = `${row.key.account}\t${row.key.date}`;
    // 下るほど古い明細では、その日の最初の行がその日の終わりの残高
    if (descending && closing.has(day)) return;
    closing.set(day, index);
  });

  const drafts = new Map<number, BalanceDraft>();
  for (const index of closing.values()) {
    const row = rows[index];
    const amount = readNumber(cellOf(row.cells, column, profile), profile);
    if (amount === undefined || row.key === undefined) continue;
    drafts.set(index, {
      type: "balance",
      date: nextDay(row.key.date),
      account: row.key.account,
      amount: amount.toString(),
      currency: row.key.currency,
    });
  }
  return drafts;
}

/** 翌日。`balance` はその日の始まりで突き合わせるので、一日ずらす。 */
function nextDay(date: string): string {
  const at = new Date(`${date}T00:00:00Z`);
  at.setUTCDate(at.getUTCDate() + 1);
  return at.toISOString().slice(0, 10);
}

function convertRow(
  cells: string[],
  line: number,
  layout: DateLayout | undefined,
  { profile, rules, directives, tag }: ImportOptions,
): ImportedRow {
  const date = layout && readDate(cells[profile.columns.date] ?? "", layout);
  if (date === undefined) return { line, cells, problem: "date" };

  const number = readAmount(cells, profile);
  if (number === undefined) return { line, cells, problem: "amount" };

  const currency = cellOf(cells, profile.columns.currency, profile) ?? profile.currency;
  const description = profile.columns.description
    .map((column) => cellOf(cells, column, profile) ?? "")
    .filter((text) => text !== "")
    .join(" ");
  const payee = cellOf(cells, profile.columns.payee, profile) ?? "";

  const account = accountOf(cells, profile);
  const outcome = matchRule(rules, {
    cells,
    description,
    payee,
    date,
    number,
    profile,
  });
  const narration = outcome?.narration ?? description;
  const withPayee = outcome?.payee ?? payee;
  const counter =
    outcome?.account ??
    pastAccount(directives, account, withPayee === "" ? narration : withPayee) ??
    "";

  return {
    line,
    cells,
    key: { account, date, number, currency },
    draft: {
      type: "transaction",
      date,
      flag: "*",
      payee: withPayee,
      narration,
      tags: [tag, ...(outcome?.tags ?? [])].filter(unique),
      links: [],
      // 確定している口座の増減を先に書き、相手科目は額を持たせずに添える
      postings: [
        { account, amount: number, currency },
        { account: counter, amount: "", currency: "" },
      ],
    },
  };
}

/** 日付の見本から読んだ、日付の並び。 */
export type DateLayout =
  /** 区切りの無い八桁 (`20240901`)。 */
  | { kind: "compact" }
  /** 年・月・日がこの順に並ぶ (`2026/07/16`、`2026/09/05 09:34:58`)。 */
  | { kind: "parts" };

/**
 * 見本から日付の並びを読む。
 *
 * 年が先に来る形だけを受ける。日本の銀行・カードの明細はすべてこの形で、
 * 年が後ろに来る形 (`07/16/2026` と `16/07/2026`) は見本一つでは月と日を
 * 決められない。受けたくなったら、見本ではなく並びを持たせる。
 */
export function readDateLayout(sample: string): DateLayout | undefined {
  const runs = digitRuns(sample);
  if (runs.length === 1 && runs[0].length === 8) return { kind: "compact" };
  if (runs.length >= 3 && runs[0].length === 4) return { kind: "parts" };
  return undefined;
}

/** 一つのセルから `YYYY-MM-DD` を読む。実在しない日付は読めなかったことにする。 */
export function readDate(cell: string, layout: DateLayout): string | undefined {
  const runs = digitRuns(normalize(cell));
  const parts =
    layout.kind === "compact"
      ? runs.find((run) => run.length === 8)?.match(/^(\d{4})(\d{2})(\d{2})$/)?.slice(1)
      : // 時刻が続く明細がある (`2026/09/05 09:34:58`)。頭の三つだけを見る
        runs.length >= 3 && runs[0].length === 4
        ? runs.slice(0, 3)
        : undefined;
  if (parts === undefined) return undefined;

  const [year, month, day] = parts;
  const date = `${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`;
  return isRealDate(date) ? date : undefined;
}

/**
 * その行が動かす口座。
 *
 * 決める材料は `columns.account` の列の値だけで、上から最初に当たった振り分けが
 * 勝つ (当たりは部分一致。カード番号のように値の末尾が揺れる)。列が無い明細と、
 * どれにも当たらなかった行は、プロファイルの口座になる。
 */
export function accountOf(cells: readonly string[], profile: ImportProfile): string {
  const cell = cellOf(cells, profile.columns.account, profile);
  if (cell === undefined) return profile.account;

  const found = profile.accounts.find(({ value }) => cell.includes(normalize(value)));
  return found?.account ?? profile.account;
}

/**
 * その口座から見た符号つきの額。
 *
 * 入金と出金が別の列に分かれている明細では、値の入っているほうを採る。両方に
 * 値があれば 0 でないほうを採る (片方を 0 で埋める明細があるため)。
 */
export function readAmount(
  cells: readonly string[],
  profile: ImportProfile,
): string | undefined {
  const { amount } = profile.columns;

  if (amount.kind === "pair") {
    const inflow = readNumber(cellOf(cells, amount.inflow, profile), profile);
    const outflow = readNumber(cellOf(cells, amount.outflow, profile), profile);
    const inward = inflow !== undefined && !inflow.isZero();
    const outward = outflow !== undefined && !outflow.isZero();
    if (inward) return inflow.toString();
    if (outward) return outflow.negated().toString();
    return (inflow ?? outflow)?.toString();
  }

  const number = readNumber(cellOf(cells, amount.column, profile), profile);
  if (number === undefined) return undefined;
  return amount.kind === "outflow" ? number.negated().toString() : number.toString();
}

/**
 * 一つのセルを数として読む。
 *
 * 桁区切りと通貨の印を落とす。負の印は `-` のほかに `▲` と `△` を受ける
 * (日本の明細でよく使われる)。
 */
function readNumber(cell: string | undefined, profile: ImportProfile): Decimal | undefined {
  if (cell === undefined) return undefined;

  let text = normalize(cell).replace(/[\s￥¥円$,]/g, "");
  if (profile.thousands !== "") text = text.split(profile.thousands).join("");
  if (profile.decimal !== ".") text = text.split(profile.decimal).join(".");
  const negative = /^[▲△-]/.test(text);
  text = text.replace(/^[▲△+-]/, "");
  if (text === "" || !/^\d+(\.\d+)?$/.test(text)) return undefined;

  const number = new Decimal(text);
  return negative ? number.negated() : number;
}

/**
 * 明細の文字列を、台帳に書ける形に整える。
 *
 * 全角の英数と半角のカナがそのまま出てくるので、NFKC で揃える。整えずに書くと
 * 同じ店が二通りの綴りになり、ルールにも過去の摘要にも当たらなくなる。
 */
export function normalize(text: string): string {
  return text.normalize("NFKC").replace(/\s+/g, " ").trim();
}

/** 空を表す文字列 (`-` など) は、空欄として扱う。 */
function cellOf(
  cells: readonly string[],
  column: number | undefined,
  profile: ImportProfile,
): string | undefined {
  if (column === undefined) return undefined;
  const cell = cells[column];
  if (cell === undefined) return undefined;
  const text = normalize(cell);
  if (text === "") return undefined;
  return profile.empty !== "" && text === profile.empty ? undefined : text;
}

/** 条件を当てるのに要るもの。行から作る。 */
type RuleSubject = {
  cells: readonly string[];
  /** 変換したあとの摘要と支払先。条件もこちらを見る (台帳に入るものと同じ)。 */
  description: string;
  payee: string;
  /** `YYYY-MM-DD`。 */
  date: string;
  /** 口座から見た符号つきの額。 */
  number: string;
  profile: ImportProfile;
};

/** 上から見て最初に当たったものが勝つ。条件はすべて満たしたときに当たる。 */
function matchRule(
  rules: readonly ImportRule[],
  subject: RuleSubject,
): ImportRule["then"] | undefined {
  return rules.find((rule) => applies(rule, subject))?.then;
}

function applies(rule: ImportRule, subject: RuleSubject): boolean {
  return rule.when.every((condition) => matches(condition, subject));
}

/**
 * その行がこのルールの条件に当たるか。
 *
 * 画面が「いま何行に当たるか」を数えるのに使う。条件の見方を画面に写すと必ず
 * ずれるので、当てるところはここに一つだけ置く。
 */
export function ruleApplies(
  rule: ImportRule,
  row: ImportedRow,
  profile: ImportProfile,
): boolean {
  if (row.key === undefined || row.draft === undefined) return false;
  return applies(rule, {
    cells: row.cells,
    // 既に当たったルールで書き換わっている場合もあるが、条件が見るのは
    // 台帳に入るもの (画面に出ているもの) と同じでよい
    description: row.draft.narration,
    payee: row.draft.payee,
    date: row.key.date,
    number: row.key.number,
    profile,
  });
}

function matches(condition: RuleCondition, subject: RuleSubject): boolean {
  if (condition.field === "day") {
    const day = Number(subject.date.slice(8, 10));
    return day >= condition.from && day <= condition.to;
  }

  if (condition.field === "amount") {
    const written = readNumber(condition.value, subject.profile);
    if (written === undefined) return false;
    const number = new Decimal(subject.number);
    switch (condition.how) {
      case "equals":
        return number.equals(written);
      case "at_least":
        return number.greaterThanOrEqualTo(written);
      case "at_most":
        return number.lessThanOrEqualTo(written);
    }
  }

  const target = targetOf(condition, subject);
  const value = normalize(condition.value);

  switch (condition.how) {
    case "equals":
      return target === value;
    case "contains":
      return target.includes(value);
    case "regex":
      try {
        return new RegExp(condition.value).test(target);
      } catch {
        // 綴りの壊れた正規表現では当てない。取り込みを止めるほどのことではない
        return false;
      }
  }
}

function targetOf(
  condition: Extract<RuleCondition, { how: RuleMatch }>,
  { cells, description, payee, profile }: RuleSubject,
): string {
  if (condition.field === "column") return cellOf(cells, condition.column, profile) ?? "";
  return condition.field === "description" ? description : payee;
}

/** 続いた数字のまとまり。日付を、区切りに依らずに読むため。 */
function digitRuns(text: string): string[] {
  return text.match(/\d+/g) ?? [];
}

/**
 * 過去に同じ支払先へ書いた相手科目。
 *
 * 一件目は人が選び、二件目からはここが埋める。いちばん新しいものを採る
 * (科目の付け替えがあれば、新しいほうが今の付け方)。
 */
export function pastAccount(
  directives: readonly DirectiveJson[],
  account: string,
  key: string,
): string | undefined {
  if (key === "") return undefined;

  let found: string | undefined;
  for (const directive of directives) {
    if (directive.type !== "transaction") continue;
    const label = normalize(directive.payee ?? directive.narration ?? "");
    if (label !== key) continue;
    if (!directive.postings.some((posting) => posting.account === account)) continue;

    const other = directive.postings.find((posting) => posting.account !== account);
    if (other !== undefined) found = other.account;
  }
  return found;
}

function unique<T>(value: T, index: number, values: T[]): boolean {
  return values.indexOf(value) === index;
}
