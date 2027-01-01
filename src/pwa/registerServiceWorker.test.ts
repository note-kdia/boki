import { renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { announceUpdate, useAvailableUpdate } from "./appUpdate";
import { CHECK_INTERVAL_MS, registerServiceWorker } from "./registerServiceWorker";

/**
 * 新しい版を見つけてから切り替わるまで。利用者が押すまで何も起きず、押した
 * タブだけがリロードされる。
 */

class FakeWorker extends EventTarget {
  state = "installing";
  readonly received: unknown[] = [];
  postMessage(message: unknown) {
    this.received.push(message);
  }
}

class FakeRegistration extends EventTarget {
  installing: FakeWorker | null = null;
  waiting: FakeWorker | null = null;
  active: FakeWorker | null = null;
  readonly update = vi.fn(() => Promise.resolve());

  /** サーバーの新しい版を見つけ、ファイルを揃え終える。 */
  findNewVersion(): FakeWorker {
    const worker = new FakeWorker();
    this.installing = worker;
    this.dispatchEvent(new Event("updatefound"));
    this.installing = null;
    this.waiting = worker;
    worker.state = "installed";
    worker.dispatchEvent(new Event("statechange"));
    return worker;
  }

  /** 待っていた版が使われ始める。 */
  activateWaiting() {
    this.active = this.waiting;
    this.waiting = null;
  }
}

class FakeContainer extends EventTarget {
  private readonly registration: FakeRegistration;
  constructor(registration: FakeRegistration) {
    super();
    this.registration = registration;
  }
  register() {
    return Promise.resolve(this.registration);
  }
}

/** アプリを開いたタブ。`installed` は、前にも開いたことのある端末か。 */
async function openTab({ installed }: { installed: boolean }) {
  const registration = new FakeRegistration();
  if (installed) registration.active = new FakeWorker();
  const container = new FakeContainer(registration);
  const reload = vi.fn();
  const clock = { now: 0 };
  await registerServiceWorker(
    container as unknown as ServiceWorkerContainer,
    reload,
    () => clock.now,
  );
  return { registration, container, reload, clock };
}

const offered = () => renderHook(() => useAvailableUpdate()).result.current;

beforeEach(() => announceUpdate(undefined));
afterEach(() => announceUpdate(undefined));

describe("新しい版を知らせる", () => {
  it("初めて開いたときは、置き換えるものが無いので知らせない", async () => {
    const { registration } = await openTab({ installed: false });
    registration.findNewVersion();
    expect(offered()).toBeUndefined();
  });

  it("押すまでは切り替えず、押すと新しい版になってからリロードする", async () => {
    const { registration, container, reload } = await openTab({ installed: true });
    const worker = registration.findNewVersion();

    const apply = offered();
    expect(apply).toBeDefined();
    expect(worker.received).toEqual([]);

    apply?.();
    expect(worker.received).toEqual(["skip-waiting"]);
    expect(reload).not.toHaveBeenCalled();

    registration.activateWaiting();
    container.dispatchEvent(new Event("controllerchange"));
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("別のタブが切り替えても、このタブは勝手にリロードしない", async () => {
    const { registration, container, reload } = await openTab({ installed: true });
    registration.findNewVersion();

    registration.activateWaiting();
    container.dispatchEvent(new Event("controllerchange"));
    expect(reload).not.toHaveBeenCalled();

    // あとからこのタブで押せば、読み直すだけで新しい版になる
    offered()?.();
    expect(reload).toHaveBeenCalledTimes(1);
  });
});

it("開いたままのアプリに戻ると、間を空けて更新を確かめる", async () => {
  const { registration, clock } = await openTab({ installed: true });
  const comeBack = () => document.dispatchEvent(new Event("visibilitychange"));

  comeBack();
  expect(registration.update).not.toHaveBeenCalled();

  clock.now = CHECK_INTERVAL_MS;
  comeBack();
  comeBack();
  expect(registration.update).toHaveBeenCalledTimes(1);
});
