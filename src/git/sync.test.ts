import { describe, expect, it, vi } from "vitest";

import { settledSync, sync } from "./sync";

/**
 * 手元と送り先を揃える一連。取り込んでから送る。
 */

describe("取り込んでから送る", () => {
  it("取り込めたら、続けて送る", async () => {
    const push = vi.fn().mockResolvedValue({ status: "pushed", oid: "0123456" });
    const outcome = await sync({
      pull: () => Promise.resolve({ status: "fast-forwarded", oid: "abcdef0" }),
      push,
    });

    expect(outcome.push).toEqual({ status: "pushed", oid: "0123456" });
    expect(settledSync(outcome)).toBe(true);
  });

  it("送るものが無くても、取り込んだうえで送りにいく (相手が知っている)", async () => {
    const push = vi.fn().mockResolvedValue({ status: "pushed", oid: "0123456" });
    await sync({ pull: () => Promise.resolve({ status: "up-to-date" }), push });

    expect(push).toHaveBeenCalled();
  });

  it("競合したら送らない。まず直すものなので", async () => {
    const push = vi.fn();
    const outcome = await sync({
      pull: () =>
        Promise.resolve({ status: "conflicted", paths: ["main.beancount"] }),
      push,
    });

    expect(push).not.toHaveBeenCalled();
    expect(outcome).toEqual({
      pull: { status: "conflicted", paths: ["main.beancount"] },
    });
    expect(settledSync(outcome)).toBe(false);
  });

  it("届かなければ送らない。送るほうも届かないので", async () => {
    const push = vi.fn();
    const outcome = await sync({
      pull: () => Promise.resolve({ status: "unreachable", reason: "offline" }),
      push,
    });

    expect(push).not.toHaveBeenCalled();
    expect(outcome.push).toBeUndefined();
  });

  it("送るところで断られたら、済んでいない", async () => {
    const outcome = await sync({
      pull: () => Promise.resolve({ status: "up-to-date" }),
      push: () => Promise.resolve({ status: "rejected" }),
    });

    expect(settledSync(outcome)).toBe(false);
  });
});
