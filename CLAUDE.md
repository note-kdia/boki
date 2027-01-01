# boki

rustledger (beancount) を扱う local-first な家計管理 Web アプリ。
実装計画とフェーズの進捗は plan.md にある。作業前に読むこと。

## 崩してはいけない前提

- 正は beancount のテキスト。IndexedDB の `files` store に入っているものだけが原本で、
  パース結果・残高・集計はすべて派生。派生データは捨ててもテキストから作り直せる状態を保つ。
- wasm を UI から直接 import しない。必ず `src/ledger/rustledger.ts` を経由する。
  型も再定義せず、このモジュールから再エクスポートしたものを使う。
- wasm (4.5MB) と台帳の構築は worker の中だけ。メインバンドルに wasm の参照が入っていないことは
  `vite build` の出力で確認できる。ロジックは `ledgerWorkerCore.ts` に置き、worker の API に触れない。
- 台帳自体の誤り (パースエラー・検証エラー) は例外にしない。編集中には当たり前に起きるので、
  スナップショットの `errors` として返し、壊れた台帳でも仕訳帳が描けるようにする。
  要求そのものを処理できないときだけ例外にする。
- 最初からマルチファイル前提 (`Ledger.fromFiles` + entryPoint)。単一ファイル向けに単純化しない。

## rustledger を使ううえでの注意

- 依存しているのは本家 (`@rustledger/wasm`) ではなく fork の
  `@note-kdia/rustledger-wasm` (note-kdia/rustledger)。違いは二つ。
  directive が `location` (書いてあるファイルと開始・終了行) を持つこと
  (本家はマルチファイルの経路で位置を返さず、仕訳帳から台帳の該当箇所を
  開けない) と、パースエラーが一件ずつ、書いてあるファイル・行・P00xx つきで
  返ること (本家は「parse errors in <file>」の一件に潰れ、誤り一覧が直す場所を
  指せない)。
  wasm を直したら、fork で `scripts/build-fork-npm.sh <版>` を回して
  `npm publish --access public --tag latest` し、こちらの版を上げる。
- モジュールレベルの関数 (`parse`, `query` など) は戻り値が `any`。型の付いた `Ledger` /
  `ParsedLedger` クラスと `*MultiFile` 関数だけを使う。
- 勘定科目の根の名前は `option "name_assets" "資産"` で変えられるが、
  `getOptions()` は返さない。テキストから読む (`src/ledger/accountRoots.ts`)。
  五つの名前を決め打ちにせず、`snapshot.accountRoots` を見ること。
- タグ名に非 ASCII が使えない。`#日用品` はパースエラー (P0012) になる。
- wasm-bindgen の `--target web` 出力なので `vite-plugin-wasm` は不要。代わりに
  `optimizeDeps.exclude` が要る (esbuild の事前バンドルを通すと .wasm を取り逃がす)。
- typescript-eslint が TypeScript 7 に未対応なので TypeScript は 6 系に固定している。

## 画面の文言

- 定着したUI語彙・専門用語をそのまま使い、簡潔に書く。和語へ過度に言い換えない
  (「落とす」ではなくドラッグ＆ドロップ、「入口ファイル」ではなくエントリポイント、
  「直す/消す/足す/作る/やめる」ではなく編集/削除/追加/作成/キャンセル)。
- 日本語のUIでは英数字・記号と日本語のあいだに空白を入れない (例: `GitHubでログイン`、
  `1000の表記例`)。括弧は全角 `（）`、数字は算用数字、進行中は `〜中…`、確認ダイアログは
  疑問文 `〜しますか？` で統一する。
- 日本語のGit用語はボタン・文中ともカタカナ・日本語で統一する (プル・プッシュ・フェッチ・
  マージ・コミット・復元・クローン・コンフリクト。`HEAD`・`origin` は識別子として維持し、
  コミットには短い oid を添える)。
- 文言は `src/ui/messages.ts` に置き、英語の辞書が形を決める。値を埋めるものは
  文字列ではなく関数にする (埋め忘れが型エラーになる)。
- 履歴に残るコミットメッセージは英語。画面の文言ではなく、台帳と一緒に持ち歩く
  記録なので、表示言語で揺れないようにする。

## テスト

- 実際のユースケースを再現し、それ自体が仕様書として読めるように書く。
  設定値をアサートするだけのテストは書かない。
- worker と wasm は setup (`src/test/setupRustledger.ts`) で初期化済み。Node には file: を
  取得できる fetch がないので、wasm はバイト列で渡している。
- worker を使うテストは、実 Worker を立てずに `ledgerWorkerCore` を transport で
  クライアントに直結する (`ledgerClient.test.ts` を参照)。
