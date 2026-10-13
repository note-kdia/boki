import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { useLedger } from "../ledger/ledgerContext";
import { LedgerProvider } from "../ledger/LedgerProvider";
import type { FileMap } from "../ledger/rustledger";
import type { LedgerSnapshot } from "../ledger/worker/protocol";
import { openTestLedger } from "../test/ledgerHarness";
import { useBudgetRows } from "./useBudgetRows";

/**
 * 予算の行が、台帳から日・週・月の予算額と消化額を採ってくるところ。
 *
 * 10 月の食費に 31,000 の予算枠、そのうち間食に 6,200 の予算枠を置いた台帳を、
 * 10/4 (日曜) に開く。週は月曜始まりなので 9/28 からだが、10 月の予算枠には
 * 10/1 から入る。
 */

const LEDGER: FileMap = {
  "main.beancount": `option "operating_currency" "JPY"

2026-09-01 open Assets:Bank JPY
2026-09-01 open Expenses:Food JPY
2026-09-01 open Expenses:Food:Snacks JPY

2026-10-01 # "10月の食費"
  until: 2026-10-31
  Expenses:Food          24800 JPY
  Expenses:Food:Snacks    6200 JPY
  Assets:Bank

2026-10-02 * "スーパー" "まとめ買い"
  Expenses:Food     8000 JPY
  Assets:Bank

2026-10-03 * "コンビニ" "おやつ"
  Expenses:Food:Snacks   1000 JPY
  Assets:Bank

2026-10-04 * "パン屋" "朝食"
  Expenses:Food      500 JPY
  Assets:Bank

2026-10-10 * "スーパー" "先付けで入れた買い物"
  Expenses:Food     3000 JPY
  Assets:Bank
`,
};

/** 行を「勘定科目 単位 消化額/予算額」で読み取れるように書き出す。 */
function Units({ snapshot }: { snapshot: LedgerSnapshot }) {
  const { rows } = useBudgetRows(snapshot, "2026-10-04");
  if (rows === undefined) return null;
  return (
    <ul>
      {rows.flatMap((row) =>
        Object.entries(row.units).map(([name, unit]) => (
          <li key={`${row.expectation.account}/${name}`}>
            {`${row.expectation.account} ${name} ${unit.spent}/${unit.budget}`}
          </li>
        )),
      )}
    </ul>
  );
}

function Probe() {
  const { state } = useLedger();
  return state.status === "ready" ? <Units snapshot={state.snapshot} /> : null;
}

async function unitsOf(): Promise<string[]> {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 9, 4, 10, 0));
  render(
    <LedgerProvider
      open={() =>
        openTestLedger({ files: LEDGER, entryPoint: "main.beancount" })
      }
    >
      <Probe />
    </LedgerProvider>,
  );
  const items = await screen.findAllByRole("listitem");
  return items.map((item) => item.textContent ?? "");
}

afterEach(() => vi.useRealTimers());

describe("日・週・月の予算額と消化額を、台帳から採る", () => {
  it("区間の前までの実績で予算額を決め、区間の実績を消化額にする", async () => {
    const units = await unitsOf();

    // 食費の親は 24,800。前日までに 8,000 使い、残り 16,800 を 28 日で割る。
    // 今日の朝食 500 は今日の消化額。10/10 の買い物はまだ数えない
    expect(units).toContain("Expenses:Food day 500/600");
    // 週は 10/1–10/4 の 4 日。週の頭では何も使っていない
    expect(units).toContain("Expenses:Food week 8500/3200");
    expect(units).toContain("Expenses:Food month 8500/24800");
  });

  it("下にも予算枠があれば、その実績は下の予算枠のもの", async () => {
    const units = await unitsOf();

    // 間食の 1,000 は親の食費の予算枠からは差し引かず、間食の予算枠からだけ差し引く
    expect(units).toContain("Expenses:Food:Snacks day 0/185");
    expect(units).toContain("Expenses:Food:Snacks week 1000/800");
  });
});
