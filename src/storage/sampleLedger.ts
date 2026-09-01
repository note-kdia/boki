import type { FileMap } from "../ledger/rustledger";

/**
 * 初回起動時に投入するサンプル家計簿。
 *
 * 口座定義と仕訳をファイルで分けてあり、include の解決と複数ファイル編集が
 * 最初から動いている状態を作る。
 */

export const SAMPLE_ENTRY_POINT = "main.beancount";

export const SAMPLE_LEDGER: FileMap = {
  "main.beancount": `option "title" "家計簿"
option "operating_currency" "JPY"

include "accounts.beancount"

2025-01-25 * "勤務先" "1月分給与"
  Assets:Bank:Yucho   320000 JPY
  Income:Salary

2025-01-27 * "大家" "2月分家賃"
  Expenses:Rent        85000 JPY
  Assets:Bank:Yucho

2025-01-28 * "スーパー" "食料品" #groceries
  Expenses:Food         4200 JPY
  Assets:Bank:Yucho

2025-02-01 balance Assets:Bank:Yucho   230800 JPY
`,
  "accounts.beancount": `2025-01-01 open Assets:Bank:Yucho   JPY
2025-01-01 open Income:Salary       JPY
2025-01-01 open Expenses:Food       JPY
2025-01-01 open Expenses:Rent       JPY
`,
};
