/**
 * 日付の書き方。台帳のテキストは常に `YYYY-MM-DD` で、ここで決めるのは
 * 画面に出すときの形だけ。
 *
 * 書き方は見本で決める (`commodity_format` と同じ手口)。基準日は
 * 1987-06-24 (水)。見本の中の `1987` / `87` / `06` / `6` / `24` を年・月・日
 * として拾い、残りの字はそのまま区切りとして使う。
 *
 *     1987-06-24   →  2026-01-05
 *     1987/6/24    →  2026/1/5
 *     87.06.24     →  26.01.05
 *     06/24/1987   →  01/05/2026
 *     1987年6月24日  →  2026年1月5日
 *
 * 基準日の日を 24 にしてあるのは、13 以上なら月と取り違えないため。年の下二桁
 * (87) も 31 を超えるので、2 桁年の見本でも日と取り違えない。そのかわり日は
 * 必ず二桁で、それ自体はゼロ詰めの有無を示せないので、日の詰め方は月に合わせる。
 */

export type DateField = "year4" | "year2" | "month" | "day" | "weekday";

/**
 * 曜日の綴り方。見本にどう書いたかで決まるので、画面の言語には引きずられない。
 */
export type WeekdayStyle =
  | "en-long"
  | "en-short"
  | "ja-long"
  | "ja-medium"
  | "ja-short";

/** 見本の中の一つの場。曜日だけは綴り方も持つ。 */
export type DatePart =
  | { field: "year4" | "year2" | "month" | "day" }
  | { field: "weekday"; style: WeekdayStyle };

/** 見本から組み立てた日付の形。字と場が、見本に出てきた順に並ぶ。 */
export type DateFormat = {
  parts: readonly (string | DatePart)[];
  /** 月と日をゼロで詰めるか。見本の月が二桁 (`06`) なら詰める。 */
  padded: boolean;
};

/** 日付の形の一揃い。 */
export type DateFormats = {
  /** いつでも使う形。 */
  full: DateFormat;
  /** 今年の日付にだけ使う形。年を省く見本が無ければ undefined。 */
  thisYear?: DateFormat;
};

/** 基準日。見本はこの日を書いたものとして読む。 */
export const SAMPLE_DATE = "1987-06-24";

/**
 * 基準日の見本に出てくる綴りと、それが表す場。頭から順に当てるので、綴りが
 * 前方一致するもの (`Wednesday` と `Wed`、`水曜日` と `水`) は長いほうを先に置く。
 *
 * 曜日として当てるのは水曜の綴りだけ。`1987年6月24日` の `日` (日曜の綴り) は
 * 区切りのまま読まれる。
 */
const TOKENS: readonly { text: string; part: DatePart }[] = [
  { text: "1987", part: { field: "year4" } },
  { text: "87", part: { field: "year2" } },
  { text: "06", part: { field: "month" } },
  { text: "6", part: { field: "month" } },
  { text: "24", part: { field: "day" } },
  { text: "Wednesday", part: { field: "weekday", style: "en-long" } },
  { text: "Wed", part: { field: "weekday", style: "en-short" } },
  { text: "水曜日", part: { field: "weekday", style: "ja-long" } },
  { text: "水曜", part: { field: "weekday", style: "ja-medium" } },
  { text: "水", part: { field: "weekday", style: "ja-short" } },
];

/** 曜日の綴り。日曜から土曜まで、`getUTCDay()` の順に並べる。 */
const WEEKDAYS: Record<WeekdayStyle, readonly string[]> = {
  "en-long": [
    "Sunday",
    "Monday",
    "Tuesday",
    "Wednesday",
    "Thursday",
    "Friday",
    "Saturday",
  ],
  "en-short": ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"],
  "ja-long": [
    "日曜日",
    "月曜日",
    "火曜日",
    "水曜日",
    "木曜日",
    "金曜日",
    "土曜日",
  ],
  "ja-medium": ["日曜", "月曜", "火曜", "水曜", "木曜", "金曜", "土曜"],
  "ja-short": ["日", "月", "火", "水", "木", "金", "土"],
};

/**
 * 年・月・日の揃った見本を読む。読めなければ undefined。
 */
export function parseDateFormat(sample: string): DateFormat | undefined {
  const read = readSample(sample);
  if (read === undefined) return undefined;
  return read.hasYear ? read.format : undefined;
}

/**
 * 年を省いた見本を読む。年が入っていたら、今年だけの形としては読めない。
 */
export function parseDateFormatWithoutYear(
  sample: string,
): DateFormat | undefined {
  const read = readSample(sample);
  if (read === undefined) return undefined;
  return read.hasYear ? undefined : read.format;
}

/**
 * 台帳の日付を、画面に出す形で書く。今年の日付で、年を省く形があればそちら。
 *
 * 今年かどうかは呼ぶ側から年を渡してもらう。描くたびに時計を見ずに済み、
 * 何年として描いたのかをテストからも決められる。
 */
export function showDate(
  date: string,
  formats: DateFormats,
  thisYear: number,
): string {
  const short = formats.thisYear;
  const format =
    short !== undefined && date.startsWith(`${thisYear}-`) ? short : formats.full;
  return formatDate(date, format);
}

/**
 * 日付の桁に要る幅。字の数で数え、全角の字は二つぶんとする。
 *
 * 数えるのは見本であって、並んでいる日付ではない。台帳の中身から決めると、
 * 絞り込みで並ぶ行が変わるたびに桁の幅が動いてしまう。月日が二桁になる日や、
 * いちばん長い曜日の綴りも含めて、その書き方でいちばん長くなる幅を返す。
 */
export function dateColumns(formats: DateFormats): number {
  const short = formats.thisYear;
  return Math.max(
    columnsOf(formats.full),
    short === undefined ? 0 : columnsOf(short),
  );
}

function columnsOf(format: DateFormat): number {
  return format.parts.reduce(
    (width, part) =>
      width + (typeof part === "string" ? textColumns(part) : fieldColumns(part)),
    0,
  );
}

function fieldColumns(part: DatePart): number {
  switch (part.field) {
    case "year4":
      return 4;
    case "year2":
      return 2;
    // 詰めない見本でも、10 月から 12 月と 10 日から 31 日は二桁になる
    case "month":
    case "day":
      return 2;
    case "weekday":
      return Math.max(...WEEKDAYS[part.style].map(textColumns));
  }
}

/** 全角の字は二つぶんとして数える。 */
function textColumns(text: string): number {
  return [...text].reduce((width, char) => width + (isWide(char) ? 2 : 1), 0);
}

const WIDE =
  /[\u1100-\u115F\u2E80-\uA4CF\uAC00-\uD7A3\uF900-\uFAFF\uFE30-\uFE6F\uFF00-\uFF60\uFFE0-\uFFE6]/;

function isWide(char: string): boolean {
  return WIDE.test(char);
}

/**
 * 一つの形で書く。台帳の日付として読めない字は、そのまま返す。表示のために
 * 書き換えてよい字ではないので、こちらの都合で形を当てはめない。
 */
export function formatDate(date: string, format: DateFormat): string {
  const parsed = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (parsed === null) return date;

  const [, year, month, day] = parsed;
  return format.parts
    .map((part) =>
      typeof part === "string"
        ? part
        : written(part, { year, month, day }, format.padded),
    )
    .join("");
}

function written(
  part: DatePart,
  date: { year: string; month: string; day: string },
  padded: boolean,
): string {
  switch (part.field) {
    case "year4":
      return date.year;
    case "year2":
      return date.year.slice(-2);
    case "month":
      return padded ? date.month : unpad(date.month);
    case "day":
      return padded ? date.day : unpad(date.day);
    case "weekday":
      return WEEKDAYS[part.style][weekdayOf(date)];
  }
}

/**
 * 曜日 (0 が日曜)。UTC で組み立てる。地方時で作ると、時差のある土地では
 * 日がずれて曜日も一日ずれる。
 */
function weekdayOf(date: {
  year: string;
  month: string;
  day: string;
}): number {
  const at = Date.UTC(Number(date.year), Number(date.month) - 1, Number(date.day));
  return new Date(at).getUTCDay();
}

/** `01` を `1` にする。 */
function unpad(number: string): string {
  return String(Number(number));
}

/**
 * 見本を頭から読む。基準日の綴りは場として、それ以外の字は区切りとして拾う。
 *
 * 月と日が揃っていない見本や、同じ場が二度出てくる見本は読めない。基準日に
 * 無い数字が余るのも読めない (`1987-06-25` のような、基準日と違う日の書き損じ)。
 */
function readSample(
  sample: string,
): { format: DateFormat; hasYear: boolean } | undefined {
  const parts: (string | DatePart)[] = [];
  const seen = new Set<DateField>();
  let padded = true;
  let text = "";
  let at = 0;

  while (at < sample.length) {
    const token = TOKENS.find((each) => sample.startsWith(each.text, at));
    if (token === undefined) {
      if (/\d/.test(sample[at])) return undefined;
      text += sample[at];
      at += 1;
      continue;
    }

    const field = token.part.field;
    const twice = isYear(field)
      ? seen.has("year4") || seen.has("year2")
      : seen.has(field);
    if (twice) return undefined;

    if (text !== "") {
      parts.push(text);
      text = "";
    }
    parts.push(token.part);
    seen.add(field);
    if (field === "month") padded = token.text.length === 2;
    at += token.text.length;
  }
  if (text !== "") parts.push(text);

  if (!seen.has("month") || !seen.has("day")) return undefined;
  return {
    format: { parts, padded },
    hasYear: seen.has("year4") || seen.has("year2"),
  };
}

function isYear(field: DateField): boolean {
  return field === "year4" || field === "year2";
}
