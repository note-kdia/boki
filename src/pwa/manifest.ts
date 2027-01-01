/**
 * 事前に端末へ置くファイルの一覧。
 *
 * ビルドの最後に `precache.ts` が `dist` から作り、`sw.js` に埋め込む。
 */
export type PrecacheManifest = {
  /** ファイルの中身から決まる版。キャッシュの名前に使う。 */
  version: string;
  /** URL のパス。`index.html` だけは `/` で持つ。 */
  files: string[];
  /** `index.html` が参照している assets。取得した HTML が同じ版かを確かめる。 */
  entryAssets: string[];
};
