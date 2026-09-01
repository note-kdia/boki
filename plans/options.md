# ray のオプション

ray 自身の設定を、台帳のテキストに custom directive として書く。

```
2026-09-01 custom "ray-option" "commodity_format" "1,000"
```

beancount の `option` は既知のキーしか受けないので、アプリ固有の設定は custom に載せる (Fava の `fava-option` と同じ手口)。

## 取り決め

- キーは snake_case。beancount 自身の `option` の綴りに揃える。
- 値はダブルクォートの文字列。リストになるものは位置引数を並べる。
- 日付に意味は持たせない。同じキーが複数あれば後に書いたものが勝つ。
- 知らないキー・読めない値は台帳の誤りにしない。既定値で動かし、無視したことを設定画面に出す。
- 設定行そのものは仕訳帳に出さない。台帳の記録ではなくアプリの設定なので。
- 閲覧者に属する状態 (絞り込み、開いている行) はここに書かない。URL か localStorage に置く。

## キー

実装済み

- `commodity_format` — 金額の桁区切り。千の位を含む見本で書く (`1,000` / `1 000` / `1'000` / `1000`)。見本から区切り文字を取り出す。小数点は `.` 固定で、台帳のテキストと食い違わせない。

次に足す

- `language` — 表示言語 (`ja` / `en`)。多言語対応の受け皿。
- `journal_show` — 仕訳帳の種別トグルの初期状態。URL に指定があればそちらが勝つ。

名前だけ予約

- `fiscal_year_end` — `12-31` / `03-31`。期間集計 (Phase 6) で要る。
- `default_file` / `insert_entry` — 新しい仕訳の書き込み先。入力機能を作るときに。
- `editor_indent` — posting のインデント幅 (既定 2)。Phase 4 の format で。
- `conversion` — 残高を原価で見るか時価で見るか。Phase 6 の残高表示で。

採らない

- `date_format` — 日付は `YYYY-MM-DD` 固定。小数点と同じ理由。
- `name_expenses` などの勘定科目の根の名前 — beancount 自身のオプションなので二重に定義しない。rustledger が返すようになるまでは既定名を前提にする。
