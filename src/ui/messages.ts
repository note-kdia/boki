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
    collapseNav: "Collapse sidebar",
    expandNav: "Expand sidebar",
    groups: {
      reports: "Reports",
      ledger: "Ledger",
      system: "System",
    },
    journal: "Journal",
    balanceSheet: "B/S",
    incomeStatement: "I/S",
    budget: "Budget",
    newEntry: "New entry",
    accounts: "Accounts",
    csvImport: "Import",
    editor: "Editor",
    errors: "Errors",
    git: "Git",
    options: "Options",
  },
  status: {
    loading: "Loading…",
  },
  confirm: {
    cancel: "Cancel",
    discard: "Discard",
  },
  /** アプリの新しい版の知らせ。 */
  update: {
    available: "A new version is available.",
    /** 更新はリロードを伴うので、未保存の入力があるあいだは押せない。 */
    blocked: "Save or discard your input to update.",
    apply: "Update",
    applying: "Updating…",
    dismiss: "Close notification",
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
    /** 表示形式のプルダウン。読み上げのための名前と、選べる4つの表示。 */
    view: "View",
    views: {
      amount: "Amount first",
      amountCompact: "Amount first (compact)",
      description: "Description first",
      descriptionByDay: "Description first (by day)",
    },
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
    close: "Close",
    /** 窓を閉じるとき、まだ保存していない書きかけがある。 */
    discard: "Discard the unsaved changes to this entry?",
    /** 窓を開いているあいだに、そのファイルが別のところで変わった。 */
    stale: "The ledger changed while this entry was open. Close it and open it again.",
    /** 窓の書き方の切り替え。欄を埋めるか、台帳のテキストを直に書くか。 */
    editMode: "Edit mode",
    formMode: "Form",
    textMode: "Text",
    /** フォームに欄の無い書き方 (原価・価格・note など) の記入。 */
    formUnavailable: "This entry uses syntax the form cannot edit.",
    /** 書き換えたテキストをフォームに写せなかった。テキストはそのまま残る。 */
    formParseFailed: (reason: string) =>
      `Fix the parse error before switching to the form: ${reason}`,
    formNotOneEntry: "The form can edit only one entry at a time.",
    remove: "Delete",
    /** 同じ内容を記入フォームに持っていく。書き足すのはフォームの仕事。 */
    duplicate: "Duplicate",
    /** 消す前の確かめ。git に残るので、取り返しはつく。 */
    confirmRemove: (at: string) =>
      `Delete the entry at ${at}? The text is removed from the ledger; the history keeps it.`,
    toggleHints: {
      open: "Open account",
      close: "Close account",
      txn: "Transactions",
      cleared: "Cleared (*)",
      pending: "Pending (!)",
      forecast: "Forecast (#)",
      balance: "Balance",
    },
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
    /** 金額の桁の名前。 */
    amount: "Amount",
    /** 見込み (`#`) の取引を数字に入れるか。既定は入れない。 */
    includeForecast: "Forecasts",
    /** 予測を含めたときの、メイン通貨の二つの桁の名前。 */
    actual: "Actual",
    forecast: "Forecast",
  },
  accounts: {
    searchPlaceholder: "Filter accounts…",
    filters: {
      all: "All",
      open: "Open",
      closed: "Closed",
      unused: "Unused",
    },
    add: "Add account",
    addChild: (account: string) => `Add child under ${account}`,
    addChildLabel: "Add child",
    reorder: "Reorder",
    resetOrder: "Reset order",
    accountName: "Account name",
    accountExample: (root: string) => `${root}:Example`,
    openDate: "Open date",
    closeDate: "Close date",
    currencies: "Currencies (optional)",
    currenciesLabel: "Currencies",
    currenciesExample: "JPY, USD",
    usage: "Usage",
    targetFile: "File",
    save: "Save",
    saving: "Saving…",
    cancel: "Cancel",
    edit: "Edit",
    close: "Close",
    closing: "Closing…",
    closeAccount: (account: string) => `Close ${account}`,
    editAccount: (account: string) => `Edit ${account}`,
    moveUp: (account: string) => `Move ${account} up`,
    moveDown: (account: string) => `Move ${account} down`,
    status: {
      closed: "Closed",
      unopened: "Unopened",
    },
    txCount: (count: number) => `${count} tx`,
    unused: "Unused",
    empty: "No matching accounts.",
    emptySection: "No accounts",
    ledgerBroken: "Fix parse errors in the editor before modifying accounts.",
    generatedBroken: "Could not generate valid Beancount syntax.",
    alreadyOpen: "This account is already open.",
    /** アイコンと色を選ぶ欄の、読み上げのための名前。 */
    appearanceOf: (account: string) => `Icon and color of ${account}`,
    icon: "Icon",
    color: "Color",
    resetAppearance: "Reset to auto",
    colors: {
      default: "Default",
      blue: "Blue",
      cyan: "Cyan",
      teal: "Teal",
      green: "Green",
      yellow: "Yellow",
      orange: "Orange",
      red: "Red",
      magenta: "Magenta",
      purple: "Purple",
    },
    icons: {
      restaurant: "Meal",
      "restaurant-fine": "Fine dining",
      noodle: "Noodles",
      cafe: "Cafe",
      drink: "Drink",
      apple: "Apple",
      "shopping-cart": "Shopping cart",
      "shopping-bag": "Shopping bag",
      store: "Store",
      package: "Package",
      tag: "Tag",
      gift: "Gift",
      home: "Home",
      building: "Building",
      hotel: "Hotel",
      flash: "Electricity",
      fire: "Fire",
      water: "Water",
      umbrella: "Umbrella",
      tools: "Tools",
      mobile: "Mobile",
      phone: "Phone",
      laptop: "Laptop",
      wifi: "Wi-Fi",
      mail: "Mail",
      train: "Train",
      bus: "Bus",
      car: "Car",
      taxi: "Taxi",
      bicycle: "Bicycle",
      "gas-station": "Gas station",
      plane: "Plane",
      baggage: "Baggage",
      health: "Health",
      hospital: "Hospital",
      medication: "Medication",
      run: "Running",
      swim: "Swimming",
      soccer: "Soccer",
      music: "Music",
      game: "Game",
      book: "Book",
      education: "Education",
      ticket: "Ticket",
      camera: "Camera",
      video: "Video",
      portfolio: "Briefcase",
      calculator: "Calculator",
      calendar: "Calendar",
      star: "Star",
      favorite: "Heart",
      pet: "Pet",
      cut: "Scissors",
      wallet: "Wallet",
      money: "Money",
      yen: "Yen",
      currency: "Currency",
      purchase: "Card payment",
      "piggy-bank": "Piggy bank",
      "bank-vault": "Safe",
      finance: "Bank",
      receipt: "Receipt",
      chart: "Chart",
      folder: "Folder",
      category: "Category",
      user: "Person",
      users: "People",
    },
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
      /** 詳細の段で、金額を押して金額の段へ戻るボタン。 */
      editAmount: (amount: string) => `Edit the amount (${amount})`,
      /** 選択パネルの二段。上が最近使った勘定科目、下が選べるすべて。 */
      recent: "Recently used",
      all: "All",
      /** 一覧のページを送るドットの、読み上げのための名前。 */
      page: (page: number, pages: number) => `Page ${page} of ${pages}`,
      /** 子を持つ勘定科目そのものを選ぶタイル。子のタイルの先頭に置く。 */
      selfAccount: (name: string) => `(${name})`,
      /** 下の階層から一つ戻る行の、読み上げのための名前。 */
      leaveAccount: (path: string) => `Back from ${path}`,
      /** 日付をすぐ選ぶボタン。 */
      today: "Today",
      yesterday: "Yesterday",
      /** 今日・昨日以外の日付を選ぶボタン。選んであれば、その日付を渡す。 */
      pickDate: (date: string | undefined) =>
        date === undefined ? "Choose a date" : `Choose a date (${date})`,
      /** 欄の候補をまとめる、読み上げのための名前。 */
      candidates: (label: string) => `Suggestions for ${label}`,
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
    balanced: "Balanced",
    autoFill: (amount: string) => `Auto-filled: ${amount}`,
    imbalance: (amount: string) => `Imbalance: ${amount}`,
    preview: "Beancount preview",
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
    openInEditor: (at: string) => `Open ${at} in the editor`,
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
    selectRepository: "Select or enter owner/name",
    toggleRepositories: "Toggle repository list",
    refreshRepositories: "Refresh repository list",
    loadingRepositories: "Loading repositories…",
    noRepositories:
      'No accessible repositories found. Add them via "Choose the repositories boki can access" above, or enter owner/name directly.',
    noMatchingRepositories: "No matching repositories.",
    repositoriesFailed: "Could not load repositories. You can still enter owner/name directly.",
    privateRepository: "Private",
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
    collapseNav: "サイドバーを格納",
    expandNav: "サイドバーを展開",
    groups: {
      reports: "帳票",
      ledger: "記帳・管理",
      system: "同期・設定",
    },
    journal: "仕訳帳",
    balanceSheet: "貸借対照表",
    incomeStatement: "損益計算書",
    budget: "予算",
    newEntry: "新規入力",
    accounts: "勘定科目",
    csvImport: "CSVインポート",
    editor: "エディタ",
    errors: "エラー",
    git: "Git",
    options: "オプション",
  },
  status: {
    loading: "読み込み中…",
  },
  confirm: {
    cancel: "キャンセル",
    discard: "破棄",
  },
  update: {
    available: "新しいバージョンを利用できます。",
    blocked: "入力中の内容を保存または破棄すると更新できます。",
    apply: "更新",
    applying: "更新中…",
    dismiss: "通知を閉じる",
  },
  ledgers: {
    switch: "台帳を切り替える",
    new: "新しい台帳",
    here: "新規作成",
    fromRemote: "リモートからクローン",
    name: "台帳名",
    remoteUrl: "リモートURL",
    create: "作成",
    creating: "作成中…",
    clone: "クローン",
    cloning: "クローン中…",
    cancel: "キャンセル",
    empty: "指定されたURLに台帳が見つかりません。",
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
    account: "勘定科目",
    until: (date: string) => `until: ${date}`,
    from: "開始",
    to: "終了",
    search: "検索",
    searchExample: "取引先・摘要・タグ",
    clear: "フィルタをクリア",
    view: "表示",
    views: {
      amount: "金額優先",
      amountCompact: "金額優先（日付省略）",
      description: "摘要優先",
      descriptionByDay: "摘要優先（日別）",
    },
    count: (shown, total) => `${shown}/${total}件`,
    empty: "該当する仕訳がありません。",
    postings: (count) => `明細${count}件`,
    add: "追加",
    openEntry: (date) => `${date}の仕訳を台帳で開く`,
    entryAt: (file, from, to) =>
      from === to ? `${file}:${from}` : `${file}:${from}-${to}`,
    close: "閉じる",
    discard: "未保存の変更を破棄しますか？",
    stale: "編集開始後に台帳が更新されました。閉じて開き直してください。",
    editMode: "編集モード",
    formMode: "フォーム",
    textMode: "テキスト",
    formUnavailable: "フォームでは編集できない構文が含まれています。",
    formParseFailed: (reason) =>
      `パースエラーがあるためフォームに切り替えられません（${reason}）。`,
    formNotOneEntry: "フォームで編集できるのは1件の記入だけです。",
    remove: "削除",
    duplicate: "複製",
    confirmRemove: (at) =>
      `${at}を削除しますか？台帳からは削除されますが、Git履歴には残ります。`,
    toggleHints: {
      open: "開設 (open)",
      close: "閉鎖 (close)",
      txn: "取引",
      cleared: "確定 (*)",
      pending: "未確定 (!)",
      forecast: "予測 (#)",
      balance: "残高 (balance)",
    },
  },
  statement: {
    asOf: "基準日",
    from: "開始",
    to: "終了",
    net: "計",
    empty: "この期間のデータはありません。",
    clear: "クリア",
    today: "今日",
    thisMonth: "今月",
    lastMonth: "先月",
    amount: "金額",
    includeForecast: "予測取引",
    actual: "実績",
    forecast: "予測",
  },
  accounts: {
    searchPlaceholder: "勘定科目を検索…",
    filters: {
      all: "すべて",
      open: "有効",
      closed: "閉鎖済み",
      unused: "未使用",
    },
    add: "勘定科目を追加",
    addChild: (account: string) => `${account}の下に科目を追加`,
    addChildLabel: "子科目を追加",
    reorder: "並び替え",
    resetOrder: "並び順をリセット",
    accountName: "勘定科目名",
    accountExample: (root: string) => `${root}:項目名`,
    openDate: "開始日",
    closeDate: "終了日",
    currencies: "通貨（任意）",
    currenciesLabel: "通貨",
    currenciesExample: "JPY, USD",
    usage: "取引",
    targetFile: "保存先ファイル",
    save: "追加",
    saving: "保存中…",
    cancel: "キャンセル",
    edit: "編集",
    close: "閉鎖",
    closing: "閉鎖中…",
    closeAccount: (account: string) => `${account}を閉鎖`,
    editAccount: (account: string) => `${account}の定義を編集`,
    moveUp: (account: string) => `${account}を上に移動`,
    moveDown: (account: string) => `${account}を下に移動`,
    status: {
      closed: "閉鎖",
      unopened: "未定義",
    },
    txCount: (count: number) => `${count}件`,
    unused: "未使用",
    empty: "該当する勘定科目はありません。",
    emptySection: "科目なし",
    ledgerBroken: "パースエラーがあるため保存できません。先にエディタで修正してください。",
    generatedBroken: "有効なBeancount構文を生成できませんでした。",
    alreadyOpen: "この勘定科目はすでに登録されています。",
    appearanceOf: (account: string) => `${account}のアイコンと色`,
    icon: "アイコン",
    color: "色",
    resetAppearance: "自動に戻す",
    colors: {
      default: "標準",
      blue: "ブルー",
      cyan: "シアン",
      teal: "ティール",
      green: "グリーン",
      yellow: "イエロー",
      orange: "オレンジ",
      red: "レッド",
      magenta: "マゼンタ",
      purple: "パープル",
    },
    icons: {
      restaurant: "食事",
      "restaurant-fine": "レストラン",
      noodle: "麺類",
      cafe: "カフェ",
      drink: "酒",
      apple: "りんご",
      "shopping-cart": "ショッピングカート",
      "shopping-bag": "ショッピングバッグ",
      store: "店舗",
      package: "荷物",
      tag: "タグ",
      gift: "ギフト",
      home: "住宅",
      building: "ビル",
      hotel: "ホテル",
      flash: "電気",
      fire: "火",
      water: "水道",
      umbrella: "傘",
      tools: "工具",
      mobile: "スマートフォン",
      phone: "電話",
      laptop: "ノートPC",
      wifi: "Wi-Fi",
      mail: "メール",
      train: "電車",
      bus: "バス",
      car: "車",
      taxi: "タクシー",
      bicycle: "自転車",
      "gas-station": "ガソリンスタンド",
      plane: "飛行機",
      baggage: "手荷物",
      health: "医療",
      hospital: "病院",
      medication: "薬",
      run: "ランニング",
      swim: "水泳",
      soccer: "サッカー",
      music: "音楽",
      game: "ゲーム",
      book: "本",
      education: "教育",
      ticket: "チケット",
      camera: "カメラ",
      video: "動画",
      portfolio: "ビジネスバッグ",
      calculator: "電卓",
      calendar: "カレンダー",
      star: "星",
      favorite: "ハート",
      pet: "ペット",
      cut: "はさみ",
      wallet: "財布",
      money: "現金",
      yen: "円",
      currency: "通貨",
      purchase: "カード払い",
      "piggy-bank": "貯金箱",
      "bank-vault": "金庫",
      finance: "銀行",
      receipt: "レシート",
      chart: "グラフ",
      folder: "フォルダ",
      category: "カテゴリ",
      user: "個人",
      users: "グループ",
    },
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
      `${budget}のうち${spent}を使用`,
    unitPaceElapsed: (spent: string, budget: string, elapsed: string) =>
      `${budget}のうち${spent}を使用、期間は${elapsed}経過`,
    empty: "予算計画がありません。",
    ignoredUntil: (value: string) =>
      `until: ${value}は無効な日付のため、当日のみとして扱います。`,
    ignoredUntilBefore: (value: string) =>
      `until: ${value}が取引日より前のため、当日のみとして扱います。`,
  },
  entry: {
    kind: "種別",
    kinds: {
      transaction: "取引",
      balance: "残高",
      pad: "残高調整",
      open: "開設",
      close: "閉鎖",
    },
    date: "日付",
    flag: "フラグ",
    flagNames: {
      "*": "確定",
      "!": "未確定",
      "#": "予測",
    },
    payee: "取引先",
    narration: "摘要",
    tags: "タグ",
    links: "リンク",
    account: "勘定科目",
    amount: "金額",
    currency: "通貨",
    currencies: "通貨",
    source: "補填元",
    removePosting: "この明細を削除",
    simple: {
      direction: "収支区分",
      expense: "支出",
      income: "収入",
      next: "次へ",
      equals: "計算する",
      back: "戻る",
      unset: "未選択",
      editAmount: (amount: string) => `金額を編集（${amount}）`,
      recent: "最近使用",
      all: "一覧",
      page: (page: number, pages: number) => `${page}/${pages}ページ`,
      selfAccount: (name: string) => `（${name}）`,
      leaveAccount: (path: string) => `${path}から戻る`,
      today: "今日",
      yesterday: "昨日",
      pickDate: (date: string | undefined) =>
        date === undefined ? "日付を選択" : `日付を選択（${date}）`,
      candidates: (label: string) => `${label}の候補`,
      from: "出金元",
      into: "入金先",
      detailed: "+ 詳細入力",
      simple: "- 簡易入力",
      lost: "簡易モードで失われる項目が入力されています。切り替えますか？",
      switchAnyway: "切り替える",
      keepDetailed: "キャンセル",
      backspace: "1文字削除",
      clear: "金額をクリア",
    },
    add: "仕訳を追加",
    close: "閉じる",
    file: "書き込み先",
    save: "保存",
    saving: "保存中…",
    keep: "連続入力",
    savedTo: (file) => `${file}に保存しました。`,
    duplicateFound: (count) => `重複の候補が${count}件あります。`,
    cancelSaved: "元に戻す",
    ledgerBroken:
      "台帳にパースエラーがあるため保存できません。エディタで修正してください。",
    generatedBroken: "パースエラーです。",
    balanced: "貸借一致",
    autoFill: (amount: string) => `自動補完: ${amount}`,
    imbalance: (amount: string) => `差額: ${amount}`,
    preview: "Beancountプレビュー",
    fields: {
      date: "日付",
      payee: "取引先",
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
      date_format: "有効な日付をYYYY-MM-DD形式で入力してください。",
      account_name: (roots) =>
        `${roots.join("・")}のいずれかで始めてください。各階層は小文字不可、使用できるASCII記号は「-」のみです。`,
      amount_number: "数値を入力してください。",
      currency_name: "大文字の通貨コードを入力してください（例: JPY）。",
      label_name: "半角英数字と記号（- _ / .）のみ使用できます。",
      quote_or_newline: 'ダブルクォート（"）と改行は使用できません。',
      too_few_postings: "明細は2行以上必要です。",
      too_many_blank_amounts: "金額を省略できる明細は1件のみです。",
    },
  },
  csvImport: {
    drop: "取引履歴CSVをドラッグ＆ドロップ",
    choose: "ファイルを選択",
    unreadable: "データ行がありません。",
    profile: "プロファイル",
    newProfile: "新しいプロファイル",
    editProfile: "編集",
    saveProfile: "保存",
    removeProfile: "削除",
    moveStatement: (name) => `「${name}」へ移動`,
    confirmRemoveProfile: (name) =>
      `プロファイル「${name}」を削除しますか？台帳に記録済みの仕訳は残ります。`,
    name: "名前",
    statement: "明細",
    account: "口座",
    encoding: "文字コード",
    skip: "ヘッダー前のスキップ行数",
    skipAfterHeader: "ヘッダー後のスキップ行数",
    currency: "通貨",
    writeTo: "書き込み先",
    column: "列",
    role: "割り当て",
    roles: {
      none: "-",
      date: "日付",
      description: "摘要",
      payee: "取引先",
      amount: "金額（符号付き）",
      outflow: "出金",
      inflow: "入金",
      currency: "通貨",
      balance: "残高",
      account: "対象口座",
    },
    accounts: "口座の振り分け",
    accountValue: "値",
    addAccount: "値を追加",
    removeAccount: "この値を削除",
    create: "作成",
    cancel: "キャンセル",
    needName: "プロファイル名を入力してください。",
    badName: "プロファイル名に「/」と「\\」は使用できません。",
    needAccount: "口座を選択してください。",
    needDate: "日付列を選択してください。",
    needAmount: "金額列を選択してください。",
    columns: {
      date: "日付",
      description: "摘要",
      amount: "金額",
      account: "口座",
      counter: "相手科目",
    },
    write: "入力",
    balance: "残高",
    inLedger: "登録済み",
    inForecast: "予測あり",
    hideImported: "登録済みを非表示",
    rows: (shown, total) => `${shown}/${total}行`,
    empty: "データ行がありません。",
    problems: {
      date: "日付を解析できません。",
      amount: "金額を解析できません。",
    },
    rule: "ルール",
    rules: "ルール",
    noRules:
      "ルールはありません。未設定の場合、同じ取引先の直近取引から相手科目を推測します。",
    when: "条件（AND）",
    condition: "条件",
    conditionHow: "一致条件",
    conditionValue: "値",
    fields: {
      description: "摘要",
      payee: "取引先",
      column: "列",
      amount: "金額",
      day: "日",
    },
    hows: {
      contains: "を含む",
      equals: "と等しい",
      regex: "正規表現に一致",
    },
    amountHows: {
      equals: "と等しい",
      at_least: "以上",
      at_most: "以下",
    },
    dayFrom: "開始日",
    dayTo: "終了日",
    addCondition: "条件を追加",
    removeCondition: "この条件を削除",
    matching: (count) => `${count}件一致`,
    writes: "適用内容",
    ruleAccount: "相手科目",
    emptyValue: "（空）",
    conditionText: {
      text: (field, how, value) => `${field}が「${value}」${how}`,
      amount: (how, value) => `金額が${value}${how}`,
      day: (from, to) => `${from}〜${to}日`,
    },
    ruleText: (conditions, writes) => `${conditions} → ${writes}`,
    addRule: "追加",
    removeRule: "削除",
    ignored: (count) => `imports.jsonに無効な設定が${count}件あります。`,
  },
  editor: {
    files: "ファイル",
    save: "保存",
    saving: "保存中…",
    discard: "未保存の変更を破棄しますか？",
  },
  errors: {
    none: "エラーはありません。",
    duplicates: "重複の候補",
    duplicatesHint:
      "同日・同勘定科目・同額の仕訳が重複しています。誤登録がないか確認してください。予測（#）と実績が重複している場合は、予測を削除してください。",
    openInEditor: (at: string) => `${at}をエディタで開く`,
  },
  remote: {
    byUrl: "URLを指定",
    repository: "リポジトリ",
    chooseGitHub: "GitHubリポジトリは上の「GitHub」から登録してください。",
    login: "GitHubでログイン",
    loggedIn: "GitHubにログイン済み",
    loggingIn: "GitHubにログイン中…",
    logout: "ログアウト",
    install: "アクセス可能なリポジトリを設定",
    backToGit: "Gitに戻る",
    selectRepository: "リポジトリを選択または入力（owner/name）",
    toggleRepositories: "リポジトリ一覧を開閉",
    refreshRepositories: "リポジトリ一覧を更新",
    loadingRepositories: "リポジトリ一覧を取得中…",
    noRepositories:
      "アクセス可能なリポジトリがありません。上の「アクセス可能なリポジトリを設定」から追加するか、owner/nameを直接入力してください。",
    noMatchingRepositories: "一致するリポジトリがありません。",
    repositoriesFailed: "リポジトリ一覧の取得に失敗しました。owner/nameを直接入力できます。",
    privateRepository: "非公開",
  },
  git: {
    current: "HEAD",
    restore: "復元",
    restoring: "復元中…",
    confirm: (oid, message) =>
      `${oid}「${message}」の状態に復元しますか？現在のコミットは履歴に残るため、元に戻せます。`,
    empty: "コミット履歴はありません。",
    remote: "リモートリポジトリ",
    registerRemote: "登録",
    sync: "同期",
    syncing: "同期中…",
    syncDone: "同期完了",
    pull: "プル",
    pulling: "プル中…",
    push: "プッシュ",
    pushing: "プッシュ中…",
    pushed: "リモートリポジトリにプッシュしました。",
    behind: "リモートが先に進んでいます。先にプルしてください。",
    unreachable: (reason) => `リモートリポジトリに接続できませんでした。${reason}`,
    unauthorized:
      "リモートリポジトリへのアクセスを拒否されました。ログインの期限切れか、権限不足の可能性があります。",
    noRemote: "リモートリポジトリを登録すると、他のデバイスと同期できます。",
    upToDate: "すでに最新です。",
    pulled: "リモートの変更をプルしました。",
    merged: "リモートの変更をマージしました。",
    conflicted: (paths) =>
      `${paths.join("、")}でコンフリクトが発生しました。エディタで解消して保存してください。`,
    unrelated: "共通の履歴がないためプルできません。",
    unsupported:
      "複雑な分岐のためbokiではマージできません。別の環境でマージしてから同期してください。",
    unfinishedMerge:
      "マージが進行中です。コンフリクトを解消してコミットするか、マージを中止してください。",
    fetch: "フェッチ",
    fetching: "フェッチ中…",
    fetched: "フェッチしました。",
    trackingLabel: (ahead, behind) =>
      `originより${ahead}先行、${behind}遅延`,
    mergeHeading: "マージコンフリクト",
    conflictsLeft:
      "エディタでコンフリクトを解消し、コミットしてマージを完了してください。",
    conflictsResolved:
      "コンフリクトは解消されました。コミットしてマージを完了してください。",
    abortMerge: "マージを中止",
    confirmAbort: "マージを中止して元の状態に戻しますか？",
    aborted: "マージを中止しました。",
    changesHeading: "変更",
    kind: {
      added: "追加",
      modified: "変更",
      deleted: "削除",
    },
    kindMark: { added: "A", modified: "M", deleted: "D" },
    discard: "変更を破棄",
    confirmDiscard: (path) =>
      `${path}の変更を破棄して、直前のコミットに戻しますか？`,
    discarded: "変更を破棄しました。",
    commit: "コミット",
    committed: "コミットしました。",
    nothingToCommit: "コミットする変更はありません。",
    messagePlaceholder: "コミットメッセージ",
    logHeading: "履歴",
    restored: "復元しました。",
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
    entryPoint: "エントリポイント",
    none: "（なし）",
    formatSample: "1000の表記例で指定してください（例: 1,000 / 1 000 / 1000）。",
    dateSample:
      "1987-06-24を基準に日付書式を指定してください（例: 1987/6/24、1987年6月24日）。",
    dateSampleWithYear:
      "年を省いた日付書式を1987-06-24基準で指定してください（例: 6/24、6月24日）。",
    unknownLanguage: "対応している言語はen・jaのみです。",
    notAColumn: "1〜200の整数を指定してください。",
    unknownKey: "未定義のオプションです。",
    ledgersHeading: "台帳",
    ledgersHint:
      "この端末に保存されている台帳です。削除するとデータと履歴が完全に消去されます（使用中の台帳は削除できません）。",
    open: "使用中",
    remove: "削除",
    confirmRemove: (name) =>
      `台帳「${name}」を削除しますか？データと履歴はこの端末から完全に削除され、元に戻せません。`,
  },
};

export const MESSAGES: Record<Locale, Messages> = { en, ja };

export function isLocale(value: string): value is Locale {
  return (LOCALES as readonly string[]).includes(value);
}
