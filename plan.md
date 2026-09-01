# 実装計画

rustledger (beancount) を扱う local-first な家計管理Webアプリを作成する。

## スコープ

家計管理に必要な範囲として、仕訳帳のGUI表示、beancountファイルのエディタをまず実装する。
インクリメンタルに成長させ、Favaのようなインターフェースを目指す。

## 構成

- beancountの解釈に、rustledgerを用いる。
- beancountファイルはIndexedDBで保持する。将来的にisomorphic-gitによる同期を実装する。
- フロントエンドはReact + Viteを採用する。~/loam/loam-editor の技術スタックを参考とする。


## 依存の調査結果

rustledger は npm に `@rustledger/wasm` (0.22.0, GPL-3.0-only) を公開しており、ブラウザから以下が利用できる。

- `parse` / `validateSource` / `format` / `query` (BQL)
- `parseMultiFile` / `validateMultiFile` / `queryMultiFile` — include 解決込み
- `Ledger.fromFiles(files, entryPoint)` — 複数ファイルの状態を保持するラッパ
- `getCompletions` / `getHoverInfo` / `getDefinition` — エディタ支援
- `serialize()` / `fromCache()` / `hashSources()` — パース結果の永続キャッシュ

型定義は directive 種別ごとの判別可能ユニオンとして整備されており、こちらで型を定義し直す必要はない。ただしモジュールレベルの関数 (`parse`, `query` など) は戻り値が `any` なので、型の付いた `Ledger` / `ParsedLedger` クラスと `*MultiFile` 関数だけを使う。

wasm-bindgen の `--target web` 出力のため `vite-plugin-wasm` は不要で、Vite 標準のアセット解決で通る。代わりに `optimizeDeps.exclude` が要る。typescript-eslint が TypeScript 7 に未対応のため TypeScript は 6 系に固定する。

このため loam のような Rust ワークスペース + 自前 wasm crate は不要で、純フロントエンドのプロジェクトとして構成する。ray 自身も GPL-3.0 なのでライセンス上の衝突はない。wasm は約 4.5MB あるので、読み込みの遅延とキャッシュは意識して設計する。

## 設計方針

1. 正はテキスト。IndexedDB には「パス → beancount ソース文字列」のみを保持し、パース結果・残高・集計はすべて派生キャッシュとして常に再計算可能にする。beancount のモデルとも、将来の isomorphic-git 同期 (git が追跡するのはテキスト) とも整合する。
2. wasm 呼び出しは Web Worker に隔離する。4.6MB のロードと全ファイル再パースでメインスレッドを止めないため。UI からは薄い型付き RPC 越しにしか触らない。
3. rustledger の API をコンポーネントから直接叩かず、`src/ledger/` に薄いラッパ層を挟む。将来自前 crate へ差し替える余地を残す。型は再定義せず再エクスポートに留める。
4. 最初からマルチファイル前提 (`Ledger.fromFiles` + entryPoint) で組む。単一ファイルからの移行は後からだと高くつく。
5. 仕訳帳の主軸は `parse` の directive 構造をそのまま描画する。集計・フィルタの重い部分は BQL に寄せ、Fava 相当の機能を安く得る。

## フェーズ

Phase 4 までで単体のアプリとして自立する。ここを最初のマイルストーンとする。

- Phase 0 足場 (完了): pnpm + Vite + React + TypeScript、vitest (happy-dom)、eslint。`src/ledger/` に wasm 初期化のラッパを置いた。複数ファイルの読み込み・仕訳の取り出し・残高集計・エラー報告が家計簿の実例で動くことをテストで確認済み。ブラウザ向けビルドで .wasm が配信されることも確認した。
- Phase 1 ストレージ (完了): IndexedDB にテキストと入口ファイルだけを保存する層を用意した。初回起動時のサンプル家計簿の投入、手元の beancount ファイルの取り込み、台帳全体の zip 書き出しまで動く。
- Phase 2 Ledger worker (完了): wasm の読み込みと台帳の構築を worker に隔離し、UI からは型付きの RPC 越しにだけ触る。台帳自体の誤りは結果として返し、処理できない要求だけを例外にする。パース結果は指紋つきで IndexedDB にキャッシュし、編集にあわせた組み直しは入力が止まってからまとめて行う。
- Phase 3 仕訳帳ビュー (完了): 台帳を読み込んで画面に配る層を一箇所に置き、日付順の一覧・posting の展開・口座/期間/全文の絞り込み・誤りの一覧を用意した。取引以外の directive も同じ時系列に混ぜて出す。絞り込みの条件は URL に持たせ、react-router でルーティングする。
- Phase 4 エディタ (完了): CodeMirror 6 で台帳のテキストを直に書けるようにした。beancount のハイライトは既存モードが乏しいので StreamLanguage による簡易実装。保存は押したときだけ行い、誤りの下線は保存を待たず今の文字に対して出す (書きかけを組んで誤りだけ見る要求を worker に足した)。ここで「編集 → 再パース → 仕訳帳に反映」のループが閉じた。format コマンドは採らない。コメントなどの情報を落とす恐れがあり、そこを丁寧に作るだけの利が無いため。
- Phase 5 編集支援: 補完・ホバー・定義ジャンプを CodeMirror 拡張へ配線する。rustledger を採用する利点が最も出るところ。
- Phase 6 以降: 勘定科目ツリーと残高、BQL クエリ画面、isomorphic-git 同期、PWA 化。

## 詳細な計画

- [ray のオプション](plans/options.md) — 台帳に書く ray 自身の設定 (`custom "ray-option"`) のキーと取り決め
