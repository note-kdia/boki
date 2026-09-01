/**
 * 画面に出す文言。
 *
 * 既定は英語で、台帳に `custom "ray-option" "language" "ja"` と書けば日本語に
 * なる。ライブラリは使わない。値を埋める文言は文字列ではなく関数にしてあり、
 * 埋め忘れが型エラーになる。語順が言語で変わるものも自然に書ける。
 *
 * 台帳そのものに属するもの (日付、通貨コード、金額) はここには無い。表記は
 * テキストのままにするか、`commodity_format` で決める。
 */

export const LOCALES = ["en", "ja"] as const;

export type Locale = (typeof LOCALES)[number];

export const DEFAULT_LOCALE: Locale = "en";

// 英語の辞書が形を決める。他の言語でキーが欠けると型が通らない。
const en = {
  nav: {
    journal: "Journal",
    editor: "Editor",
    errors: "Errors",
    options: "Options",
  },
  status: {
    loading: "Loading…",
  },
  journal: {
    account: "Account",
    accountExample: "Expenses",
    from: "From",
    to: "To",
    search: "Search",
    searchExample: "payee, narration or tag",
    clear: "Clear filters",
    count: (shown: number, total: number) => `${shown} of ${total} entries`,
    empty: "No entries match these filters.",
    postings: (count: number) =>
      count === 1 ? "1 posting" : `${count} postings`,
  },
  editor: {
    files: "Files",
    entryPoint: "entry",
    save: "Save",
    saving: "Saving…",
    discard: "Discard the unsaved changes to this file?",
  },
  errors: {
    none: "No errors.",
  },
  options: {
    rayHeading: "ray options",
    ledgerHeading: "Beancount options",
    key: "Key",
    value: "Value",
    source: "Source",
    fromLedger: "File",
    fromDefault: "Default",
    ignored: "Ignored",
    entryPoint: "Entry point",
    none: "(none)",
    formatSample: "Write a sample of one thousand (1,000 / 1 000 / 1000).",
    unknownLanguage: "ray speaks en and ja.",
    unknownKey: "ray does not know this setting.",
  },
};

export type Messages = typeof en;

const ja: Messages = {
  nav: {
    journal: "仕訳帳",
    editor: "エディタ",
    errors: "誤り",
    options: "オプション",
  },
  status: {
    loading: "読み込み中…",
  },
  journal: {
    account: "口座",
    accountExample: "Expenses",
    from: "開始",
    to: "終了",
    search: "検索",
    searchExample: "相手先・摘要・タグ",
    clear: "条件を消す",
    count: (shown, total) => `${shown} 件 / 全 ${total} 件`,
    empty: "条件に合う記録がありません。",
    postings: (count) => `明細 ${count} 件`,
  },
  editor: {
    files: "ファイル",
    entryPoint: "入口",
    save: "保存",
    saving: "保存中…",
    discard: "このファイルの未保存の変更を捨てますか？",
  },
  errors: {
    none: "誤りはありません。",
  },
  options: {
    rayHeading: "rayオプション",
    ledgerHeading: "Beancountオプション",
    key: "キー",
    value: "値",
    source: "ソース",
    fromLedger: "ファイル",
    fromDefault: "既定",
    ignored: "無視",
    entryPoint: "入口ファイル",
    none: "(なし)",
    formatSample: "千の位を含む見本で書いてください (1,000 / 1 000 / 1000)。",
    unknownLanguage: "ray が話せるのは en と ja です。",
    unknownKey: "ray が知らない設定です。",
  },
};

export const MESSAGES: Record<Locale, Messages> = { en, ja };

export function isLocale(value: string): value is Locale {
  return (LOCALES as readonly string[]).includes(value);
}
