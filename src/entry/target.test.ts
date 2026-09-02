import { describe, expect, it } from "vitest";

import { chooseTarget } from "./target";

/**
 * 記入の書き込み先を決める仕様。
 *
 * 台帳に書いた `default_file` を既定にし、その場で選べば選んだほうが勝つ。
 * どちらも台帳のファイルを指していないときは、黙って入口ファイルに落とす
 * (書けないという行き止まりを作らない)。
 */

const files = ["main.beancount", "accounts.beancount", "2025.beancount"];

describe("書き込み先を決める", () => {
  it("何も指定が無ければ入口ファイルに書く", () => {
    expect(
      chooseTarget(files, { defaultFile: "", entryPoint: "main.beancount" }),
    ).toBe("main.beancount");
  });

  it("台帳に default_file が書いてあれば、そちらに書く", () => {
    expect(
      chooseTarget(files, {
        defaultFile: "2025.beancount",
        entryPoint: "main.beancount",
      }),
    ).toBe("2025.beancount");
  });

  it("その場で選んだファイルは default_file より優先される", () => {
    expect(
      chooseTarget(files, {
        chosen: "accounts.beancount",
        defaultFile: "2025.beancount",
        entryPoint: "main.beancount",
      }),
    ).toBe("accounts.beancount");
  });
});

describe("指定が台帳に届かないとき", () => {
  it("default_file が台帳に無いファイルなら、入口ファイルに落とす", () => {
    expect(
      chooseTarget(files, {
        defaultFile: "2024.beancount",
        entryPoint: "main.beancount",
      }),
    ).toBe("main.beancount");
  });

  it("入口ファイルまで当たらなければ、台帳の先頭のファイルに書く", () => {
    expect(
      chooseTarget(["ledger.beancount"], {
        defaultFile: "",
        entryPoint: "main.beancount",
      }),
    ).toBe("ledger.beancount");
  });
});
