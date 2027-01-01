# PWA化

bokiをホーム画面に追加でき、オフラインでも開いて記帳できるようにする。台帳は
もともと端末の中にあるので、足りないのは画面のファイル (HTML・JS・CSS・wasm) を
端末に置くことと、それを安全に更新することだけになる。

## 方式

Service Workerは自前で書く。要るのは事前キャッシュと経路の振り分けだけで、
`vite-plugin-pwa` (Workbox) は次の理由で採らない。

- 4.5MBのwasmは既定の対象拡張子にもサイズ上限にも入らず、外れたことに気付きにくい。
- 更新時に前の版のassetsを消すので、開いたままのタブが遅延読み込みに失敗する。

Push通知やBackground Syncが要るようになったら、あらためて検討する。

`pnpm build`は`vite build`を二回動かす。二回目 (`vite.sw.config.ts`) は一回目の
`dist`をすべて一覧にし、`sw.js`に埋め込む。ledger workerかwasmが一覧に無ければ
ビルドを止める。

| ファイル | 役割 |
|---|---|
| `src/pwa/precache.ts` | `dist`から一覧と版を作る (ビルド時だけ) |
| `src/pwa/swCore.ts` | キャッシュと経路の中身。キャッシュと通信は外から受け取る |
| `src/pwa/sw.ts` | Service Workerのイベントを`swCore.ts`に繋ぐ |
| `src/pwa/registerServiceWorker.ts` | 登録と、新しい版の検出 |
| `src/pwa/appUpdate.ts` | 検出と画面の受け渡し |
| `src/pwa/UpdateBar.tsx` | 更新の通知 |
| `src/ui/unsavedWork.ts` | 未保存の入力の集約 |

## 経路

上から順に見る。

| 要求 | 応え方 |
|---|---|
| GET以外、別オリジン (`api.github.com`など) | 触れない |
| `/git-proxy/*`、`/github/*`、`/cdn-cgi/*` | 触れない |
| 一覧にあるファイル | 端末から。無ければネットワーク |
| 一覧に無い`/assets/*` | 残してある前の版から。無ければネットワーク |
| 画面遷移 | パスもクエリも見ずに`/`のHTML |
| その他 | 触れない |

`/github/callback`は認可コードがURLに載るので、Service Workerを通さない。

`wrangler.toml`の`run_worker_first`にURLを足すときは、`swCore.ts`の`BYPASS`にも
足す。足し忘れは`precache.node.test.ts`が見つける。

## キャッシュ

- 版ごとに一つ持つ。名前はファイルの中身から決まる。
- すべて揃うまで使わない。一つでも欠ければ、いまの版を使い続ける。
- サーバーは無いURLにも`index.html`を200で返すので、状態に加えてContent-Typeも
  見る。`index.html`は、同じ版のassetsを参照しているかも確かめる。
- 変わっていないassetは前の版から写し、wasmを毎回ダウンロードしない。
- 直前に使っていた版を一つ残す。台帳を切り替えるとworkerを起動し直すので、
  前の版を開いたままのタブがあとから読むことがある。

## 更新

1. 新しい版は待たせたままにし、画面の見出しの上に通知を出す。
2. 「更新」を押したタブだけが、切り替わったあとにリロードする。
3. 通知を閉じても、すべてのタブを閉じて開き直せば新しい版になる。

確かめるのは、開いたときと、開いたまま1時間以上たって画面に戻ったとき。

未保存の入力があるあいだは「更新」を押せず、破棄して更新する操作も置かない。
入力の途中で画面がずれないよう、そのあいだは通知を新しく出さない。記入の画面
(`/new`) では常に出さない。

未保存かどうかは、エディタ、仕訳の編集、記入フォーム (詳細・簡易)、CSVインポートの
プロファイルとルールが申告する。タブを閉じるときの引き止めも同じ申告を使う。
記入フォームで見るのは利用者が打った欄だけで、初めから入っている日付や通貨、
複製や取り込みで渡ってきた中身は、変えないかぎり未保存と数えない。

## Manifestとアイコン

- Manifestは台帳の言語設定に連動できないので、日本語で固定する。
- アイコンはT勘定。`public/icon.svg`が元で、PNG (180・192・512) は同じ図形から
  一度だけ生成した。図形を変えたらPNGも作り直す。
- 図形はmaskableの安全領域 (中央の半径40%) に収めてあり、512のPNGを通常用と
  maskable用で共用する。

## 知っておくこと

- iOSでは、ホーム画面に追加したアプリとSafariの保存領域が分かれている。Safariで
  使っていた台帳は見えないので、リモートからクローンする。
- 新旧の版のタブが同時に開くことがある。IndexedDBの`DB_VERSION`を上げるときは、
  `versionchange`と`blocked`の処理を先に足す。
- 不具合のあるService Workerを配ってしまったら、次の内容の`sw.js`を配る。台帳には
  触れない。

  ```js
  self.addEventListener("install", () => self.skipWaiting());
  self.addEventListener("activate", (event) =>
    event.waitUntil(
      caches
        .keys()
        .then((names) => Promise.all(names.map((name) => caches.delete(name))))
        .then(() => self.registration.unregister()),
    ),
  );
  ```

## 実機での確認 — 未実施

- [ ] デスクトップのChrome: インストール、オフラインでの起動と記帳、更新
- [ ] Android: インストール、オフラインでの起動、GitHubログインからの復帰
- [ ] iOS: ホーム画面への追加、オフラインでの起動、GitHubログインからの復帰
- [ ] 配信: `/sw.js`と`/manifest.webmanifest`の`Cache-Control`と`Content-Type`
