import { beforeAll, describe, expect, it } from "vitest";

import { loadRustledger, type DirectiveJson, type FileMap } from "./rustledger";
import { createLedgerWorkerCore } from "./worker/ledgerWorkerCore";
import { DEFAULT_RAY_OPTIONS, readRayOptions } from "./rayOptions";

/**
 * ray の設定を台帳のテキストから読む仕様。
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
    const { options } = readRayOptions(
      build('2026-09-01 custom "ray-option" "commodity_format" "1,000"\n'),
    );

    expect(options.commodityFormat).toBe("1,000");
    expect(options.thousandsSeparator).toBe(",");
  });

  it("何も書かなければ既定のまま (桁区切りなし)", () => {
    const { options, rows } = readRayOptions(build('option "title" "家計簿"\n'));

    expect(options).toEqual(DEFAULT_RAY_OPTIONS);
    expect(rows).toEqual([
      { key: "commodity_format", value: "1000", status: "default" },
      { key: "language", value: "en", status: "default" },
    ]);
  });

  it("空白区切りやアポストロフィの見本も、そのまま区切り文字になる", () => {
    const space = readRayOptions(
      build('2026-09-01 custom "ray-option" "commodity_format" "1 000"\n'),
    );
    expect(space.options.thousandsSeparator).toBe(" ");

    const quote = readRayOptions(
      build("2026-09-01 custom \"ray-option\" \"commodity_format\" \"1'000\"\n"),
    );
    expect(quote.options.thousandsSeparator).toBe("'");
  });

  it("同じ設定を書き直したら、後に書いたほうが効く", () => {
    const { options } = readRayOptions(
      build(`2026-01-01 custom "ray-option" "commodity_format" "1 000"

2026-09-01 custom "ray-option" "commodity_format" "1,000"
`),
    );

    expect(options.thousandsSeparator).toBe(",");
  });
});

describe("読めない設定の扱い", () => {
  it("見本として読めない値は無視され、既定のまま動く", () => {
    const { options, rows } = readRayOptions(
      build('2026-09-01 custom "ray-option" "commodity_format" "カンマ区切り"\n'),
    );

    expect(options).toEqual(DEFAULT_RAY_OPTIONS);
    expect(rows).toMatchObject([
      { key: "commodity_format", value: "カンマ区切り", status: "ignored" },
      { key: "language", status: "default" },
    ]);
    // 直し方は画面側で訳せるよう、理由を符号で返す
    expect(rows[0].reason).toBe("format_sample");
  });

  it("ray が知らないキーは、無視したことが分かる形で残る", () => {
    const { rows } = readRayOptions(
      build('2026-09-01 custom "ray-option" "sidebar_width" "20rem"\n'),
    );

    expect(rows).toMatchObject([
      { key: "commodity_format", status: "default" },
      { key: "language", status: "default" },
      { key: "sidebar_width", value: "20rem", status: "ignored" },
    ]);
    expect(rows[2].reason).toBe("unknown_key");
  });

  it("表示の言語も台帳から決まり、既定は英語", () => {
    expect(readRayOptions(build('option "title" "x"\n')).options.language).toBe(
      "en",
    );

    const { options } = readRayOptions(
      build('2026-09-01 custom "ray-option" "language" "ja"\n'),
    );
    expect(options.language).toBe("ja");
  });

  it("話せない言語を書かれたら、既定のまま動く", () => {
    const { options, rows } = readRayOptions(
      build('2026-09-01 custom "ray-option" "language" "fr"\n'),
    );

    expect(options.language).toBe("en");
    expect(rows).toMatchObject([
      { key: "commodity_format", status: "default" },
      { key: "language", value: "fr", status: "ignored", reason: "unknown_language" },
    ]);
  });

  it("ray-option でない custom directive は設定として読まない", () => {
    const { rows } = readRayOptions(
      build('2026-09-01 custom "budget" "Expenses:Food" 30000 JPY\n'),
    );

    expect(rows).toEqual([
      { key: "commodity_format", value: "1000", status: "default" },
      { key: "language", value: "en", status: "default" },
    ]);
  });
});
