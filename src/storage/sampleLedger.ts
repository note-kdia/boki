import accounts from "./sample/accounts.beancount?raw";
import main from "./sample/main.beancount?raw";

import type { FileMap } from "../ledger/rustledger";

/**
 * 初回起動時に投入するサンプル家計簿。
 *
 * 中身は `sample/` 以下の beancount ファイルそのもので、ここでは保存領域に
 * 入れる形に並べ替えるだけにする。文字列として埋め込むと、エディタや
 * rustledger に通して直す手立てがなくなるため。
 *
 * 口座定義と仕訳をファイルで分けてあり、include の解決と複数ファイル編集が
 * 最初から動いている状態を作る。
 */

export const SAMPLE_ENTRY_POINT = "main.beancount";

export const SAMPLE_LEDGER: FileMap = {
  "main.beancount": main,
  "accounts.beancount": accounts,
};
