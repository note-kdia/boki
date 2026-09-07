import { beforeAll, describe, expect, it } from "vitest";

import { loadRustledger, type FileMap } from "../ledger/rustledger";
import { createLedgerWorkerCore } from "../ledger/worker/ledgerWorkerCore";
import {
  collectAccounts,
  filterEntries,
  groupByDay,
  toJournalEntries,
  type EntryToggle,
  type JournalEntry,
} from "./journalEntries";

/**
 * 仕訳帳を「どう並べ、どう絞るか」の仕様。
 *
 * 台帳は実際に rustledger に通したものを使う。手で組んだ directive では
 * 並び順やフィールドの有無が本物とずれ、仕様として読めなくなるため。
 */

const LEDGER: FileMap = {
  "main.beancount": `option "operating_currency" "JPY"

2025-01-01 open Assets:Bank:Yucho   JPY
2025-01-01 open Income:Salary       JPY
2025-01-01 open Expenses:Food       JPY
2025-01-01 open Expenses:Rent       JPY

2025-01-25 * "勤務先" "1月分給与"
  Assets:Bank:Yucho   320000 JPY
  Income:Salary

2025-01-27 * "大家" "2月分家賃"
  Expenses:Rent        85000 JPY
  Assets:Bank:Yucho

2025-01-28 * "スーパー" "食料品" #groceries
  Expenses:Food         4200 JPY
  Assets:Bank:Yucho

2025-02-03 ! "コンビニ" "昼食"
  Expenses:Food          780 JPY
  Assets:Bank:Yucho

2025-02-10 balance Assets:Bank:Yucho   230020 JPY
`,
};

let entries: JournalEntry[];
let build: (files: FileMap) => JournalEntry[];

beforeAll(async () => {
  const core = createLedgerWorkerCore(await loadRustledger());
  build = (files) => {
    const response = core.handle({
      type: "build",
      files,
      entryPoint: "main.beancount",
    });
    if (response.type !== "snapshot") throw new Error("台帳を組めなかった");
    return toJournalEntries(
      response.snapshot.directives,
      response.snapshot.accountRoots,
    );
  };

  entries = build(LEDGER);
});

describe("仕訳帳に並べる", () => {
  it("取引も、口座を開いた記録も残高の確認も、新しい順に混ざって並ぶ", () => {
    expect(
      entries.map((entry) => [entry.date, entry.kind ?? entry.flag]),
    ).toEqual([
      ["2025-02-10", "balance"],
      ["2025-02-03", "!"],
      ["2025-01-28", "*"],
      ["2025-01-27", "*"],
      ["2025-01-25", "*"],
      // 同じ日付のものは台帳に書いた順の逆
      ["2025-01-01", "open"],
      ["2025-01-01", "open"],
      ["2025-01-01", "open"],
      ["2025-01-01", "open"],
    ]);
  });

  it("取引は相手先と摘要が見出しになり、posting を展開して見せられる", () => {
    const salary = entries.find((entry) => entry.date === "2025-01-25")!;

    // 支払先と摘要は別々に持つ。あいだの区切りは描くとき (CSS) に足す
    expect(salary.payee).toBe("勤務先");
    expect(salary.narration).toBe("1月分給与");
    expect(salary.title).toBe("勤務先 1月分給与");
    expect(
      salary.postings.map((posting) => [posting.account, posting.units?.number]),
    ).toEqual([
      ["Assets:Bank:Yucho", "320000"],
      // 金額を省いた posting も、確定した額つきで見える
      ["Income:Salary", "-320000"],
    ]);
  });

  it("取引でない行は、種別に応じて読める見出しになる", () => {
    const balance = entries[0];
    const open = entries.at(-1)!;

    // 金額は posting と同じ列に並べたいので、見出しではなく units に載る
    expect(balance.title).toBe("Assets:Bank:Yucho");
    expect(balance.units).toEqual([{ number: "230020", currency: "JPY" }]);
    expect(balance.postings).toEqual([]);
    expect(open.title).toBe("Assets:Bank:Yucho (JPY)");
  });

  it("台帳に出てくる口座を、絞り込みの候補として集められる", () => {
    expect(collectAccounts(entries)).toEqual([
      "Assets:Bank:Yucho",
      "Expenses:Food",
      "Expenses:Rent",
      "Income:Salary",
    ]);
  });
});

describe("仕訳帳を絞り込む", () => {
  const titles = (found: JournalEntry[]) => found.map((entry) => entry.title);

  it("条件を指定しなければ、すべての行が残る", () => {
    expect(filterEntries(entries, {})).toHaveLength(entries.length);
  });

  it("口座で絞ると、その口座に触れた行だけが残る", () => {
    expect(titles(filterEntries(entries, { account: "Expenses:Food" }))).toEqual([
      "コンビニ 昼食",
      "スーパー 食料品",
      "Expenses:Food (JPY)",
    ]);
  });

  it("親の口座で絞ると、その下の口座もまとめて残る", () => {
    expect(titles(filterEntries(entries, { account: "Expenses" }))).toEqual([
      "コンビニ 昼食",
      "スーパー 食料品",
      "大家 2月分家賃",
      "Expenses:Rent (JPY)",
      "Expenses:Food (JPY)",
    ]);
  });

  it("口座名が前方一致するだけの別口座は残らない", () => {
    expect(filterEntries(entries, { account: "Income:Sal" })).toEqual([]);
  });

  it("期間で絞ると、その両端を含む範囲だけが残る", () => {
    const january = filterEntries(entries, {
      from: "2025-01-25",
      to: "2025-01-28",
    });

    expect(titles(january)).toEqual([
      "スーパー 食料品",
      "大家 2月分家賃",
      "勤務先 1月分給与",
    ]);
  });

  it("全文検索は、相手先・摘要・口座名・タグのどれに当たっても残す", () => {
    expect(titles(filterEntries(entries, { text: "スーパー" }))).toEqual([
      "スーパー 食料品",
    ]);
    expect(titles(filterEntries(entries, { text: "#groceries" }))).toEqual([
      "スーパー 食料品",
    ]);
    expect(titles(filterEntries(entries, { text: "yucho" }))).toHaveLength(6);
  });

  it("空白で区切った語は、すべて含む行だけを残す", () => {
    expect(titles(filterEntries(entries, { text: "食料品 スーパー" }))).toEqual([
      "スーパー 食料品",
    ]);
    expect(filterEntries(entries, { text: "食料品 大家" })).toEqual([]);
  });

  it("口座と期間と全文を重ねると、すべてを満たす行だけが残る", () => {
    const found = filterEntries(entries, {
      account: "Expenses",
      from: "2025-02-01",
      text: "昼食",
    });

    expect(titles(found)).toEqual(["コンビニ 昼食"]);
  });
});

describe("取引の損益", () => {
  /** 支出と収入のほかに、口座間の振替と、通貨をまたぐ取引を含む台帳。 */
  const LEDGER_WITH_TRANSFERS: FileMap = {
    "main.beancount": `option "operating_currency" "JPY"

2025-01-01 open Assets:Bank      JPY
2025-01-01 open Assets:Cash      JPY
2025-01-01 open Assets:Broker    USD
2025-01-01 open Income:Salary    JPY
2025-01-01 open Expenses:Food    JPY
2025-01-01 open Expenses:Fee     USD

2025-01-10 * "勤務先" "1月分給与"
  Assets:Bank        320000 JPY
  Income:Salary

2025-01-11 * "スーパー" "食料品"
  Expenses:Food        4200 JPY
  Assets:Bank

2025-01-12 * "自分" "現金の引き出し"
  Assets:Cash         30000 JPY
  Assets:Bank

2025-01-13 * "証券会社" "売買手数料と昼食"
  Expenses:Fee         5.25 USD
  Expenses:Food         980 JPY
  Assets:Broker       -5.25 USD
  Assets:Bank          -980 JPY
`,
  };

  const found = (narration: string) =>
    build(LEDGER_WITH_TRANSFERS).find(
      (entry) => entry.narration === narration,
    )!;

  it("支出は流出として正の値で出る", () => {
    expect(found("食料品").units).toEqual([{ number: "4200", currency: "JPY" }]);
  });

  it("収入は流入として負の値で出る (展開した明細と符号が揃う)", () => {
    expect(found("1月分給与").units).toEqual([
      { number: "-320000", currency: "JPY" },
    ]);
  });

  it("口座間の振替は、支出も収入も動かないので金額を出さない", () => {
    // 0 と出すと、損益がゼロなのか対象外なのかが見分けられない
    expect(found("現金の引き出し").units).toEqual([]);
  });

  it("通貨をまたぐ取引は、通貨ごとに分けて出る", () => {
    expect(found("売買手数料と昼食").units).toEqual([
      { number: "5.25", currency: "USD" },
      { number: "980", currency: "JPY" },
    ]);
  });
});

describe("日付でまとめる", () => {
  const days = () =>
    groupByDay(entries).map((day) => [
      day.date,
      day.entries.length,
      day.total.map((amount) => `${amount.number} ${amount.currency}`),
    ]);

  it("同じ日付の行が一日に一つずつまとまり、その日の取引の損益が合計される", () => {
    expect(days()).toEqual([
      // 残高の表明だけの日。取引が無いので合計は出ない
      ["2025-02-10", 1, []],
      ["2025-02-03", 1, ["780 JPY"]],
      ["2025-01-28", 1, ["4200 JPY"]],
      ["2025-01-27", 1, ["85000 JPY"]],
      // 給与は流入なので負のまま。展開した明細と符号が揃う
      ["2025-01-25", 1, ["-320000 JPY"]],
      // 口座を開いた四つの記録は、一日にまとまる
      ["2025-01-01", 4, []],
    ]);
  });

  it("同じ日に何度も買えば、その日の合計として一つの数になる", () => {
    const twice = build({
      "main.beancount": `option "operating_currency" "JPY"

2026-08-01 open Assets:Cash     JPY
2026-08-01 open Expenses:Food   JPY

2026-08-02 * "supermarket" ""
  Expenses:Food          500 JPY
  Assets:Cash

2026-08-02 * "convenience store" ""
  Expenses:Food          200 JPY
  Assets:Cash

2026-08-02 balance Assets:Cash    -700 JPY
`,
    });

    const [day] = groupByDay(twice);
    // 残高の表明も同じ日に並ぶが、その額は合計に混ぜない
    expect(day.entries.map((entry) => entry.kind ?? entry.flag)).toEqual([
      "*",
      "*",
      "balance",
    ]);
    expect(day.total).toEqual([{ number: "700", currency: "JPY" }]);
  });
});

describe("種別で絞る", () => {
  /** トグルの対象になる種別を一通り含む台帳。note は対象外の例。 */
  const LEDGER_OF_EVERY_KIND: FileMap = {
    "main.beancount": `option "operating_currency" "JPY"

2025-01-01 open Assets:Bank    JPY
2025-01-01 open Expenses:Food  JPY

2025-01-10 * "スーパー" "食料品"
  Expenses:Food        4200 JPY
  Assets:Bank

2025-01-11 ! "コンビニ" "昼食"
  Expenses:Food         780 JPY
  Assets:Bank

2025-01-12 note Assets:Bank "通帳に記帳した"

2025-01-31 balance Assets:Bank  -4980 JPY

2025-02-01 close Expenses:Food
`,
  };

  /** 残った行を、種別 (取引は flag) の一覧として取り出す。 */
  const shown = (...hidden: EntryToggle[]) =>
    filterEntries(build(LEDGER_OF_EVERY_KIND), { hidden }).map(
      (entry) => entry.kind ?? entry.flag,
    );

  it("何も切らなければ、すべての種別が出る", () => {
    expect(shown()).toEqual([
      "close",
      "balance",
      "note",
      "!",
      "*",
      "open",
      "open",
    ]);
  });

  it("Open を切ると、口座を開いた記録だけが消える", () => {
    expect(shown("open")).toEqual(["close", "balance", "note", "!", "*"]);
  });

  it("Txn を切ると、確定も未確定も含めて取引が消える", () => {
    expect(shown("txn")).toEqual([
      "close",
      "balance",
      "note",
      "open",
      "open",
    ]);
  });

  it("! を切ると、未確定の取引だけが消えて確定の取引は残る", () => {
    expect(shown("pending")).toEqual([
      "close",
      "balance",
      "note",
      "*",
      "open",
      "open",
    ]);
  });

  it("* を切ると、確定の取引だけが消えて未確定の取引は残る", () => {
    expect(shown("cleared")).toEqual([
      "close",
      "balance",
      "note",
      "!",
      "open",
      "open",
    ]);
  });

  it("# を切ると、これから出ていくものだけが消える", () => {
    const withForecast: FileMap = {
      "main.beancount": `option "operating_currency" "JPY"

2025-01-01 open Assets:Bank    JPY
2025-01-01 open Expenses:Rent  JPY

2025-01-27 * "大家" "1月分家賃"
  Expenses:Rent       85000 JPY
  Assets:Bank

2025-02-01 # "大家" "2月分家賃"
  Expenses:Rent       85000 JPY
  Assets:Bank
`,
    };
    const flags = (...hidden: EntryToggle[]) =>
      filterEntries(build(withForecast), { hidden }).map(
        (entry) => entry.kind ?? entry.flag,
      );

    expect(flags()).toEqual(["#", "*", "open", "open"]);
    expect(flags("forecast")).toEqual(["*", "open", "open"]);
    // 予測も取引なので、Txn を切れば一緒に消える
    expect(flags("txn")).toEqual(["open", "open"]);
  });

  it("Balance と Close も、それぞれ切って消せる", () => {
    expect(shown("balance", "close")).toEqual(["note", "!", "*", "open", "open"]);
  });

  it("トグルの無い種別 (note など) は、何を切っても残る", () => {
    expect(shown("open", "close", "txn", "balance")).toEqual(["note"]);
  });

  it("種別のトグルは、口座や期間の絞り込みと重ねられる", () => {
    const found = filterEntries(build(LEDGER_OF_EVERY_KIND), {
      account: "Expenses:Food",
      hidden: ["open", "close"],
    });

    expect(found.map((entry) => entry.kind ?? entry.flag)).toEqual(["!", "*"]);
  });
});

describe("根の名前を変えた台帳", () => {
  const RENAMED = {
    "main.beancount": `option "name_assets" "資産"
option "name_income" "収入"
option "name_expenses" "費用"

2025-01-01 open 資産:銀行 JPY
2025-01-01 open 収入:給与 JPY
2025-01-01 open 費用:食費 JPY

2025-01-25 * "勤務先" "1月分給与"
  資産:銀行   320000 JPY
  収入:給与

2025-01-28 * "スーパー" "食料品"
  費用:食費     4200 JPY
  資産:銀行
`,
  };

  it("損益の数字は、台帳が使っている名前で数える", () => {
    const renamed = build(RENAMED);

    const salary = renamed.find((entry) => entry.title.includes("1月分給与"));
    const groceries = renamed.find((entry) => entry.title.includes("食料品"));

    // 給与は流入なので負、買い物は支出なので正
    expect(salary?.units).toEqual([{ number: "-320000", currency: "JPY" }]);
    expect(groceries?.units).toEqual([{ number: "4200", currency: "JPY" }]);
  });
});
