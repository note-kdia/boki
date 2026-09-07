import { DEFAULT_LOCALE, isLocale, type Locale } from "../ui/messages";
import {
  parseDateFormat,
  parseDateFormatWithoutYear,
  SAMPLE_DATE,
  type DateFormat,
  type DateFormats,
} from "./dateFormat";
import { isLabelName } from "./labels";
import type { DirectiveJson, TypedValueJson } from "./rustledger";

/**
 * boki 自身の設定。台帳のテキストに custom directive として書く。
 *
 *     2026-09-01 custom "boki-option" "commodity_format" "1,000"
 *
 * beancount の `option` は既知のキーしか受けないので、アプリ固有の設定は
 * custom に載せる (Fava の `fava-option` と同じ手口)。
 *
 * ここに書かれるのは人が手で書くテキストなので、知らないキーも壊れた値も
 * 台帳の誤りにはしない。読めたものだけ効かせ、残りは無視した記録として返す。
 * 同じキーが複数あれば後に書いたものが勝つ (directives は日付順で届く)。
 */

export const BOKI_OPTION_TYPE = "boki-option";

export type BokiOptions = {
  /** 桁区切りの見本。台帳に書かれた文字列そのもの。 */
  commodityFormat: string;
  /** 見本から取り出した桁区切り文字。区切らないときは空。 */
  thousandsSeparator: string;
  /** 画面の言語。 */
  language: Locale;
  /**
   * posting 行の通貨を始める桁 (1 始まり)。記入をテキストに直すときに、
   * 通貨がこの桁から始まるよう空白を置く。台帳のどこでも同じ桁なので、
   * 取引をまたいでも金額が縦に並ぶ。取り決めは Fava の currency-column と
   * 同じ (Fava の既定は 61 桁目)。
   */
  currencyColumn: number;
  /** 日付の見本。台帳に書かれた文字列そのもの。 */
  dateFormat: string;
  /** 今年の日付の見本。空なら、今年でも年を省かない。 */
  dateFormatThisYear: string;
  /** 見本から組み立てた日付の形。 */
  dates: DateFormats;
  /**
   * CSV から取り込んだ取引に付けるタグ (`#` は含まない)。
   *
   * これが付いていれば、仕訳帳で機械が書いたものだけを絞れる。重なりの判定には
   * 使わない (`src/import/matches.ts`)。
   */
  importTag: string;
  /**
   * 新しい記入の書き込み先。空なら入口ファイルに書く。ここに書かれた値が
   * 台帳のファイルを指しているかは、台帳のテキストを見ないと分からないので
   * 確かめない。指していなければ書き込み先を選ぶ側が入口に落とす。
   */
  defaultFile: string;
};

/**
 * 既定の日付は台帳のテキストと同じ ISO。見本 (`1987-06-24`) を読んだ結果と
 * 同じものを書き下してある (`dateFormat.test.ts` が一致を押さえている)。
 */
const ISO_DATE: DateFormat = {
  parts: [{ field: "year4" }, "-", { field: "month" }, "-", { field: "day" }],
  padded: true,
};

export const DEFAULT_BOKI_OPTIONS: BokiOptions = {
  commodityFormat: "1000",
  thousandsSeparator: "",
  language: DEFAULT_LOCALE,
  dateFormat: SAMPLE_DATE,
  dateFormatThisYear: "",
  dates: { full: ISO_DATE },
  defaultFile: "",
  currencyColumn: 38,
  importTag: "imported",
};

/** 桁として受ける範囲。これを超える値は打ち間違いとして無視する。 */
const CURRENCY_COLUMN_RANGE = { min: 1, max: 200 } as const;

/** 設定一覧に出す一行。どの値がどこから来たのかを見せるためのもの。 */
export type BokiOptionRow = {
  key: string;
  value: string;
  /** 台帳に書いてあった / 既定のまま / 書いてあったが無視した。 */
  status: "ledger" | "default" | "ignored";
  /** 無視した理由。文言は画面側で訳す。 */
  reason?: BokiOptionProblem;
};

/** 値を効かせられなかった理由。文言は画面側で訳す。 */
export type BokiOptionProblem =
  | "format_sample"
  | "date_sample"
  | "date_sample_with_year"
  | "unknown_language"
  | "not_a_column"
  /** タグとして書けない (非 ASCII は P0012 になる)。 */
  | "not_a_label"
  | "unknown_key";

export type BokiOptionsView = {
  options: BokiOptions;
  rows: BokiOptionRow[];
};

/** boki が解釈するキーと、その既定値の出どころ。 */
const KNOWN_KEYS = [
  "commodity_format",
  "date_format",
  "date_format_this_year",
  "language",
  "default_file",
  "currency_column",
  "import_tag",
] as const;

export function readBokiOptions(
  directives: readonly DirectiveJson[],
): BokiOptionsView {
  // 後に書いたものが勝つので、日付順にそのまま上書きしていく
  const written = new Map<string, string>();
  for (const directive of directives) {
    if (directive.type !== "custom") continue;
    if (directive.custom_type !== BOKI_OPTION_TYPE) continue;

    const [key, ...rest] = (directive.values ?? []).map(text);
    if (key === undefined) continue;
    written.set(key, rest.join(" "));
  }

  const options = { ...DEFAULT_BOKI_OPTIONS };
  const rows: BokiOptionRow[] = [];

  for (const key of KNOWN_KEYS) {
    const value = written.get(key);
    if (value === undefined) {
      rows.push({ key, value: shownValue(key, options), status: "default" });
      continue;
    }

    const problem = apply(options, key, value);
    if (problem !== undefined) {
      rows.push({ key, value, status: "ignored", reason: problem });
      continue;
    }
    rows.push({ key, value, status: "ledger" });
  }

  for (const [key, value] of written) {
    if (KNOWN_KEYS.some((known) => known === key)) continue;
    rows.push({ key, value, status: "ignored", reason: "unknown_key" });
  }

  return { options, rows };
}

/** 読めた値だけを効かせる。読めなければ理由を返し、既定のままにする。 */
function apply(
  options: BokiOptions,
  key: (typeof KNOWN_KEYS)[number],
  value: string,
): BokiOptionProblem | undefined {
  switch (key) {
    case "commodity_format": {
      const separator = thousandsSeparatorOf(value);
      if (separator === undefined) return "format_sample";
      options.commodityFormat = value;
      options.thousandsSeparator = separator;
      return undefined;
    }
    case "date_format": {
      const format = parseDateFormat(value);
      if (format === undefined) return "date_sample";
      options.dateFormat = value;
      options.dates = { ...options.dates, full: format };
      return undefined;
    }
    case "date_format_this_year": {
      const format = parseDateFormatWithoutYear(value);
      if (format === undefined) return "date_sample_with_year";
      options.dateFormatThisYear = value;
      options.dates = { ...options.dates, thisYear: format };
      return undefined;
    }
    case "language": {
      if (!isLocale(value)) return "unknown_language";
      options.language = value;
      return undefined;
    }
    case "default_file": {
      options.defaultFile = value;
      return undefined;
    }
    case "currency_column": {
      const column = columnOf(value);
      if (column === undefined) return "not_a_column";
      options.currencyColumn = column;
      return undefined;
    }
    case "import_tag": {
      // 台帳に書けないタグを既定に落とす。`#` を書き添えてあっても受ける
      const tag = value.replace(/^#/, "");
      if (!isLabelName(tag)) return "not_a_label";
      options.importTag = tag;
      return undefined;
    }
  }
}

/**
 * 桁として読める値だけを返す。桁は 1 始まりの整数で、範囲を外れた値
 * (`0`、`-3`、`6100000000`、`61px`) は読めなかったものとして扱う。
 */
function columnOf(value: string): number | undefined {
  if (!/^\d+$/.test(value)) return undefined;

  const column = Number(value);
  if (column < CURRENCY_COLUMN_RANGE.min) return undefined;
  if (column > CURRENCY_COLUMN_RANGE.max) return undefined;
  return column;
}

/** boki-option の行かどうか。仕訳帳から外すために使う。 */
export function isBokiOption(directive: DirectiveJson): boolean {
  return directive.type === "custom" && directive.custom_type === BOKI_OPTION_TYPE;
}

/**
 * 桁区切りの見本から区切り文字を取り出す。`1,000` なら `,`、`1000` なら空。
 * 見本として読めなければ undefined。
 *
 * 小数点は `.` 固定なので見本には含めない。台帳のテキストに無い区切りを
 * 表示のときに足すだけに留め、小数点まで変えて数字を食い違わせない。
 */
function thousandsSeparatorOf(sample: string): string | undefined {
  const match = /^1(\D?)000$/.exec(sample);
  return match ? match[1] : undefined;
}

function shownValue(key: (typeof KNOWN_KEYS)[number], options: BokiOptions) {
  switch (key) {
    case "commodity_format":
      return options.commodityFormat;
    case "date_format":
      return options.dateFormat;
    case "date_format_this_year":
      return options.dateFormatThisYear;
    case "language":
      return options.language;
    case "default_file":
      return options.defaultFile;
    case "currency_column":
      return String(options.currencyColumn);
    case "import_tag":
      return options.importTag;
  }
}

/** custom の値は型タグ付きで届く。表示にも比較にも文字列で足りる。 */
function text(value: TypedValueJson): string {
  if (value.type === "amount") {
    return `${value.value.number} ${value.value.currency}`;
  }
  return String(value.value);
}
