# 台帳の履歴を git で持つ

保存のたびに台帳をコミットし、前の状態に戻せるようにする。
既存のgit資産を台帳の管理に活用し、オフライン環境での操作とリモート同期を実現する。

## 方針

- 台帳ファイルをgit管理にする - done
- リモートgitリポジトリとの同期を実装する - done (push / pull)
- git操作のインターフェースを実装する - いまここ
- 一般利用者向けのgit隠蔽方式を検討する

## 記憶の層

台帳のテキストの置き場所を、IndexedDB への直書きから fs に移す。isomorphic-git が
node の fs 互換のオブジェクトを要求するからで、ブラウザでは LightningFS
(IndexedDB の上に fs を張る、isomorphic-git の作者製) を使う。

`FileStore` のインターフェース (`readAll` / `write` / `remove` / 入口ファイル) は
変えず、実装だけを差し替える。呼ぶのは `ledgerResources.ts`、`LedgerProvider.tsx`、
`transfer.ts`、テストのハーネスの四箇所しかないので、閉じた作業になる。

fs に載せることで、working tree が本当にあるので isomorphic-git の `add` /
`commit` / `log` / `readBlob` がそのまま使える。木を自分で組む配管は要らない。

`ledgerCache` (パース結果) は fs に移さない。派生であって、捨ててもテキストから
作り直せるものだから。IndexedDB のままでよい。

### 入口ファイルは台帳の側に置く

入口ファイルは今 IndexedDB の `meta` にあるが、これを fs の側、台帳の根の
`boki.json` に移す。

```json
{ "entryPoint": "main.beancount" }
```

台帳のテキストの中には書けない。入口を知るために台帳を読む必要があり、堂々巡りに
なるため。別ファイルにして、git の追跡対象に含める。

投入済みサンプルの控え (`seededSample`) は `meta` に残す。台帳がまだサンプルの
ままかを判じるためだけの目印で、閲覧者の側の状態だから、台帳と一緒に運ばない。

## コミットは保存に揃える

`FileStore` の書き込み (`write` / `writeAll` / `remove`) の内側でコミットする。
呼ぶ側から見れば今までどおりの「保存」で、git は履歴の画面を開くまで表に出ない。

- メッセージは操作から作る ("modify main.beancount" "imported files" "add transaction")。
  呼ぶ側が短い語を渡す。
- author は既定を boki 自身にする。名前を入れたくなったときのために
  `git_author` を boki-option として予約する (`plans/options.md`)。
- 中身が変わっていなければコミットしない。Ctrl+S を続けて押しても履歴は伸びない。
- コミットが失敗しても保存は成功として扱い、失敗はメッセージで知らせるだけに
  する。履歴が一つ欠けるより、書いたテキストが消えるほうが重い。台帳の誤りを
  例外にしないのと同じ考え方で、ここも要求そのものが通らないときだけ例外にする。

## 動かす場所

まずメインスレッドで、保存のときに動的 import する。isomorphic-git は wasm を
使わないので worker 隔離の前提には関わらないし、この大きさのテキストなら
コミットは一瞬で終わる。動的 import なら初期表示のバンドルにも入らない。
重くなったら worker に移せばよい。

## 層

`src/storage/` に足す。`LedgerContext` と worker のプロトコルは増やさない。
履歴は保存の内側の話で、台帳を配る口の関心ではない。

- `src/storage/fs.ts` — LightningFS を開き、isomorphic-git に渡す形にする。
  将来ここに別の実装 (実ファイルシステム) を差せるように、口だけを型で切る。
- `src/storage/fileStore.ts` — 実装を fs の上に書き直す。インターフェースは
  据え置き。
- `src/storage/repository.ts` — コミット、履歴の読み出し、ある時点の台帳の
  取り出し。isomorphic-git に触るのはここだけ。
- `src/git/GitPage.tsx` — 履歴の一覧と、その時点への復元。戻すことも
  保存なので履歴に積まれ、戻しすぎたらまた戻せる。

## 段取り

1. fs への付け替え。`FileStore` を LightningFS の上に書き直し、既存の
   `files` store から一度だけ移す。入口ファイルを `boki.json` に移すのもここ。
   機能は何も変わらず、いまのテストが緑のままであることが完了条件。 — 済
2. 保存ごとのコミット。履歴は貯まるが、まだ画面はない。 — 済
3. 履歴の画面。一覧と、その時点への復元まで。 — 済

## サーバへ送る

手元の履歴が動いたので、次は同期。まずは自分のサーバに、認証なしで送る。

### 送り先の前提

ブラウザから git を push するには、相手が smart HTTP と CORS ヘッダの両方を
返す必要がある。GitHub は CORS を返さないので直接は通らない。自前のサーバを
使えば、リバースプロキシでヘッダを足すだけで済み、間に挟むものが増えない。

認証は付けない。プライベートネットワークに置く前提とし、
トークンをブラウザに預ける話は、外へ出したくなったときに改めて考える。

### 送り先をどこに書くか

`.git/config` に書く (isomorphic-git の `setConfig`)。git 自身がリモートを
持つ場所であり、commit されないので、台帳を渡した相手に自分のサーバの在り処が
付いていくこともない。

`boki.json` には書かない。あれは commit されて相手にも渡るもの。

### 競合の見せ方

競合の解決に専用の画面は作らない。boki は壊れた台帳でも画面を描けるので、
競合マーカーの入ったテキストをそのまま置き、エディタの誤りとして直させる。
使う人にとっては、いつもの直し方になる。

- push は fast-forward だけ。弾かれたら「先に取り込んでください」と言う。
- pull は fast-forward できるならそのまま。分岐していたら 3-way マージを
  試し、競合したらテキストに残す。
- 競合したときは `.git/MERGE_HEAD` を自分で書く (isomorphic-git は書かない)。
  直して保存したコミットが相手の履歴も親に持たないと、いつまでも push が
  弾かれるため。次のコミットで両方を繋いでから消す。
- 系統の違う履歴 (共通の祖先が無い) は取り込まない。繋いでも台帳にならない。
- 共通の祖先が二つ以上ある分かれ方 (criss-cross) も取り込まない。git の既定
  (recursive) は祖先どうしを先に合わせるが、isomorphic-git は祖先がちょうど
  一つの場合しか扱えない。逃げ道 (リモートに合わせる、など) は、実際に
  起きてから考える。

### いつ送るか

まずは手で押すボタン一つ。保存のたびに送らないのは、ネットワークの失敗が
保存の失敗のように見えるため。自動化は、手で回して感触を見てから。

### 段取り

1. 送り先の設定と push。これで「端末を失っても台帳が残る」が満たされる。 — 済
2. pull と、分岐したときのマージ。二台目の端末が使えるようになる。 — 済
3. 自動化 (起動時に取り込み、保存が落ち着いたら送る)。

## git の操作をそのまま出す

同期が動いたので、次は口を git に揃える。二段に分ける。

一段目は git の操作そのもの。stage・commit・fetch・merge・pull・push を、git と
同じ単位で、同じ断り方で持つ。二段目は、それを束ねた boki の振る舞い (保存したら
add して commit する。いずれ「保存が落ち着いたら push」「開いたら pull」)。

境目は既にある。`repository.ts` が一段目、`fileStore.ts` が二段目で、足りないのは
一段目に操作が揃っていないこと (status・stage・fetch・merge が commit と pull の
中に埋まっている) と、git が持つガードが無いことだけ。

### 一段目の口

```
status()        変更・未解決の競合・途中の merge・origin との進み遅れ
add / remove    stage
commit(message) stage されたものをコミットする。MERGE_HEAD があれば親は二つ
fetch / merge(ref) / mergeAbort / pull / push
log / readTree / getRemote / setRemote
discard(path)   working tree のそのファイルを HEAD に戻す
```

### 断り方は git に合わせる

git 2.52 で実測した挙動。

- 未解決の競合が残っているとき。`Pulling is not possible because you have
  unmerged files.` で終了コード 128。fetch もしない (origin/main は動かない)。
  working tree も書き換わらない。
- 直して `git add` まで済ませ、まだ commit していないとき。
  `You have not concluded your merge (MERGE_HEAD exists).`
- 逃げ道は二つ。直して commit して取り込みを完了させるか、`git merge --abort`
  で取り込む前に戻すか。git status がその二つを案内する。

boki も同じにする。断りは例外ではなく値で返し、文言は画面が作る。boki には index が
表に出ないので、中断状態は MERGE_HEAD が在ることそのものになる。

### 画面 (VS Code の Source Control に寄せる)

上から順に、

- リモートリポジトリの登録
- Fetch / Pull / Push と、origin/main との進み遅れ (↓1 ↑2 に当たるもの)
- Merge Changes — 競合しているファイルと「取り込みをやめる」(merge --abort)
- Changes — working tree の変更、メッセージ欄と Commit、ファイルごとの
  「変更を捨てる」
- ログ — oid・メッセージ・日時・HEAD・Restore

VS Code と違えるところが三つ。stage の節は出さない (口としては持つ)。Commit は
変更をまとめて拾う (`git commit -a` に当たる)。差分は出さず、ファイルを押したら
エディタで開く。

通常運転では Merge Changes も Changes も空で、画面はリモートの状態とログだけに
なる。節が現れるのは、競合したときと、コミットに失敗したとき。

### 段取り

1. 一段目を揃える。振る舞いは変えず、いまのテストが緑のままであることが完了条件。 — 済
2. ガードを入れる。競合中の pull と merge を断る。 — 済
3. 画面を四つの節に組み直す。 — 済
4. 二段目の自動化 (開いたら pull、保存が落ち着いたら push)。

## 今回やらないこと

- 認証。送り先を閉じた場所に置くことで代える。外へ出すときに、トークンを
  どこに預けるかを決める (台帳には書かない)。
- 差分の表示。まず一覧と復元だけで、復旧はできる。戻しすぎたらまた戻せる。
- ブランチ。枝は main 一本だけ作る (取り込みで merge のコミットはできる)。
- Tauri。ただし将来そうしたときに、利用者に見せるフォルダそのものを台帳とし、
  その中の `.git` を本物として扱えるように、fs を境界にしておく。そうなれば
  同期は git CLI なり何なりに任せられて、boki がリモートを持たなくて済む。
  いまは余地として残すだけで、実 fs の実装も、外から書き換えられた台帳を
  読み直す仕組みも作らない。

## 参考

- gitのUIとしては、VSCode, GitHub Desktopを参考にする
- 一般利用者向けのgit隠蔽方式としては、Obsidian git プラグインを参考にする
