/**
 * 画面に出す文言。
 *
 * 既定は英語で、台帳に `custom "boki-option" "language" "ja"` と書けば日本語に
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
    /** 狭い画面で、行き先の柱を出し入れするボタン。 */
    menu: "Menu",
    closeMenu: "Close menu",
    journal: "Journal",
    balanceSheet: "B/S",
    incomeStatement: "I/S",
    budget: "Budget",
    newEntry: "New entry",
    csvImport: "Import",
    editor: "Editor",
    errors: "Errors",
    git: "Git",
    options: "Options",
  },
  status: {
    loading: "Loading…",
  },
  ledgers: {
    /** 見出しを押すと、この端末にある台帳が並ぶ。 */
    switch: "Switch ledger",
    new: "New ledger",
    /** 台帳を増やす道は二つ。ここに作るか、リモートから引いてくるか。 */
    here: "Start here",
    fromRemote: "Clone a remote",
    name: "Name",
    remoteUrl: "Remote URL",
    create: "Create",
    creating: "Creating…",
    clone: "Clone",
    cloning: "Cloning…",
    cancel: "Cancel",
    empty: "That address has no ledger in it.",
  },
  journal: {
    /** 一覧の頭に出す桁の名前。 */
    columns: {
      date: "Date",
      kind: "T",
      description: "Description",
      amount: "Amount",
      cost: "Cost",
      postings: "Postings",
    },
    account: "Account",
    /**
     * 予算枠の、期間の終わり。摘要の右にタグと並べて出す。
     *
     * 台帳に書いた綴りをそのまま出す。言い換えると、どのメタデータのことか
     * 分からなくなる。
     */
    until: (date: string) => `until: ${date}`,
    from: "From",
    to: "To",
    search: "Search",
    searchExample: "payee, narration or tag",
    clear: "Clear filters",
    /** グループ化のプルダウン。読み上げのための名前と、選べるまとめ方。 */
    groupBy: "Group by…",
    /** グループ化しないときの選択肢。記号だけで、選んでいないことを表す。 */
    groupNone: "-",
    groupDay: "Day",
    count: (shown: number, total: number) => `${shown} of ${total} entries`,
    empty: "No entries match these filters.",
    postings: (count: number) =>
      count === 1 ? "1 posting" : `${count} postings`,
    /** 一覧の頭で、記入のフォームを出し入れするボタン。 */
    add: "Add",
    /** 日付の桁のボタン。押すと台帳の該当箇所が出る。 */
    openEntry: (date: string) => `Open the ${date} entry in the ledger`,
    /** 開いた箇所の名前。ファイルと行を、訳さず綴りのまま出す。 */
    entryAt: (file: string, from: number, to: number) =>
      from === to ? `${file}:${from}` : `${file}:${from}-${to}`,
    /** その名前に添える見出し。beancount の綴りのままにして訳さない。 */
    entryFile: "file:",
    close: "Close",
    /** 窓を閉じるとき、まだ保存していない書きかけがある。 */
    discard: "Discard the unsaved changes to this entry?",
    /** 窓を開いているあいだに、そのファイルが別のところで変わった。 */
    stale: "The ledger changed while this entry was open. Close it and open it again.",
    remove: "Delete",
    /** 同じ内容を記入フォームに持っていく。書き足すのはフォームの仕事。 */
    duplicate: "Duplicate",
    /** 消す前の確かめ。git に残るので、取り返しはつく。 */
    confirmRemove: (at: string) =>
      `Delete the entry at ${at}? The text is removed from the ledger; the history keeps it.`,
  },
  statement: {
    /** 貸借対照表は時点、損益計算書は期間。 */
    asOf: "As of",
    from: "From",
    to: "To",
    /** 締めの一行。貸借対照表は 資産 − 負債、損益計算書は 収入 − 費用。 */
    net: "Net",
    empty: "Nothing recorded in this period.",
    /** 日付の欄を空にする。台帳の全部が出る。 */
    clear: "Clear",
    /** 貸借対照表の時点を、その日にする。 */
    today: "Today",
    /** よく見る期間を、開始・終了に入れる近道。 */
    thisMonth: "This month",
    lastMonth: "Last month",
    /** メイン通貨 (operating_currency) 以外を集める桁の名前。 */
    otherCurrencies: "Other",
    /** 見込み (`#`) の取引を数字に入れるか。既定は入れない。 */
    includeForecast: "Forecasts",
    /** 予測を含めたときの、メイン通貨の二つの桁の名前。 */
    actual: "Actual",
    forecast: "Forecast",
  },
  budget: {
    /** 予算枠の一覧に出す桁の名前。今日・今週・今月の単位で並べる。 */
    columns: {
      account: "Account",
      day: "Day",
      week: "Week",
      month: "Month",
    },
    /** 終わった予算枠も並べる。既定は今日を含む予算枠とこれからの予算枠だけ。 */
    showPast: "Include completed budgets",
    /** 日のバーの読み上げ。塗りが消化額、全体が予算額。 */
    unitPace: (spent: string, budget: string) =>
      `${spent} spent of ${budget}`,
    /** 週・月のバーの読み上げ。縦の線が経過割合。 */
    unitPaceElapsed: (spent: string, budget: string, elapsed: string) =>
      `${spent} spent of ${budget}, ${elapsed} of the period elapsed`,
    empty: "No budget plans.",
    /** 日付として読めなかった until:。その日だけの見込みとして扱っている。 */
    ignoredUntil: (value: string) =>
      `until: ${value} is not a date, so it covers one day only.`,
    /** 始まりより前の until:。 */
    ignoredUntilBefore: (value: string) =>
      `until: ${value} is before the entry date, so it covers one day only.`,
  },
  entry: {
    kind: "Kind",
    kinds: {
      transaction: "Transaction",
      balance: "Balance",
      pad: "Pad",
      open: "Open an account",
      close: "Close an account",
    },
    date: "Date",
    flag: "Flag",
    /** 記号ごとの名前。記号そのものと並べて出す。 */
    flagNames: {
      "*": "Cleared",
      "!": "Pending",
      /** まだ起きていない、起きると見込んでいるもの。 */
      "#": "Forecast",
    },
    payee: "Payee",
    narration: "Narration",
    tags: "Tags",
    links: "Links",
    account: "Account",
    amount: "Amount",
    currency: "Currency",
    currencies: "Currencies",
    source: "Padded from",
    removePosting: "Remove this posting",
    /**
     * 簡易の記入。金額を先に打ち、次にどこからどこへかを選ぶ。狭い画面では
     * こちらから始まる。
     */
    simple: {
      /** 取引の向き。読み上げのための、二つのボタンをまとめる名前。 */
      direction: "Direction",
      expense: "Expense",
      income: "Income",
      /** 金額を打ち終えて、勘定科目を選ぶ段へ。 */
      next: "Next",
      /** 打った式を一つの数に畳む。押すところは「次へ」と同じ。 */
      equals: "Calculate",
      /** 勘定科目の段から、金額の段へ戻る。 */
      back: "Back",
      /** 勘定科目や口座を、まだ選んでいないとき。 */
      unset: "Not chosen",
      /** 選択画面の二段。上がこの端末で最近選んだもの、下が台帳にあるすべて。 */
      recent: "Recently used",
      all: "All",
      /** その役 (勘定科目・出金元・入金先) でまだ何も書いていないとき。 */
      noRecent: (label: string) => `No recently used ${label}.`,
      /** 支出で金額が出ていく口座。 */
      from: "Paid from",
      /** 収入で金額が入る口座。 */
      into: "Received into",
      /** 詳細のフォームに移る。打ったものは持っていく。 */
      detailed: "+ Detailed entry",
      /** 詳細のフォームから簡易に戻る。 */
      simple: "- Simple entry",
      /** 簡易では持てない欄が打ってあるとき、移る前に確かめる。 */
      lost: "Some of what you entered cannot be kept in the simple form. Switch anyway?",
      switchAnyway: "Switch",
      keepDetailed: "Cancel",
      backspace: "Backspace",
      /** 打った金額をまとめて消す。一字ずつの `backspace` とは別。 */
      clear: "Clear the amount",
    },
    /** どの画面からでも記入を開く、行き先の脇のボタン。 */
    add: "Add an entry",
    close: "Close",
    file: "Write to",
    save: "Save",
    saving: "Saving…",
    /**
     * 保存しても欄を空けずに残し、日付から打ち直せるようにする。
     */
    keep: "Keep the fields",
    savedTo: (file: string) => `Saved to ${file}.`,
    /** 保存したものと重なる記入が台帳にあった。誤りではなく、知らせるだけ。 */
    duplicateFound: (count: number) =>
      count === 1
        ? "An entry like this was already in the ledger."
        : `${count} entries like this were already in the ledger.`,
    /** 書いた記入を取り消して、打っていた内容に戻す。 */
    cancelSaved: "Cancel",
    ledgerBroken:
      "The ledger text cannot be parsed, so nothing was written. Fix it in the editor first.",
    generatedBroken: "Parse error.",
    /** 誤りの一覧で、どの欄のことかを言うための名前。 */
    fields: {
      date: "Date",
      payee: "Payee",
      narration: "Narration",
      tags: "Tags",
      links: "Links",
      currencies: "Currencies",
      postings: "Postings",
      account: "Account",
      amount: "Amount",
      currency: "Currency",
      source: "Padded from",
    },
    problems: {
      missing: "Fill this in.",
      date_format: "Write a real date as YYYY-MM-DD.",
      // 根の名前は台帳が決める (option "name_assets" で変えられる)
      account_name: (roots: string[]) =>
        `Start with ${roots.join(", ")}. No part may start with a lowercase letter, and - is the only ASCII symbol allowed.`,
      amount_number: "Write a number.",
      currency_name: "Write a currency code in capitals, such as JPY.",
      label_name: "Use letters, digits, - _ / . only.",
      quote_or_newline: "Double quotes and line breaks cannot be written.",
      too_few_postings: "An entry needs at least two postings.",
      too_many_blank_amounts: "Only one amount may be left empty.",
    },
  },
  csvImport: {
    /** 明細を投げ込むところ。 */
    drop: "Drop a statement CSV here",
    choose: "Choose a file",
    unreadable: "This file has no rows.",
    /** 一つの CSV 形式の読み方。 */
    profile: "Profile",
    newProfile: "New profile",
    editProfile: "Edit",
    saveProfile: "Save",
    removeProfile: "Remove",
    /** 開いている明細を、いま選んでいるプロファイルのフォルダへ移す。 */
    moveStatement: (name: string) => `Move to "${name}"`,
    /** 消す前の確かめ。明細の読み方が消えるだけで、台帳は動かない。 */
    confirmRemoveProfile: (name: string) =>
      `Remove the profile "${name}"? Entries already written to the ledger stay.`,
    name: "Name",
    /** そのプロファイルに溜めてある明細。別の端末で落としたものも並ぶ。 */
    statement: "Statement",
    account: "Account",
    encoding: "Encoding",
    /** 明細の前に並ぶ、口座情報や請求額の行。 */
    skip: "Rows before the header",
    /** 見出しと明細のあいだに挟まる、名義などの行。 */
    skipAfterHeader: "Rows after the header",
    currency: "Currency",
    writeTo: "Write to",
    /** 見出しの列ごとに、何として読むかを決める。 */
    column: "Column",
    role: "Read as",
    roles: {
      none: "-",
      date: "Date",
      description: "Description",
      payee: "Payee",
      amount: "Amount (signed)",
      outflow: "Money out",
      inflow: "Money in",
      currency: "Currency",
      balance: "Balance",
      account: "Account to use",
    },
    /**
     * 一枚の明細が複数の口座を混ぜているときの振り分け。列の値が当たった行が
     * その口座に入り、当たらない行はプロファイルの口座に入る。
     */
    accounts: "Accounts by value",
    accountValue: "Value",
    addAccount: "Add a value",
    removeAccount: "Remove this value",
    create: "Create",
    cancel: "Cancel",
    needName: "Name the profile.",
    /** 名前がそのまま imports/ の下のフォルダ名になる。 */
    badName: "The profile name cannot contain / or \\.",
    needAccount: "Choose the account this statement belongs to.",
    needDate: "Read one column as the date.",
    needAmount: "Read one column as an amount.",
    /** 明細の行の一覧。 */
    columns: {
      date: "Date",
      description: "Description",
      amount: "Amount",
      /** 明細が動かした口座。行ごとに分かれることがある。 */
      account: "Account",
      /** 相手科目。取り込む前は空のことがある (人がフォームで選ぶ)。 */
      counter: "Other side",
    },
    /** 押すと記入フォームへ持っていく。書き足すのはフォームの仕事。 */
    write: "Write",
    /**
     * その日の残高を宣言する。beancount の balance はその日の始まりで
     * 突き合わせるので、日付は明細の翌日になる。
     */
    balance: "Balance",
    /** 台帳に同じ日・同じ額がある行。 */
    inLedger: "In the ledger",
    /**
     * 同じ日・同じ額の見込み (`#`) が台帳にある行。実績はこれから書くので、
     * 記入は押せるままにする。書いたら見込みの側を消す。
     */
    inForecast: "Forecast in the ledger",
    /** 隠すのは実績と重なった行だけ。見込みと重なった行はこれから書く。 */
    hideImported: "Hide rows already written",
    rows: (shown: number, total: number) => `${shown} of ${total} rows`,
    empty: "No rows in this statement.",
    problems: {
      date: "The date could not be read.",
      amount: "The amount could not be read.",
    },
    /** 相手科目・支払先・摘要の決め方を、その場で一件だけ書き足す。 */
    rule: "Rule",
    rules: "Rules",
    noRules: "No rules yet. Until then the account is taken from the last entry with the same payee.",
    /** 条件の見出しと、条件が見るもの。条件はすべて満たしたときに当たる。 */
    when: "Conditions (AND)",
    condition: "Condition",
    conditionHow: "Match",
    conditionValue: "Value",
    fields: {
      description: "Description",
      payee: "Payee",
      column: "Column",
      amount: "Amount",
      day: "Day of the month",
    },
    hows: {
      contains: "contains",
      equals: "is",
      regex: "matches",
    },
    amountHows: {
      equals: "is",
      at_least: "is at least",
      at_most: "is at most",
    },
    dayFrom: "From day",
    dayTo: "To day",
    addCondition: "Add a condition",
    removeCondition: "Remove this condition",
    /** 当たる行の数。足しすぎ・広すぎに、押す前に気付けるように。 */
    matching: (count: number) =>
      count === 1 ? "matches 1 row" : `matches ${count} rows`,
    /** 当たった行がどう記入されるか。空欄は空になる (相手科目だけは「決めない」)。 */
    writes: "Entry",
    ruleAccount: "Account for the other side",
    emptyValue: "(empty)",
    /** 一覧に出す一行。語順が言語で変わるので文言側で組む。 */
    conditionText: {
      text: (field: string, how: string, value: string) =>
        `${field} ${how} "${value}"`,
      amount: (how: string, value: string) => `Amount ${how} ${value}`,
      day: (from: number, to: number) => `Day ${from}-${to}`,
    },
    ruleText: (conditions: string, writes: string) => `${conditions} → ${writes}`,
    addRule: "Add",
    removeRule: "Remove",
    /** imports.json に読めない設定がある。既定で動かし、直してもらう。 */
    ignored: (count: number) =>
      count === 1
        ? "1 entry in imports.json could not be read."
        : `${count} entries in imports.json could not be read.`,
  },
  editor: {
    files: "Files",
    save: "Save",
    saving: "Saving…",
    discard: "Discard the unsaved changes to this file?",
  },
  errors: {
    none: "No errors.",
    /** 台帳の誤りではなく、二度書いたかもしれない記入。 */
    duplicates: "Possible duplicates",
    /**
     * 片方が見込み (`#`) の組もここに出る。どちらの組でも人がすることは
     * 「片方を消す」で、どちらを消すかは記号を見れば分かる。
     */
    duplicatesHint:
      "Two entries on the same day move the same amount through the same accounts. Check whether one of them was written twice. If one is a forecast (#), it has happened, so delete the forecast.",
  },
  /** リモートを決める欄と、GitHub へのログイン。 */
  remote: {
    byUrl: "Other URL",
    repository: "Repository",
    chooseGitHub: 'For a repository on GitHub, choose "GitHub" above.',
    login: "Log in with GitHub",
    loggedIn: "Logged in to GitHub",
    loggingIn: "Logging in to GitHub…",
    logout: "Log out",
    /** GitHub App を入れたリポジトリにだけアクセスできる。 */
    install: "Choose the repositories boki can access",
    backToGit: "Back to Git",
  },
  git: {
    /** 履歴の先頭。いま画面に出ている台帳。 */
    current: "HEAD",
    restore: "Restore",
    restoring: "Restoring…",
    confirm: (oid: string, message: string) =>
      `Restore the ledger to ${oid} "${message}"? The current commit stays in the log, so you can come back.`,
    empty: "No commits yet.",
    /** 台帳の控えを置く、自分のサーバの git リポジトリ。 */
    remote: "Remote repository",
    registerRemote: "Register",
    /** 取り込んでから送る。上のバーはこの一つだけを出す。 */
    sync: "Sync",
    syncing: "Syncing…",
    /** 取り込んで送るところまで通ったとき。細かい内訳は出さない。 */
    syncDone: "Synced",
    /** git の画面では、一つずつも押せる。 */
    pull: "Pull",
    pulling: "Pulling…",
    push: "Push",
    pushing: "Pushing…",
    pushed: "Pushed to the remote repository.",
    /** リモートが先に進んでいる。pull してから push する。 */
    behind: "The remote has moved ahead. Pull first.",
    unreachable: (reason: string) =>
      `Could not reach the remote repository. ${reason}`,
    /** ログインの期限切れと、リポジトリの権限不足。 */
    unauthorized:
      "The remote repository refused access. The login may have expired, or it may not cover this repository.",
    noRemote: "Register a remote repository to sync with your other devices.",
    upToDate: "Already up to date.",
    pulled: "Pulled the changes from the remote.",
    merged: "Merged the changes from the remote.",
    /** 合わせられない行があった。直すのはエディタ。 */
    conflicted: (paths: string[]) =>
      `Conflicts in ${paths.join(", ")}. Fix the markers in the editor and save.`,
    unrelated: "The remote has an unrelated history, so it cannot be pulled.",
    /** 祖先が二つ以上ある分かれ方 (criss-cross)。boki の merge では合わせられない。 */
    unsupported:
      "The histories have diverged in a way boki cannot merge. Bring the two sides together on one device first.",
    /** 前の取り込みが終わっていない。git も同じところで断る。 */
    unfinishedMerge:
      "A merge is still in progress. Fix the conflicts and commit, or abort the merge.",
    fetch: "Fetch",
    fetching: "Fetching…",
    fetched: "Fetched from the remote.",
    /** origin との進み遅れ。↑ が送っていない分、↓ が取り込んでいない分。 */
    trackingLabel: (ahead: number, behind: number) =>
      `${ahead} ahead of and ${behind} behind origin`,
    mergeHeading: "Merge conflicts",
    conflictsLeft: "Fix the markers in the editor, then commit to conclude the merge.",
    conflictsResolved: "No markers left. Commit to conclude the merge.",
    abortMerge: "Abort merge",
    confirmAbort: "Abort the merge and go back to the state before it?",
    aborted: "The merge was aborted.",
    changesHeading: "Changes",
    kind: {
      added: "Added",
      modified: "Modified",
      deleted: "Deleted",
    },
    /** 一覧に出す一文字。git status --short と同じ。 */
    kindMark: { added: "A", modified: "M", deleted: "D" },
    discard: "Discard",
    confirmDiscard: (path: string) =>
      `Discard the changes in ${path} and go back to the last commit?`,
    discarded: "The changes were discarded.",
    commit: "Commit",
    committed: "Committed.",
    nothingToCommit: "Nothing to commit.",
    messagePlaceholder: "Message",
    logHeading: "Log",
    restored: "Restored.",
  },
  options: {
    bokiHeading: "boki options",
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
    /** 日付の見本は基準日 (1987-06-24) を書いたもの。日付なので訳さない。 */
    dateSample:
      "Write 1987-06-24 the way you want dates written (1987/6/24 / 06.24.1987 / 87-06-24).",
    dateSampleWithYear:
      "Write 1987-06-24 without its year (6/24 / 06.24. / 06-24).",
    unknownLanguage: "boki speaks en and ja.",
    notAColumn: "Write a column between 1 and 200.",
    unknownKey: "boki does not know this setting.",
    ledgersHeading: "Ledgers",
    ledgersHint:
      "The ledgers on this device. Removing one deletes its text and its history. The open ledger cannot be removed.",
    open: "Open",
    remove: "Remove",
    confirmRemove: (name: string) =>
      `Remove the ledger "${name}"? Its text and history are deleted from this device and cannot be brought back.`,
  },
};

export type Messages = typeof en;

const ja: Messages = {
  nav: {
    menu: "メニュー",
    closeMenu: "メニューを閉じる",
    journal: "仕訳帳",
    balanceSheet: "貸借対照表",
    incomeStatement: "損益計算書",
    budget: "予算",
    newEntry: "記入",
    csvImport: "取り込み",
    editor: "エディタ",
    errors: "エラー",
    git: "Git",
    options: "オプション",
  },
  status: {
    loading: "読み込み中…",
  },
  ledgers: {
    switch: "台帳を切り替える",
    new: "新しい台帳",
    here: "ここに作る",
    fromRemote: "リモートから clone",
    name: "台帳の名前",
    remoteUrl: "リモートの URL",
    create: "作る",
    creating: "作っています…",
    clone: "clone",
    cloning: "clone しています…",
    cancel: "キャンセル",
    empty: "その URL に台帳がありません。",
  },
  journal: {
    columns: {
      date: "日付",
      kind: "T",
      description: "摘要",
      amount: "金額",
      cost: "原価",
      postings: "明細",
    },
    account: "口座",
    until: (date: string) => `until: ${date}`,
    from: "開始",
    to: "終了",
    search: "検索",
    searchExample: "相手先・摘要・タグ",
    clear: "条件を消す",
    groupBy: "グループ化…",
    groupNone: "-",
    groupDay: "日付",
    count: (shown, total) => `${shown} 件 / 全 ${total} 件`,
    empty: "条件に合う記録がありません。",
    postings: (count) => `明細 ${count} 件`,
    add: "追加",
    openEntry: (date) => `${date} の記入を台帳で開く`,
    entryAt: (file, from, to) =>
      from === to ? `${file}:${from}` : `${file}:${from}-${to}`,
    entryFile: "file:",
    close: "閉じる",
    discard: "この記入の未保存の変更を捨てますか？",
    stale: "開いているあいだに台帳が変わりました。閉じて開き直してください。",
    remove: "削除",
    duplicate: "複製",
    confirmRemove: (at) =>
      `${at} の記入を消しますか？台帳のテキストからは消えますが、履歴には残ります。`,
  },
  statement: {
    asOf: "基準日",
    from: "開始",
    to: "終了",
    net: "計",
    empty: "この期間の記録はありません。",
    clear: "クリア",
    today: "今日",
    thisMonth: "今月",
    lastMonth: "先月",
    otherCurrencies: "その他",
    includeForecast: "予測取引",
    actual: "実績",
    forecast: "予測",
  },
  budget: {
    columns: {
      account: "勘定科目",
      day: "日",
      week: "週",
      month: "月",
    },
    showPast: "完了した予算を含める",
    unitPace: (spent: string, budget: string) =>
      `${budget} のうち ${spent} を使用`,
    unitPaceElapsed: (spent: string, budget: string, elapsed: string) =>
      `${budget} のうち ${spent} を使用、期間は ${elapsed} 経過`,
    empty: "予算計画がありません。",
    ignoredUntil: (value: string) =>
      `until: ${value} は日付として読めないので、その日だけとして扱いました。`,
    ignoredUntilBefore: (value: string) =>
      `until: ${value} は書いた日より前なので、その日だけとして扱いました。`,
  },
  entry: {
    kind: "種別",
    kinds: {
      transaction: "取引",
      balance: "残高",
      pad: "残高調整",
      open: "口座を開く",
      close: "口座を閉じる",
    },
    date: "日付",
    flag: "記号",
    flagNames: {
      "*": "確定",
      "!": "未確定",
      "#": "予測",
    },
    payee: "支払先",
    narration: "摘要",
    tags: "タグ",
    links: "リンク",
    account: "勘定科目",
    amount: "金額",
    currency: "通貨",
    currencies: "通貨",
    source: "補填元",
    removePosting: "この明細を消す",
    simple: {
      direction: "向き",
      expense: "支出",
      income: "収入",
      next: "次へ",
      equals: "計算する",
      back: "戻る",
      unset: "未選択",
      recent: "最近使った",
      all: "一覧",
      noRecent: (label: string) => `最近使った${label}はありません。`,
      from: "出金元",
      into: "入金先",
      detailed: "+ 詳細入力",
      simple: "- 簡易入力",
      lost: "簡易モードで失われる項目が入力されています。切り替えますか？",
      switchAnyway: "切り替える",
      keepDetailed: "やめる",
      backspace: "一字消す",
      clear: "金額を消す",
    },
    add: "記入を追加",
    close: "閉じる",
    file: "書き込み先",
    save: "保存",
    saving: "保存中…",
    keep: "連続入力",
    savedTo: (file) => `${file} に保存しました。`,
    duplicateFound: (count) => `重複の候補が ${count} 件あります。`,
    cancelSaved: "キャンセル",
    ledgerBroken:
      "台帳のテキストを読めないので、何も書きませんでした。先にエディタで直してください。",
    generatedBroken: "パースエラーです。",
    fields: {
      date: "日付",
      payee: "支払先",
      narration: "摘要",
      tags: "タグ",
      links: "リンク",
      currencies: "通貨",
      postings: "明細",
      account: "勘定科目",
      amount: "金額",
      currency: "通貨",
      source: "補填元",
    },
    problems: {
      missing: "入力してください。",
      date_format: "YYYY-MM-DD の形で、実在する日付を書いてください。",
      account_name: (roots) =>
        `${roots.join("・")} のいずれかで始めてください。区分は小文字では始められず、ASCII の記号は - だけ使えます。`,
      amount_number: "数を書いてください。",
      currency_name: "JPY のように、大文字の通貨コードを書いてください。",
      label_name: "英数字と - _ / . だけ使えます。",
      quote_or_newline: "ダブルクォートと改行は書けません。",
      too_few_postings: "明細は二つ以上要ります。",
      too_many_blank_amounts: "金額を空けられる明細は一つだけです。",
    },
  },
  csvImport: {
    drop: "明細の CSV をここに落としてください",
    choose: "ファイルを選ぶ",
    unreadable: "このファイルには行がありません。",
    profile: "プロファイル",
    newProfile: "新しいプロファイル",
    editProfile: "直す",
    saveProfile: "保存",
    removeProfile: "消す",
    moveStatement: (name) => `「${name}」へ移動`,
    confirmRemoveProfile: (name) =>
      `プロファイル「${name}」を消します。台帳に書いたものはそのまま残ります。`,
    name: "名前",
    statement: "明細",
    account: "勘定科目",
    encoding: "文字コード",
    skip: "見出しの前にある行数",
    skipAfterHeader: "見出しの後にある行数",
    currency: "通貨",
    writeTo: "書き込み先",
    column: "列",
    role: "何として読むか",
    roles: {
      none: "-",
      date: "日付",
      description: "摘要",
      payee: "支払先",
      amount: "金額 (符号つき)",
      outflow: "出金",
      inflow: "入金",
      currency: "通貨",
      balance: "残高",
      account: "どの口座か",
    },
    accounts: "口座の振り分け",
    accountValue: "値",
    addAccount: "値を足す",
    removeAccount: "この値を消す",
    create: "作る",
    cancel: "やめる",
    needName: "プロファイルの名前を書いてください。",
    badName: "プロファイルの名前に / と \\ は使えません。",
    needAccount: "この明細の勘定科目を選んでください。",
    needDate: "日付の列を選んでください。",
    needAmount: "金額の列を選んでください。",
    columns: {
      date: "日付",
      description: "摘要",
      amount: "金額",
      account: "口座",
      counter: "相手科目",
    },
    write: "記入",
    balance: "残高",
    inLedger: "台帳にあり",
    inForecast: "予測にあり",
    hideImported: "実績が台帳にある行を隠す",
    rows: (shown, total) => `${total} 行のうち ${shown} 行`,
    empty: "この明細には行がありません。",
    problems: {
      date: "日付を読めませんでした。",
      amount: "金額を読めませんでした。",
    },
    rule: "ルール",
    rules: "ルール",
    noRules: "ルールはまだありません。相手科目は、同じ支払先で最後に書いた取引から採ります。",
    when: "条件（AND）",
    condition: "条件",
    conditionHow: "当て方",
    conditionValue: "値",
    fields: {
      description: "摘要",
      payee: "支払先",
      column: "列",
      amount: "金額",
      day: "日",
    },
    hows: {
      contains: "を含む",
      equals: "と等しい",
      regex: "に当てはまる",
    },
    amountHows: {
      equals: "と等しい",
      at_least: "以上",
      at_most: "以下",
    },
    dayFrom: "何日から",
    dayTo: "何日まで",
    addCondition: "条件を足す",
    removeCondition: "この条件を消す",
    matching: (count) => `${count} 行に当たる`,
    writes: "記入",
    ruleAccount: "相手科目",
    emptyValue: "(空)",
    conditionText: {
      text: (field, how, value) => `${field}が「${value}」${how}`,
      amount: (how, value) => `金額が ${value} ${how}`,
      day: (from, to) => `${from}〜${to} 日`,
    },
    ruleText: (conditions, writes) => `${conditions} → ${writes}`,
    addRule: "足す",
    removeRule: "消す",
    ignored: (count) => `imports.json に読めない設定が ${count} 件あります。`,
  },
  editor: {
    files: "ファイル",
    save: "保存",
    saving: "保存中…",
    discard: "このファイルの未保存の変更を捨てますか？",
  },
  errors: {
    none: "誤りはありません。",
    duplicates: "重複の候補",
    duplicatesHint:
      "同じ日に、同じ勘定科目へ同じ額の記入が二件あります。二度書いていないか確かめてください。片方が予測 (#) なら、それが実績になったということなので、予測の側を消します。",
  },
  remote: {
    byUrl: "URL を指定",
    repository: "リポジトリ",
    chooseGitHub: "GitHub のリポジトリは、上の「GitHub」を選んで登録してください。",
    login: "GitHub でログイン",
    loggedIn: "GitHub にログイン済み",
    loggingIn: "GitHub にログインしています…",
    logout: "ログアウト",
    install: "アクセスを許可するリポジトリを選ぶ",
    backToGit: "Git の画面に戻る",
  },
  git: {
    current: "HEAD",
    restore: "Restore",
    restoring: "Restore しています…",
    confirm: (oid, message) =>
      `${oid}「${message}」の状態に restore します。いまのコミットもログに残るので、戻ってこられます。`,
    empty: "コミットがまだありません。",
    remote: "リモートリポジトリ",
    registerRemote: "登録",
    sync: "同期",
    syncing: "同期しています…",
    syncDone: "同期完了",
    pull: "Pull",
    pulling: "Pull しています…",
    push: "Push",
    pushing: "Push しています…",
    pushed: "リモートリポジトリに push しました。",
    behind: "リモートが先に進んでいます。先に Pull してください。",
    unreachable: (reason) => `リモートリポジトリに接続できませんでした。${reason}`,
    unauthorized:
      "リモートリポジトリへのアクセスを拒否されました。ログインの期限切れか、権限不足の可能性があります。",
    noRemote: "リモートリポジトリを登録すると、他のデバイスと同期できます。",
    upToDate: "取り込むものはありません。",
    pulled: "リモートの変更を取り込みました。",
    merged: "リモートの変更を merge しました。",
    conflicted: (paths) =>
      `${paths.join("、")} が競合しました。エディタでマーカーを直して保存してください。`,
    unrelated: "リモートの履歴は系統が違うため、取り込めません。",
    unsupported:
      "履歴の分かれ方が入り組んでいて、boki では合わせられません。どちらか一方の端末で先に一本にまとめてください。",
    unfinishedMerge:
      "merge の途中です。競合を直してコミットするか、merge をやめてください。",
    fetch: "Fetch",
    fetching: "Fetch しています…",
    fetched: "Fetch しました。",
    trackingLabel: (ahead, behind) =>
      `origin より ${ahead} 進み、${behind} 遅れています`,
    mergeHeading: "Merge の競合",
    conflictsLeft:
      "エディタでマーカーを直し、コミットすると merge が完了します。",
    conflictsResolved: "マーカーは残っていません。コミットすると merge が完了します。",
    abortMerge: "Merge をやめる",
    confirmAbort: "merge をやめて、合わせる前の状態に戻しますか。",
    aborted: "merge をやめました。",
    changesHeading: "変更",
    kind: {
      added: "追加",
      modified: "変更",
      deleted: "削除",
    },
    kindMark: { added: "A", modified: "M", deleted: "D" },
    discard: "変更を捨てる",
    confirmDiscard: (path) =>
      `${path} の変更を捨てて、最後のコミットの状態に戻しますか。`,
    discarded: "変更を捨てました。",
    commit: "Commit",
    committed: "コミットしました。",
    nothingToCommit: "コミットするものはありません。",
    messagePlaceholder: "メッセージ",
    logHeading: "ログ",
    restored: "restore しました。",
  },
  options: {
    bokiHeading: "bokiオプション",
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
    dateSample:
      "1987-06-24 を、出したい書き方で書いてください (1987/6/24 / 06.24.1987 / 1987年6月24日)。",
    dateSampleWithYear:
      "1987-06-24 から年を省いた形を書いてください (6/24 / 06.24. / 6月24日)。",
    unknownLanguage: "boki が話せるのは en と ja です。",
    notAColumn: "1 から 200 のあいだの桁を書いてください。",
    unknownKey: "boki が知らない設定です。",
    ledgersHeading: "台帳",
    ledgersHint:
      "この端末にある台帳。消すとテキストも履歴も一緒に消えます。開いている台帳は消せません。",
    open: "開いています",
    remove: "消す",
    confirmRemove: (name) =>
      `台帳「${name}」を消しますか。テキストも履歴もこの端末から消え、元に戻せません。`,
  },
};

export const MESSAGES: Record<Locale, Messages> = { en, ja };

export function isLocale(value: string): value is Locale {
  return (LOCALES as readonly string[]).includes(value);
}
