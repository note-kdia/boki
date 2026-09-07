import { beforeAll, describe, expect, it } from "vitest";

import { loadRustledger, type DirectiveJson, type FileMap } from "./rustledger";
import { createLedgerWorkerCore } from "./worker/ledgerWorkerCore";
import { DEFAULT_BOKI_OPTIONS, readBokiOptions } from "./bokiOptions";
import { showDate } from "./dateFormat";

/**
 * boki の設定を台帳のテキストから読む仕様。
 *
 * 設定は利用者が手で書くので、書き損じても台帳の誤りにはしない。読めたものを
 * 効かせ、読めなかったものは無視した記録として見せる、という切り分けが中心。
 */

let build: (main: string) => DirectiveJson[];

beforeAll(async () => {
  const core = createLedgerWorkerCore(await loadRustledger());
  build = (main) => {
    const files: FileMap = { "main.beancount": main };
    const response = core.handle({
      type: "build",
      files,
      entryPoint: "main.beancount",
    });
    if (response.type !== "snapshot") throw new Error("台帳を組めなかった");
    return response.snapshot.directives;
  };
});

describe("台帳に書いた設定を読む", () => {
  it("custom directive に書いた設定が効く", () => {
    const { options } = readBokiOptions(
      build('2026-09-01 custom "boki-option" "commodity_format" "1,000"\n'),
    );

    expect(options.commodityFormat).toBe("1,000");
    expect(options.thousandsSeparator).toBe(",");
  });

  it("何も書かなければ既定のまま (桁区切りなし)", () => {
    const { options, rows } = readBokiOptions(build('option "title" "家計簿"\n'));

    expect(options).toEqual(DEFAULT_BOKI_OPTIONS);
    expect(rows).toEqual([
      { key: "commodity_format", value: "1000", status: "default" },
      { key: "date_format", value: "1987-06-24", status: "default" },
      { key: "date_format_this_year", value: "", status: "default" },
      { key: "language", value: "en", status: "default" },
      { key: "default_file", value: "", status: "default" },
      { key: "currency_column", value: "38", status: "default" },
      { key: "import_tag", value: "imported", status: "default" },
    ]);
  });

  it("空白区切りやアポストロフィの見本も、そのまま区切り文字になる", () => {
    const space = readBokiOptions(
      build('2026-09-01 custom "boki-option" "commodity_format" "1 000"\n'),
    );
    expect(space.options.thousandsSeparator).toBe(" ");

    const quote = readBokiOptions(
      build("2026-09-01 custom \"boki-option\" \"commodity_format\" \"1'000\"\n"),
    );
    expect(quote.options.thousandsSeparator).toBe("'");
  });

  it("同じ設定を書き直したら、後に書いたほうが効く", () => {
    const { options } = readBokiOptions(
      build(`2026-01-01 custom "boki-option" "commodity_format" "1 000"

2026-09-01 custom "boki-option" "commodity_format" "1,000"
`),
    );

    expect(options.thousandsSeparator).toBe(",");
  });
});

describe("読めない設定の扱い", () => {
  it("見本として読めない値は無視され、既定のまま動く", () => {
    const { options, rows } = readBokiOptions(
      build('2026-09-01 custom "boki-option" "commodity_format" "カンマ区切り"\n'),
    );

    expect(options).toEqual(DEFAULT_BOKI_OPTIONS);
    expect(rows).toMatchObject([
      { key: "commodity_format", value: "カンマ区切り", status: "ignored" },
      { key: "date_format", status: "default" },
      { key: "date_format_this_year", status: "default" },
      { key: "language", status: "default" },
      { key: "default_file", status: "default" },
      { key: "currency_column", status: "default" },
      { key: "import_tag", status: "default" },
    ]);
    // 直し方は画面側で訳せるよう、理由を符号で返す
    expect(rows[0].reason).toBe("format_sample");
  });

  it("boki が知らないキーは、無視したことが分かる形で残る", () => {
    const { rows } = readBokiOptions(
      build('2026-09-01 custom "boki-option" "sidebar_width" "20rem"\n'),
    );

    expect(rows).toMatchObject([
      { key: "commodity_format", status: "default" },
      { key: "date_format", status: "default" },
      { key: "date_format_this_year", status: "default" },
      { key: "language", status: "default" },
      { key: "default_file", status: "default" },
      { key: "currency_column", status: "default" },
      { key: "import_tag", status: "default" },
      { key: "sidebar_width", value: "20rem", status: "ignored" },
    ]);
    expect(rows.at(-1)?.reason).toBe("unknown_key");
  });

  it("表示の言語も台帳から決まり、既定は英語", () => {
    expect(readBokiOptions(build('option "title" "x"\n')).options.language).toBe(
      "en",
    );

    const { options } = readBokiOptions(
      build('2026-09-01 custom "boki-option" "language" "ja"\n'),
    );
    expect(options.language).toBe("ja");
  });

  it("話せない言語を書かれたら、既定のまま動く", () => {
    const { options, rows } = readBokiOptions(
      build('2026-09-01 custom "boki-option" "language" "fr"\n'),
    );

    expect(options.language).toBe("en");
    expect(rows).toMatchObject([
      { key: "commodity_format", status: "default" },
      { key: "date_format", status: "default" },
      { key: "date_format_this_year", status: "default" },
      { key: "language", value: "fr", status: "ignored", reason: "unknown_language" },
      { key: "default_file", status: "default" },
      { key: "currency_column", status: "default" },
      { key: "import_tag", status: "default" },
    ]);
  });

  it("boki-option でない custom directive は設定として読まない", () => {
    const { rows } = readBokiOptions(
      build('2026-09-01 custom "budget" "Expenses:Food" 30000 JPY\n'),
    );

    expect(rows).toEqual([
      { key: "commodity_format", value: "1000", status: "default" },
      { key: "date_format", value: "1987-06-24", status: "default" },
      { key: "date_format_this_year", value: "", status: "default" },
      { key: "language", value: "en", status: "default" },
      { key: "default_file", value: "", status: "default" },
      { key: "currency_column", value: "38", status: "default" },
      { key: "import_tag", value: "imported", status: "default" },
    ]);
  });
});

describe("posting 行を揃える桁", () => {
  it("currency_column に書いた桁が効く", () => {
    const { options } = readBokiOptions(
      build('2026-09-01 custom "boki-option" "currency_column" "50"\n'),
    );

    expect(options.currencyColumn).toBe(50);
  });

  it("書かなければ 38 桁目", () => {
    expect(readBokiOptions(build("")).options.currencyColumn).toBe(38);
  });

  it("桁として読めない値は無視され、既定のまま動く", () => {
    for (const written of ["0", "-3", "61px", "6100000000"]) {
      const { options, rows } = readBokiOptions(
        build(`2026-09-01 custom "boki-option" "currency_column" "${written}"\n`),
      );

      expect(options.currencyColumn).toBe(38);
      expect(rows.find((row) => row.key === "currency_column")).toEqual({
        key: "currency_column",
        value: written,
        status: "ignored",
        reason: "not_a_column",
      });
    }
  });
});

describe("取り込んだ取引に付けるタグ", () => {
  const tagOf = (written: string) =>
    readBokiOptions(build(`2026-09-01 custom "boki-option" "import_tag" "${written}"\n`));

  it("書いた名前が効く", () => {
    expect(tagOf("csv").options.importTag).toBe("csv");
  });

  it("`#` を書き添えても、タグの名前だけを採る", () => {
    // 台帳では `#imported` と書くので、そのまま写す人がいる
    expect(tagOf("#csv").options.importTag).toBe("csv");
  });

  it("書かなければ imported", () => {
    expect(readBokiOptions(build("")).options.importTag).toBe("imported");
  });

  it("beancount が受けない綴りは無視され、既定のまま動く", () => {
    // 非 ASCII のタグはパースエラー (P0012) になる。設定のせいで台帳が
    // 壊れることのないように、既定に落として無視したことを出す
    const { options, rows } = tagOf("日用品");

    expect(options.importTag).toBe("imported");
    expect(rows.find((row) => row.key === "import_tag")).toEqual({
      key: "import_tag",
      value: "日用品",
      status: "ignored",
      reason: "not_a_label",
    });
  });
});

describe("日付の書き方", () => {
  const dates = (main: string) => readBokiOptions(build(main)).options;

  it("date_format に書いた見本のとおりに、日付が出る", () => {
    const { dates: formats } = dates(
      '2026-09-01 custom "boki-option" "date_format" "1987/6/24"\n',
    );

    expect(showDate("2026-01-05", formats, 2026)).toBe("2026/1/5");
  });

  it("date_format_this_year を書くと、今年の日付だけ年が省ける", () => {
    const { dates: formats } = dates(
      `2026-09-01 custom "boki-option" "date_format" "1987/06/24"
2026-09-01 custom "boki-option" "date_format_this_year" "06/24"
`,
    );

    expect(showDate("2026-01-05", formats, 2026)).toBe("01/05");
    expect(showDate("2025-12-31", formats, 2026)).toBe("2025/12/31");
  });

  it("何も書かなければ、台帳のテキストと同じ ISO のまま", () => {
    expect(showDate("2026-01-05", dates("").dates, 2026)).toBe("2026-01-05");
  });

  it("読めない見本は無視され、既定のまま動く", () => {
    const { options, rows } = readBokiOptions(
      build('2026-09-01 custom "boki-option" "date_format" "YYYY/MM/DD"\n'),
    );

    expect(showDate("2026-01-05", options.dates, 2026)).toBe("2026-01-05");
    expect(rows.find((row) => row.key === "date_format")).toEqual({
      key: "date_format",
      value: "YYYY/MM/DD",
      status: "ignored",
      reason: "date_sample",
    });
  });

  it("年の入った見本を今年の形に書かれたら、無視して年を省かない", () => {
    const { options, rows } = readBokiOptions(
      build(
        '2026-09-01 custom "boki-option" "date_format_this_year" "1987/06/24"\n',
      ),
    );

    expect(showDate("2026-01-05", options.dates, 2026)).toBe("2026-01-05");
    expect(rows.find((row) => row.key === "date_format_this_year")).toEqual({
      key: "date_format_this_year",
      value: "1987/06/24",
      status: "ignored",
      reason: "date_sample_with_year",
    });
  });
});

describe("新しい記入の書き込み先", () => {
  it("default_file に書いたファイルが書き込み先になる", () => {
    const { options } = readBokiOptions(
      build('2026-09-01 custom "boki-option" "default_file" "2025.beancount"\n'),
    );

    expect(options.defaultFile).toBe("2025.beancount");
  });

  it("書かなければ空のまま (書き込み先を選ぶ側が入口に落とす)", () => {
    expect(readBokiOptions(build("")).options.defaultFile).toBe("");
  });
});
