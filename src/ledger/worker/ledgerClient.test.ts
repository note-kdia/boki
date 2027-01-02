import { describe, expect, it } from "vitest";

import { loadRustledger } from "../rustledger";
import { SAMPLE_ENTRY_POINT, SAMPLE_LEDGER } from "../../storage/sampleLedger";
import {
  createLedgerClient,
  type LedgerClient,
  type LedgerTransport,
} from "./ledgerClient";
import { createLedgerWorkerCore } from "./ledgerWorkerCore";
import type { LedgerResponseEnvelope } from "./protocol";

/**
 * UI から台帳を読むときの振る舞いを、worker 越しの経路で確かめる。
 *
 * 台帳そのものの誤り (パースエラー・検証エラー) は、編集中には当たり前に
 * 起きるので例外にせず結果として返す。要求そのものが処理できないときだけ
 * 例外にする、という切り分けが仕様の中心。
 */

/**
 * core をメッセージ経路につなぐ。実際の Worker と同じく応答は非同期に届き、
 * `deliver` を差し替えれば届く順序も変えられる。
 */
function connectToCore(
  core: ReturnType<typeof createLedgerWorkerCore>,
  deliver: (send: () => void) => void = queueMicrotask,
): LedgerTransport {
  let listener: ((envelope: LedgerResponseEnvelope) => void) | undefined;
  return {
    postMessage({ id, request }) {
      const response = core.handle(request);
      deliver(() => listener?.({ id, response }));
    },
    onMessage(next) {
      listener = next;
    },
    terminate() {
      listener = undefined;
    },
  };
}

async function connectedClient(
  deliver?: (send: () => void) => void,
): Promise<LedgerClient> {
  const rustledger = await loadRustledger();
  return createLedgerClient(
    connectToCore(createLedgerWorkerCore(rustledger), deliver),
  );
}

describe("台帳を読み込む", () => {
  it("一度の要求で、仕訳帳を描くのに必要なものが揃って返る", async () => {
    const client = await connectedClient();

    const snapshot = await client.build(SAMPLE_LEDGER, SAMPLE_ENTRY_POINT);

    expect(snapshot.entryPoint).toBe(SAMPLE_ENTRY_POINT);
    expect(snapshot.errors).toEqual([]);
    expect(snapshot.options.title).toBe("家計簿");
    expect(
      snapshot.directives.filter((d) => d.type === "transaction"),
    ).toHaveLength(3);
  });

  it("編集途中で壊れた台帳も、例外ではなく誤りの一覧として返る", async () => {
    const client = await connectedClient();

    const snapshot = await client.build(
      {
        "main.beancount": `2025-01-01 open Assets:Bank:Yucho JPY
2025-01-01 open Expenses:Food JPY

2025-01-28 * "スーパー" "食料品"
  Expenses:Food         4200 JPY
  Assets:Bank:Yucho    -4000 JPY
`,
      },
      "main.beancount",
    );

    // 仕訳自体は取り出せるので、誤りを表示しつつ仕訳帳を描ける
    expect(snapshot.directives.filter((d) => d.type === "transaction")).toHaveLength(1);
    expect(snapshot.errors).toMatchObject([
      { phase: "validate", file: "main.beancount", line: 4 },
    ]);
  });

  it("読み込み直すと、前の台帳ではなく新しい台帳が返る", async () => {
    const client = await connectedClient();
    await client.build(SAMPLE_LEDGER, SAMPLE_ENTRY_POINT);

    const snapshot = await client.build(
      { "main.beancount": 'option "title" "別の帳簿"\n' },
      "main.beancount",
    );

    expect(snapshot.options.title).toBe("別の帳簿");
    expect(snapshot.directives).toEqual([]);
  });

  it("入口ファイルが台帳に無いときは、その旨を伝えて失敗する", async () => {
    const client = await connectedClient();

    await expect(
      client.build(SAMPLE_LEDGER, "missing.beancount"),
    ).rejects.toThrow("missing.beancount");
  });
});

describe("読み込んだ台帳に問い合わせる", () => {
  it("BQL で口座ごとの残高を集計できる", async () => {
    const client = await connectedClient();
    await client.build(SAMPLE_LEDGER, SAMPLE_ENTRY_POINT);

    const result = await client.query(
      'SELECT account, SUM(position) AS total WHERE account = "Assets:Bank:Yucho" GROUP BY account',
    );

    expect(result.errors).toEqual([]);
    expect(result.rows).toMatchObject([
      [
        "Assets:Bank:Yucho",
        { positions: [{ units: { number: "230800", currency: "JPY" } }] },
      ],
    ]);
  });

  it("書きかけのテキストを見ても、読み込んである台帳は変わらない", async () => {
    const client = await connectedClient();
    await client.build(SAMPLE_LEDGER, SAMPLE_ENTRY_POINT);

    // 残高の表明と合わない金額に書き換えたテキストを、保存せずに見てもらう
    const draft = {
      ...SAMPLE_LEDGER,
      [SAMPLE_ENTRY_POINT]: SAMPLE_LEDGER[SAMPLE_ENTRY_POINT].replace(
        "4200 JPY",
        "5300 JPY",
      ),
    };
    const errors = await client.check(draft, SAMPLE_ENTRY_POINT);
    expect(errors).toHaveLength(1);

    // 集計は保存済みの台帳のままで、書きかけの金額は混ざらない
    const balances = await client.query(
      'SELECT account, SUM(position) AS total WHERE account = "Assets:Bank:Yucho" GROUP BY account',
    );
    expect(balances.rows).toMatchObject([
      [
        "Assets:Bank:Yucho",
        { positions: [{ units: { number: "230800", currency: "JPY" } }] },
      ],
    ]);
  });

  it("書きかけのテキストの記入を読み直しても、読み込んである台帳は変わらない", async () => {
    const client = await connectedClient();
    await client.build(SAMPLE_LEDGER, SAMPLE_ENTRY_POINT);

    const draft = {
      ...SAMPLE_LEDGER,
      [SAMPLE_ENTRY_POINT]: `${SAMPLE_LEDGER[SAMPLE_ENTRY_POINT]}
2025-03-01 * "書きかけの昼食"
  Expenses:Food   900 JPY
  Assets:Bank:Yucho
`,
    };
    const parsed = await client.parse(draft, SAMPLE_ENTRY_POINT);
    expect(parsed.directives).toContainEqual(
      expect.objectContaining({ narration: "書きかけの昼食" }),
    );
    expect(parsed.errors).toEqual([]);

    const saved = await client.query(
      'SELECT narration WHERE narration = "書きかけの昼食"',
    );
    expect(saved.rows).toEqual([]);
  });

  it("台帳を読む前に問い合わせると、理由の分かる失敗になる", async () => {
    const client = await connectedClient();

    await expect(client.balances()).rejects.toThrow(
      "The ledger is not loaded yet",
    );
  });
});

describe("パース結果のキャッシュ", () => {
  /**
   * キャッシュを確かめるための台帳。
   *
   * サンプル家計簿は boki の設定 (custom directive) を含んでいて、rustledger
   * 0.22.0 では custom directive のある台帳をキャッシュから復元できない。
   * キャッシュそのものの振る舞いは、その影響を受けない台帳で確かめる。
   */
  const CACHEABLE_LEDGER = {
    "main.beancount": `option "title" "家計簿"

2025-01-01 open Assets:Bank:Yucho JPY
2025-01-01 open Expenses:Food     JPY

2025-01-28 * "スーパー" "食料品"
  Expenses:Food         4200 JPY
  Assets:Bank:Yucho
`,
  };

  it("テキストが変わっていなければ、パースを省いても同じ台帳が返る", async () => {
    const client = await connectedClient();

    const first = await client.build(CACHEABLE_LEDGER, "main.beancount");
    expect(first.source).toBe("parsed");

    // 次の起動: 保存しておいたキャッシュを渡して読み直す
    const reopened = await connectedClient();
    const second = await reopened.build(
      CACHEABLE_LEDGER,
      "main.beancount",
      first.cache,
    );

    expect(second.source).toBe("cache");
    expect(second.directives).toEqual(first.directives);
    expect(second.errors).toEqual(first.errors);
    expect(second.options).toEqual(first.options);
  });

  it("台帳を編集したら、キャッシュを渡されても組み直す", async () => {
    const client = await connectedClient();
    const before = await client.build(SAMPLE_LEDGER, SAMPLE_ENTRY_POINT);

    const edited = {
      ...SAMPLE_LEDGER,
      "main.beancount": SAMPLE_LEDGER["main.beancount"].replace(
        "4200 JPY",
        "5300 JPY",
      ),
    };
    const after = await client.build(edited, SAMPLE_ENTRY_POINT, before.cache);

    expect(after.source).toBe("parsed");
    expect(after.cache.hash).not.toBe(before.cache.hash);
    // 編集で balance 検証と合わなくなったことに気づける
    expect(after.errors).not.toEqual([]);
  });

  it("custom directive のある台帳は、キャッシュがあっても組み直す", async () => {
    // rustledger 0.22.0 は custom directive を含む台帳を復元できない
    // (serialize は通り、fromCache が失敗する)。boki の設定は custom directive
    // なので、設定を書いた台帳はキャッシュが効かず毎回パースされる。
    // 台帳はテキストから作り直せるので、遅くなるだけで壊れはしない。
    const client = await connectedClient();
    const first = await client.build(SAMPLE_LEDGER, SAMPLE_ENTRY_POINT);

    const reopened = await connectedClient();
    const second = await reopened.build(
      SAMPLE_LEDGER,
      SAMPLE_ENTRY_POINT,
      first.cache,
    );

    expect(second.source).toBe("parsed");
    expect(second.directives).toEqual(first.directives);
  });

  it("壊れたキャッシュは無視して組み直すので、起動できなくならない", async () => {
    const client = await connectedClient();
    const sound = await client.build(CACHEABLE_LEDGER, "main.beancount");

    const reopened = await connectedClient();
    const snapshot = await reopened.build(CACHEABLE_LEDGER, "main.beancount", {
      hash: sound.cache.hash,
      bytes: new Uint8Array([0, 1, 2]),
    });

    expect(snapshot.source).toBe("parsed");
    expect(snapshot.directives).toEqual(sound.directives);
  });
});

describe("要求と応答の対応づけ", () => {
  it("複数の問い合わせが前後して返っても、それぞれ正しい結果を受け取る", async () => {
    // 応答を逆順に届ける経路で、id による対応づけだけを頼りにする
    const queued: (() => void)[] = [];
    const client = await connectedClient((send) => {
      queued.push(send);
    });
    const flushInReverse = () => {
      while (queued.length > 0) queued.pop()!();
    };

    const built = client.build(SAMPLE_LEDGER, SAMPLE_ENTRY_POINT);
    flushInReverse();
    await built;

    const food = client.query(
      'SELECT account WHERE account = "Expenses:Food" GROUP BY account',
    );
    const rent = client.query(
      'SELECT account WHERE account = "Expenses:Rent" GROUP BY account',
    );
    flushInReverse();

    expect((await food).rows).toEqual([["Expenses:Food"]]);
    expect((await rent).rows).toEqual([["Expenses:Rent"]]);
  });
});
