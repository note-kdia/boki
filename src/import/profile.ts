import type { CsvEncoding } from "./csv";

/**
 * 明細 CSV の読み方 (プロファイル) と、相手科目を決めるルール。
 *
 * 台帳ディレクトリの `imports.json` に置く。台帳のテキストではないので仕訳には
 * 出ないが、git は台帳ディレクトリにあるものを全部追うので、clone した先にも
 * 付いてくる。列の割り当てのような構造を持つので、一行に一つの値を書く
 * `custom "boki-option"` ではなく JSON にする。
 *
 * 人が手で直せるファイルなので、読めない内容が混ざることがある。読めたものだけ
 * 使い、読めなかったものは `ignored` として返す (`boki.json` と同じ扱い)。
 */

/** 台帳ディレクトリに置くファイル名。 */
export const IMPORTS_FILE = "imports.json";

export type ImportSettings = {
  profiles: ImportProfile[];
  rules: ImportRule[];
};

/** 一つの CSV 形式。取り込むときに、既存のものを選ぶか新しく作る。 */
export type ImportProfile = {
  /** 人が付ける名前。選ぶときに出る。 */
  name: string;
  /**
   * この明細の口座。取り込み済みの判定もこの口座で見る。
   *
   * 列で口座が分かれる明細では、どの振り分けにも当たらなかった行の行き先。
   */
  account: string;
  /**
   * 一枚の明細が複数の口座を混ぜているときの、行ごとの行き先。
   *
   * 一つの決済手段で残高払いとカード払いが混ざる明細が実際にある (取引方法の列に
   * `PayPay残高` と `PayPayカード ゴールド VISA 3232` が並ぶ)。見るのは
   * `columns.account` の列だけで、上から最初に当たったものが勝つ。当たらなければ
   * `account`。
   *
   * 条件を組み合わせる形 (`ImportRule` の `when`) にはしない。列の値を見れば
   * 決まるもので、その列の値は投げ込んだ CSV から並べて見せられる。組み合わせが
   * 要ると分かったら、そのとき `when` の形に広げられる (いまの形はその部分集合)。
   */
  accounts: AccountMapping[];
  encoding: CsvEncoding;
  /** 欄の区切り。 */
  delimiter: string;
  /**
   * 見出しの前に読み飛ばす行数。明細の前に口座情報や請求額の合計が並ぶ CSV が
   * 実際にある。読み飛ばした次の行が見出しで、そのまた次から明細。
   */
  skip: number;
  /**
   * 見出しの後、明細の前に読み飛ばす行数。見出しのすぐ下に名義だけの行を挟む
   * CSV が実際にある。
   */
  skipAfterHeader: number;
  columns: ImportColumns;
  /**
   * 日付の見本。この列に入っている値をそのまま一つ書く (`2026/07/16`、
   * `20240901`、`2026/09/05 09:34:58`)。並びと区切りをここから読む。
   * 見本で書くのは `commodity_format` と同じ手口。
   */
  dateSample: string;
  /** 小数点。 */
  decimal: string;
  /** 桁区切り。区切らない明細では空。 */
  thousands: string;
  /** 空欄の代わりに置かれる文字列 (`-` を使う明細がある)。無ければ空。 */
  empty: string;
  /** 通貨。列があればそちらが勝つ。 */
  currency: string;
  /** 書き込み先。空なら `default_file`、それも無ければ入口ファイル。 */
  file: string;
};

/**
 * 口座を決める列の値と、その行き先。
 *
 * 当たりは部分一致。カード番号や `ゴールド` のように値の末尾が揺れるので、
 * 完全一致では当たらない (`PayPayカード ゴールド VISA 3232` と
 * `PayPayカード VISA 1111` を一つで拾いたい)。
 */
export type AccountMapping = {
  /** この文字列を含む行。 */
  value: string;
  account: string;
};

/** 列の割り当て。番号は 0 始まり。 */
export type ImportColumns = {
  date: number;
  amount: AmountColumns;
  /**
   * 摘要にする列。二つ以上あれば空白で繋ぐ (銀行の明細は詳細が二列に割れる)。
   */
  description: number[];
  payee?: number;
  currency?: number;
  /** その時点の残高。`balance` を書く材料になる。 */
  balance?: number;
  /** 口座を決める列 (取引方法・決済手段)。値ごとの行き先は `accounts`。 */
  account?: number;
};

/**
 * 金額の列。口座から見た符号に畳んでから使う (出ていくものが負)。
 *
 * 四つに分かれるのは、実際の明細がそう分かれているため。銀行は入金と出金の
 * 二列、カードは利用額の一列だけで符号を持たない。
 */
export type AmountColumns =
  /** 符号のついた一列。 */
  | { kind: "signed"; column: number }
  /** 出ていくものだけの一列 (カードの利用額)。 */
  | { kind: "outflow"; column: number }
  /** 入ってくるものだけの一列。 */
  | { kind: "inflow"; column: number }
  /** 入金と出金の二列。 */
  | { kind: "pair"; inflow: number; outflow: number };

/**
 * 相手科目などを決めるルール。
 *
 * 条件はすべて満たしたときに当たり (AND)、上から見て最初に当たったものが勝つ。
 * hledger は全部当てて後勝ちだが、画面で並べ替えられるなら先勝ちのほうが
 * 説明しやすい。
 *
 * 最初に書くものではない。当たらなかった行は過去の台帳から引き、それでも
 * 決まらなければ人が選ぶ。選んだあとにここへ一件足せる。
 */
export type ImportRule = {
  when: RuleCondition[];
  then: RuleOutcome;
};

/**
 * 一つの条件。
 *
 * `column` は CSV の列を直に見る。取引の種別 (支払い・チャージ・ポイントの
 * 付与) が摘要とは別の列にある明細があるため。
 *
 * `amount` は口座から見た符号つきの額と比べる。一覧に出ている数をそのまま
 * 書けるようにするため (カードの利用なら負)。桁の書き方は問わない。
 *
 * `day` は月の何日から何日まで。給与や家賃のように、月内の決まった時期に来る
 * ものを言い当てるのに使う。
 */
export type RuleCondition =
  | { field: "description" | "payee"; how: RuleMatch; value: string }
  | { field: "column"; column: number; how: RuleMatch; value: string }
  | { field: "amount"; how: AmountMatch; value: string }
  | { field: "day"; from: number; to: number };

export type RuleMatch = "contains" | "equals" | "regex";

export type AmountMatch = "equals" | "at_least" | "at_most";

/**
 * 当たった行に書くもの。
 *
 * `payee` と `narration` は、書いてあればその文字列になる (空文字なら空)。
 * 欄そのものが無ければ CSV のまま。画面から作るルールはいつも書き出すので、
 * 画面で見たとおりに台帳へ入る。手で書くときだけ省ける。
 *
 * `account` の空文字は「決めない」。空にする意味が無く、決めないときは過去の
 * 台帳から引く道を残したいため。
 */
export type RuleOutcome = {
  /** 相手科目。 */
  account?: string;
  payee?: string;
  narration?: string;
  tags?: string[];
};

export const DEFAULT_PROFILE: Omit<ImportProfile, "name" | "account" | "columns" | "dateSample"> = {
  accounts: [],
  encoding: "utf-8",
  delimiter: ",",
  skip: 0,
  skipAfterHeader: 0,
  decimal: ".",
  thousands: ",",
  empty: "",
  currency: "",
  file: "",
};

export const EMPTY_SETTINGS: ImportSettings = { profiles: [], rules: [] };

/** 読めなかったもの。何番目の何を捨てたかだけを返し、文言は画面側で訳す。 */
export type IgnoredEntry = {
  kind: "profile" | "rule";
  /** ファイルの中で何番目か (0 始まり)。 */
  index: number;
};

export type ImportSettingsRead = {
  settings: ImportSettings;
  ignored: IgnoredEntry[];
};

/**
 * `imports.json` を読む。
 *
 * ファイルが無いことは普通の状態 (まだ一度も取り込んでいない)。壊れていても
 * 投げず、読めたものだけを返す。
 */
export function parseImportSettings(text: string | undefined): ImportSettingsRead {
  if (text === undefined || text.trim() === "") {
    return { settings: EMPTY_SETTINGS, ignored: [] };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { settings: EMPTY_SETTINGS, ignored: [] };
  }
  if (!isRecord(parsed)) return { settings: EMPTY_SETTINGS, ignored: [] };

  const ignored: IgnoredEntry[] = [];
  const profiles = asArray(parsed.profiles).flatMap((entry, index) => {
    const profile = readProfile(entry);
    if (profile === undefined) ignored.push({ kind: "profile", index });
    return profile ?? [];
  });
  const rules = asArray(parsed.rules).flatMap((entry, index) => {
    const rule = readRule(entry);
    if (rule === undefined) ignored.push({ kind: "rule", index });
    return rule ?? [];
  });

  return { settings: { profiles, rules }, ignored };
}

/** `imports.json` に書くテキスト。人が読める形で置く。 */
export function formatImportSettings(settings: ImportSettings): string {
  return `${JSON.stringify(settings, null, 2)}\n`;
}

function readProfile(value: unknown): ImportProfile | undefined {
  if (!isRecord(value)) return undefined;

  const name = asString(value.name);
  const account = asString(value.account);
  const dateSample = asString(value.dateSample);
  const columns = readColumns(value.columns);
  const accounts = readAccountMappings(value.accounts);
  // 名前と口座と日付が無いプロファイルでは、一行も読めない
  if (name === undefined || account === undefined) return undefined;
  if (dateSample === undefined || columns === undefined) return undefined;
  // 振り分けが読めないと、その行が既定の口座に黙って落ちる。行き先の違う取引が
  // 台帳に入るほうが、プロファイルが一つ出てこないより困る
  if (accounts === undefined) return undefined;

  return {
    ...DEFAULT_PROFILE,
    name,
    account,
    dateSample,
    columns,
    accounts,
    encoding: value.encoding === "shift_jis" ? "shift_jis" : "utf-8",
    delimiter: asString(value.delimiter) ?? DEFAULT_PROFILE.delimiter,
    skip: asIndex(value.skip) ?? DEFAULT_PROFILE.skip,
    skipAfterHeader: asIndex(value.skipAfterHeader) ?? DEFAULT_PROFILE.skipAfterHeader,
    decimal: asString(value.decimal) ?? DEFAULT_PROFILE.decimal,
    thousands: asString(value.thousands) ?? DEFAULT_PROFILE.thousands,
    empty: asString(value.empty) ?? DEFAULT_PROFILE.empty,
    currency: asString(value.currency) ?? DEFAULT_PROFILE.currency,
    file: asString(value.file) ?? DEFAULT_PROFILE.file,
  };
}

/** 一つでも読めなければ `undefined`。欄そのものが無いのは「振り分けなし」。 */
function readAccountMappings(value: unknown): AccountMapping[] | undefined {
  const mappings = asArray(value).map((entry) => {
    if (!isRecord(entry)) return undefined;
    const text = asString(entry.value);
    const account = asString(entry.account);
    // 空の値はどの行にも当たる (`includes("")`)。打ち間違いとして受けない
    if (text === undefined || text === "" || account === undefined || account === "") {
      return undefined;
    }
    return { value: text, account };
  });
  return mappings.some((mapping) => mapping === undefined)
    ? undefined
    : mappings.filter((mapping) => mapping !== undefined);
}

function readColumns(value: unknown): ImportColumns | undefined {
  if (!isRecord(value)) return undefined;

  const date = asIndex(value.date);
  const amount = readAmountColumns(value.amount);
  if (date === undefined || amount === undefined) return undefined;

  return {
    date,
    amount,
    description: asArray(value.description).flatMap((column) => asIndex(column) ?? []),
    payee: asIndex(value.payee),
    currency: asIndex(value.currency),
    balance: asIndex(value.balance),
    account: asIndex(value.account),
  };
}

function readAmountColumns(value: unknown): AmountColumns | undefined {
  if (!isRecord(value)) return undefined;

  if (value.kind === "pair") {
    const inflow = asIndex(value.inflow);
    const outflow = asIndex(value.outflow);
    return inflow === undefined || outflow === undefined
      ? undefined
      : { kind: "pair", inflow, outflow };
  }
  if (value.kind === "signed" || value.kind === "outflow" || value.kind === "inflow") {
    const column = asIndex(value.column);
    return column === undefined ? undefined : { kind: value.kind, column };
  }
  return undefined;
}

function readRule(value: unknown): ImportRule | undefined {
  if (!isRecord(value)) return undefined;

  const conditions = asArray(value.when).map(readCondition);
  const outcome = readOutcome(value.then);
  // 条件の一つでも読めなければ、そのルールは捨てる。残りの条件だけで当てると
  // 書いた人の意図より広く当たってしまう
  if (conditions.length === 0 || conditions.some((c) => c === undefined)) return undefined;
  if (outcome === undefined) return undefined;

  return { when: conditions.filter((c) => c !== undefined), then: outcome };
}

function readCondition(value: unknown): RuleCondition | undefined {
  if (!isRecord(value)) return undefined;

  if (value.field === "day") {
    const from = asDay(value.from);
    const to = asDay(value.to);
    return from === undefined || to === undefined ? undefined : { field: "day", from, to };
  }

  const text = asString(value.value);
  if (text === undefined) return undefined;

  if (value.field === "amount") {
    const how: AmountMatch =
      value.how === "at_least" || value.how === "at_most" ? value.how : "equals";
    return { field: "amount", how, value: text };
  }

  const how: RuleMatch =
    value.how === "equals" || value.how === "regex" ? value.how : "contains";

  if (value.field === "column") {
    const column = asIndex(value.column);
    return column === undefined ? undefined : { field: "column", column, how, value: text };
  }
  if (value.field === "description" || value.field === "payee") {
    return { field: value.field, how, value: text };
  }
  return undefined;
}

function readOutcome(value: unknown): RuleOutcome | undefined {
  if (!isRecord(value)) return undefined;

  const tags = asArray(value.tags).flatMap((tag) => asString(tag) ?? []);
  const outcome: RuleOutcome = {
    account: asString(value.account),
    payee: asString(value.payee),
    narration: asString(value.narration),
    tags: tags.length > 0 ? tags : undefined,
  };
  // 何も決めないルールは、当たっても何も起きない
  return Object.values(outcome).some((set) => set !== undefined) ? outcome : undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function asString(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

/** 月の日。1 から 31 の外は打ち間違いとして受けない。 */
function asDay(value: unknown): number | undefined {
  const day = asIndex(value);
  return day === undefined || day < 1 || day > 31 ? undefined : day;
}

/** 列の番号と読み飛ばす行数。負や小数は打ち間違いとして受けない。 */
function asIndex(value: unknown): number | undefined {
  return typeof value === "number" && Number.isInteger(value) && value >= 0
    ? value
    : undefined;
}
