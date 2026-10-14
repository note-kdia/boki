import {
  HighlightStyle,
  StreamLanguage,
  StringStream,
  syntaxHighlighting,
  type StreamParser,
} from "@codemirror/language";
import type { Extension } from "@codemirror/state";
import { tags as t } from "@lezer/highlight";

/**
 * beancount のシンタックスハイライト。
 *
 * beancount の Lezer 文法が無いことを前提に、行単位の簡易なトークナイザで
 * 色分けする。目的は、利用者が読むときに構造が見えることだけ。誤りの検出は、
 * rustledger が返す誤りを lint として出す `beancountEditor.ts` が受け持つ。
 *
 * 種別の名前は beancount の語彙のままにして、色との対応は tokenTable と
 * HighlightStyle の 2 箇所だけで完結させる。
 */

/** 日付のあとに書ける directive の種別。 */
const DIRECTIVES =
  /^(?:txn|open|close|commodity|balance|pad|note|document|price|event|query|custom)\b/;

/** 行頭にだけ書ける、日付を伴わない指示。 */
const PRAGMAS = /^(?:include|option|plugin|pushtag|poptag|pushmeta|popmeta)\b/;

const DATE = /^\d{4}-\d{2}-\d{2}/;
/** 取引のフラグ。うしろに空白が続くもの (`#` はタグと紛れるため)。 */
const FLAG = /^[*!&#?%PSTCURM](?=\s|$)/;
/**
 * コロンで繋がる勘定科目。rustledger の字句規則の写し (`src/entry/draft.ts` の
 * SEGMENT と同じ)。根は大文字 (Lu)・caseless (Lo)・titlecase (Lt) 始まりなので
 * `資産:銀行` も勘定科目として色が付き、区分の中には非 ASCII の記号も書ける
 * (`費用:音楽:カラオケ・スタジオ`)。
 */
const ACCOUNT =
  /^[\p{Lu}\p{Lo}\p{Lt}][\p{L}0-9\-\u{80}-\u{10FFFF}]*(?::[\p{Lu}\p{Lo}\p{Lt}0-9][\p{L}0-9\-\u{80}-\u{10FFFF}]*)+/u;
const CURRENCY = /^[A-Z][A-Z0-9'._-]*[A-Z0-9]|^[A-Z]/;
const NUMBER = /^-?\d[\d,]*(?:\.\d+)?/;
const STRING = /^"(?:[^"\\]|\\.)*"?/;
const TAG = /^#[A-Za-z0-9\-_/.]+/;
const LINK = /^\^[A-Za-z0-9\-_/.]+/;
/** メタデータのキー。小文字始まりでコロンが続く。 */
const META_KEY = /^[a-z][A-Za-z0-9\-_]*:/;
const OPERATOR = /^(?:@@|@|\{\{|\}\}|[{}~+\-/*])/;

type BeancountState = {
  /** この行で日付を読んだか。種別やフラグは日付のあとにしか来ない。 */
  sawDate: boolean;
};

export const beancountStreamParser: StreamParser<BeancountState> = {
  name: "beancount",

  startState: () => ({ sawDate: false }),

  token(stream, state) {
    const atLineStart = stream.sol();
    if (atLineStart) state.sawDate = false;
    if (stream.eatSpace()) return null;

    // 行末までのコメント。`*` 始まりの見出し行 (org-mode 由来) も同じ扱い。
    if (stream.peek() === ";" || (atLineStart && /^\*+\s/.test(stream.string))) {
      stream.skipToEnd();
      return "comment";
    }

    if (atLineStart && stream.match(DATE)) {
      state.sawDate = true;
      return "date";
    }
    if (state.sawDate && stream.match(DIRECTIVES)) return "keyword";
    if (state.sawDate && stream.match(FLAG)) return "flag";
    if (!state.sawDate && atLineStart && stream.match(PRAGMAS)) return "pragma";

    if (stream.match(STRING)) return "string";
    if (stream.match(TAG)) return "tag";
    if (stream.match(LINK)) return "link";
    if (stream.match(META_KEY)) return "metaKey";
    if (stream.match(ACCOUNT)) return "account";
    if (stream.match(NUMBER)) return "number";
    if (stream.match(CURRENCY)) return "currency";
    if (stream.match(OPERATOR)) return "operator";

    stream.next();
    return null;
  },

  tokenTable: {
    date: t.literal,
    keyword: t.keyword,
    pragma: t.meta,
    flag: t.operator,
    account: t.className,
    currency: t.unit,
    number: t.number,
    string: t.string,
    comment: t.comment,
    tag: t.tagName,
    link: t.labelName,
    metaKey: t.propertyName,
    operator: t.punctuation,
  },
};

export const beancountLanguage = StreamLanguage.define(beancountStreamParser);

/**
 * 色は CSS 変数に逃がして、明暗の切り替えは styles.css 側で決める。
 */
const beancountHighlightStyle = HighlightStyle.define([
  { tag: t.comment, color: "var(--syntax-comment)", fontStyle: "italic" },
  { tag: t.literal, color: "var(--syntax-date)" },
  { tag: t.keyword, color: "var(--syntax-keyword)", fontWeight: "600" },
  { tag: t.meta, color: "var(--syntax-keyword)" },
  { tag: t.operator, color: "var(--syntax-flag)" },
  { tag: t.className, color: "var(--syntax-account)" },
  { tag: t.unit, color: "var(--syntax-currency)" },
  { tag: t.number, color: "var(--syntax-number)" },
  { tag: t.string, color: "var(--syntax-string)" },
  { tag: t.tagName, color: "var(--syntax-tag)" },
  { tag: t.labelName, color: "var(--syntax-tag)" },
  { tag: t.propertyName, color: "var(--syntax-meta-key)" },
  { tag: t.punctuation, color: "var(--syntax-punctuation)" },
]);

/** エディタに渡す拡張一式 (文法 + 配色)。 */
export function beancount(): Extension {
  return [beancountLanguage, syntaxHighlighting(beancountHighlightStyle)];
}

/** ハイライトの単位。テストから種別の分かれ方を確かめるために使う。 */
export type BeancountToken = { text: string; token: string | null };

/**
 * 1 行をトークンに分ける。エディタが実際に使うのと同じ parser を通す。
 */
export function tokenizeLine(line: string): BeancountToken[] {
  const state = beancountStreamParser.startState!(2);
  const stream = new StringStream(line, 2, 2);
  const tokens: BeancountToken[] = [];

  while (!stream.eol()) {
    const token = beancountStreamParser.token(stream, state);
    if (stream.pos === stream.start) {
      throw new Error(`Tokenizing did not advance on: ${line}`);
    }
    const text = stream.current();
    stream.start = stream.pos;
    if (text.trim() !== "") tokens.push({ text, token });
  }
  return tokens;
}
