import { describe, expect, it } from "vitest";

import { nameFromUrl, openLedgerRegistry } from "./ledgers";

/**
 * 台帳の登録簿。この端末にどんな台帳があり、いまどれを開いているか。
 *
 * 台帳の中身には触らない。ここに載っているのは名前と、最後に開いたときの
 * 題名の控えだけ。
 */

describe("台帳の登録簿", () => {
  it("初めて開いた端末にも、台帳が一つある", async () => {
    const registry = await openLedgerRegistry();

    const entries = await registry.list();

    expect(entries).toHaveLength(1);
    expect(await registry.current()).toBe(entries[0].id);
    registry.close();
  });

  it("足した台帳は、アプリを開き直しても残っていて、選んだものが開かれる", async () => {
    const first = await openLedgerRegistry();
    const business = await first.add("屋号の帳簿");
    await first.select(business.id);
    first.close();

    const again = await openLedgerRegistry();

    expect((await again.list()).map((entry) => entry.name)).toContain(
      "屋号の帳簿",
    );
    expect(await again.current()).toBe(business.id);
    again.close();
  });

  it("開いて題名が分かったら、一覧に出す名前をそれで覚え直す", async () => {
    const registry = await openLedgerRegistry();
    const added = await registry.add("ledger-1");

    await registry.rename(added.id, "屋号の帳簿");

    const [found] = (await registry.list()).filter(
      (entry) => entry.id === added.id,
    );
    expect(found.name).toBe("屋号の帳簿");
    registry.close();
  });

  it("消した台帳は一覧から消える", async () => {
    const registry = await openLedgerRegistry();
    const added = await registry.add("捨てる台帳");

    await registry.remove(added.id);

    expect((await registry.list()).map((entry) => entry.id)).not.toContain(
      added.id,
    );
    registry.close();
  });
});

describe("リモートの URL から仮の名前を作る", () => {
  it("リポジトリの名前を採り、.git は落とす", () => {
    expect(nameFromUrl("http://git.example/test-ledger.git")).toBe(
      "test-ledger",
    );
    expect(nameFromUrl("https://git.example/家計/2025.git/")).toBe("2025");
  });

  it("採れるものが無ければ URL のまま出す", () => {
    expect(nameFromUrl("http://git.example")).toBe("git.example");
  });
});
