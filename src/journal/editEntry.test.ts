import { beforeAll, describe, expect, it } from "vitest";

import type { PostingRow } from "../entry/entryFormState";
import { toDraft, type FormState } from "../entry/entryFormState";
import {
  loadRustledger,
  type DirectiveJson,
  type Rustledger,
  type SourceLocationJson,
} from "../ledger/rustledger";
import {
  analyzeEditable,
  editedContent,
  findEditedDirective,
  formatEditedBlock,
  formFromEntry,
  postingSourceIds,
} from "./editEntry";
import { readBlock } from "./entryText";

/**
 * 台帳にある記入をフォームで編集しても、フォームに欄の無いもの (コメントと
 * メタデータ) が元の場所に残ること。
 *
 * directive は実際に rustledger に読ませて作る。金額の補完や記入の占める行の
 * 範囲は、手で書いた directive では確かめられない。
 */

let rustledger: Rustledger;
beforeAll(async () => {
  rustledger = await loadRustledger();
});

const FILE = "main.beancount";

/** 台帳として読んだ directive を、書いてある順に返す。 */
function read(text: string): DirectiveJson[] {
  const ledger = rustledger.Ledger.fromFiles({ [FILE]: text }, FILE);
  try {
    expect(ledger.getErrors().filter(({ phase }) => phase === "parse")).toEqual(
      [],
    );
    return ledger.getDirectives();
  } finally {
    ledger.free();
  }
}

/** 一件だけ書いた台帳を、フォームで開く。 */
function open(block: string) {
  const [directive] = read(`${block}\n`);
  const entry = formFromEntry(directive, block);
  if (entry === undefined) throw new Error("フォームで編集できない記入です");
  return entry;
}

/** フォームで開き、欄を書き換えて書き戻したテキスト。 */
function edit(
  block: string,
  change: (form: FormState) => Partial<FormState> = () => ({}),
): string {
  const { form, preserved } = open(block);
  const next = { ...form, ...change(form) };
  const text = formatEditedBlock(
    toDraft(next),
    preserved,
    postingSourceIds(next),
    { currencyColumn: 40 },
  );
  // 書き戻したものは、いつも台帳として読める
  read(`${text}\n`);
  return text;
}

function canEdit(block: string): boolean {
  const [directive] = read(`${block}\n`);
  return analyzeEditable(directive, block).editable;
}

const amount = (form: FormState, index: number, value: string) =>
  form.postings.map((posting, at) =>
    at === index ? { ...posting, amount: value } : posting,
  );

const added = (account: string, value: string): PostingRow => ({
  account,
  amount: value,
  currency: "JPY",
});

describe("取引のコメントとメタデータ", () => {
  const COMMENTED = `2026-09-12 # "A;B" "箱根; 1泊" #trip ; 予約済み
  ; 宿の領収書
  until: 2026-09-14
  receipt: "scan;1.pdf" ; 控え
  Expenses:Trip                 50000 JPY  ; 宿
  ; ここから電車
  Expenses:Train                 4000 JPY ; 往復
  Assets:Bank ; 引き落とし
  ; 精算は翌月`;

  it("金額を変えても、コメントとメタデータはすべて元の場所に残る", () => {
    expect(edit(COMMENTED, (form) => ({ postings: amount(form, 0, "60000") })))
      .toBe(`2026-09-12 # "A;B" "箱根; 1泊" #trip ; 予約済み
  ; 宿の領収書
  until: 2026-09-14
  receipt: "scan;1.pdf" ; 控え
  Expenses:Trip                  60000 JPY  ; 宿
  ; ここから電車
  Expenses:Train                  4000 JPY ; 往復
  Assets:Bank ; 引き落とし
  ; 精算は翌月`);
  });

  it("文字列の中の ; は、コメントではなく支払先と摘要の一部として欄に入る", () => {
    const { form, preserved } = open(COMMENTED);

    expect(form.payee).toBe("A;B");
    expect(form.narration).toBe("箱根; 1泊");
    expect(preserved.headerComment).toBe(" ; 予約済み");
  });

  it("途中の posting を消すと、その行のコメントだけが一緒に消える", () => {
    const text = edit(COMMENTED, (form) => ({
      postings: form.postings.filter((_, index) => index !== 1),
    }));

    expect(text).not.toContain("往復");
    // 一行を占めるコメントは、次に残った posting の前に移る
    expect(text.split("\n").slice(4)).toEqual([
      "  Expenses:Trip                  50000 JPY  ; 宿",
      "  ; ここから電車",
      "  Assets:Bank ; 引き落とし",
      "  ; 精算は翌月",
    ]);
  });

  it("posting を足しても、コメントは元の posting に付いたままになる", () => {
    const text = edit(COMMENTED, (form) => ({
      postings: [
        ...form.postings.slice(0, 3),
        added("Expenses:Food", "3000"),
      ],
    }));

    expect(text.split("\n").slice(-3)).toEqual([
      "  Assets:Bank ; 引き落とし",
      "  Expenses:Food                   3000 JPY",
      "  ; 精算は翌月",
    ]);
  });

  it("元の posting をすべて書き直しても、until は取引に付いたままになる", () => {
    const text = edit(COMMENTED, () => ({
      postings: [added("Expenses:Food", "3000"), added("Assets:Cash", "-3000")],
    }));

    const [directive] = read(`${text}\n`);
    expect(directive.meta).toMatchObject({ until: "2026-09-14" });
    expect(text).toContain("; ここから電車");
    expect(text).toContain("; 精算は翌月");
  });

  it("記入のあとの空行と字下げの無いコメントも残る", () => {
    const text = `2026-09-12 * "昼食"
  Expenses:Food                    800 JPY
  Assets:Bank
; 9月の締め`;

    expect(edit(text, (form) => ({ postings: amount(form, 0, "900") }))).toBe(
      text.replace("800", "900"),
    );
  });

  it("タグだけの続きの行は欄に入り、その行のコメントは残る", () => {
    const text = edit(`2026-09-12 * "昼食"
  #lunch ^r1 ; 経費
  Expenses:Food                    800 JPY
  Assets:Bank`);

    expect(text.split("\n").slice(0, 2)).toEqual([
      '2026-09-12 * "昼食" #lunch ^r1',
      " ; 経費",
    ]);
  });
});

describe("金額を省いた posting", () => {
  it("台帳が補った金額ではなく、空欄で開く", () => {
    const { form, preserved } = open(`2026-09-12 * "昼食"
  Expenses:Food   800 JPY
  Assets:Bank ; 残り`);

    expect(form.postings[1]).toEqual({
      account: "Assets:Bank",
      amount: "",
      currency: "",
      sourceIndex: 1,
    });
    expect([...preserved.elidedPostings]).toEqual([1]);
  });

  it("複数の通貨を一行で補う取引も、書いてあるとおり三行で開く", () => {
    const { form } = open(`2026-09-12 * "両替"
  Assets:Cash     100 USD
  Assets:Wallet   200 EUR
  Equity:Exchange ; 差額`);

    expect(form.postings.map(({ account, amount }) => [account, amount])).toEqual(
      [
        ["Assets:Cash", "100"],
        ["Assets:Wallet", "200"],
        ["Equity:Exchange", ""],
        ["", ""],
      ],
    );
  });

  it("補う額が無く台帳に現れない posting も、消えずに残る", () => {
    const text = `2026-09-12 * "昼食"
  Expenses:Food                    800 JPY
  Assets:Bank                     -800 JPY
  Expenses:Tip ; 無し`;

    expect(edit(text)).toBe(text);
  });
});

describe("取引の記号", () => {
  it.each(["*", "!", "#"])("%s は、別の記号に変わらず書き戻る", (flag) => {
    const text = `2026-09-12 ${flag} "昼食"
  Expenses:Food                    800 JPY
  Assets:Bank`;

    expect(edit(text)).toBe(text);
  });
});

describe("一行で終わる directive", () => {
  it.each([
    [
      "口座を開く",
      `2026-01-01 open Assets:Bank JPY,USD "STRICT" ; 給与振込
  ; 支店は本店
  receipt: "a;b"`,
    ],
    [
      "口座を閉じる",
      `2026-01-01 close Assets:Bank  ; 解約
  ; 手続き済み`,
    ],
    [
      "残高調整",
      `2026-01-01 pad Assets:Bank Equity:Opening ; 初期残高
  note: "手元の通帳"`,
    ],
    [
      "残高の確認",
      `2026-01-01 balance Assets:Bank 1000 ~ 5 JPY ; 通帳
  ; 端数は無視`,
    ],
  ])("%sでは、日付を変えてもほかの部分は変わらない", (_, text) => {
    expect(edit(text, () => ({ date: "2026-02-03" }))).toBe(
      text.replace("2026-01-01", "2026-02-03"),
    );
  });
});

describe("フォームで編集できない記入", () => {
  it.each([
    ["原価", `  Assets:Stock  1 ACME {100 JPY}\n  Assets:Bank`],
    ["価格", `  Assets:Cash  1 USD @ 150 JPY\n  Assets:Bank`],
    ["posting の記号", `  ! Assets:Cash  1 JPY\n  Assets:Bank`],
    ["posting のメタデータ", `  Assets:Cash  1 JPY\n    memo: "x"\n  Assets:Bank`],
  ])("%sのある取引", (_, postings) => {
    expect(canEdit(`2026-01-01 * "x"\n${postings}`)).toBe(false);
  });

  it("フォームに無い記号の取引", () => {
    expect(
      canEdit(`2026-01-01 P "x"\n  Assets:Cash  1 JPY\n  Assets:Bank`),
    ).toBe(false);
  });

  it("エスケープや改行を含む摘要は、欄に写すと壊れるので編集できない", () => {
    const body = "\n  Assets:Cash  1 JPY\n  Assets:Bank";
    expect(canEdit(`2026-01-01 * "a \\"b\\" c"${body}`)).toBe(false);
    expect(canEdit(`2026-01-01 * "a\nb"${body}`)).toBe(false);
  });

  it.each([
    `2026-01-01 price USD 150 JPY`,
    `2026-01-01 note Assets:Bank "x"`,
    `2026-01-01 document Assets:Bank "a.pdf"`,
    `2026-01-01 event "location" "Tokyo"`,
    `2026-01-01 commodity JPY`,
    `2026-01-01 custom "boki-option" "language" "ja"`,
    `2026-01-01 query "q" "SELECT account"`,
  ])("フォームに種別の無い %s", (text) => {
    expect(canEdit(text)).toBe(false);
  });
});

describe("書き換えたかどうか", () => {
  it("値を元に戻せば書き換えていないことになり、行を足せば書き換えたことになる", () => {
    const { form } = open(`2026-09-12 * "昼食"
  Expenses:Food   800 JPY
  Assets:Bank`);
    const before = editedContent(form);
    const changed = { ...form, postings: amount(form, 0, "900") };

    expect(editedContent(changed)).not.toBe(before);
    expect(
      editedContent({ ...changed, postings: amount(changed, 0, "800") }),
    ).toBe(before);
  });
});

describe("書き換えたテキストから記入を見つける", () => {
  const LEDGER = `2026-01-01 open Assets:Bank

2026-01-02 * "昼食"
  Expenses:Food   800 JPY
  Assets:Bank

2026-01-03 close Assets:Bank
`;
  const at = (line: number, end_line: number): SourceLocationJson => ({
    file: FILE,
    line,
    end_line,
  });
  const find = (line: number, end: number) =>
    findEditedDirective(
      read(LEDGER),
      at(line, end),
      readBlock(LEDGER, at(line, end)),
    );

  it("ちょうど一件なら、その directive を返す", () => {
    expect(find(3, 5)?.date).toBe("2026-01-02");
  });

  it.each([
    ["二件ある", 1, 5],
    ["一件も無い", 2, 2],
    ["手前に別の行がある", 2, 5],
    ["記入の途中で切れている", 3, 4],
  ])("%sときは返さない", (_, line, end) => {
    expect(find(line, end)).toBeUndefined();
  });
});
