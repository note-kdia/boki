/**
 * 画面の広さをテストから決める。
 *
 * 柱を畳む境目 (`styles.css` と `useNarrowScreen` の 48rem) の、どちら側の端末で
 * 開いたのかを筋書きに書けるようにする。既定は 1024 で、広い画面のまま。
 */

type HappyDom = { setViewport(size: { width: number }): void };

function setWidth(width: number): void {
  (window as unknown as { happyDOM: HappyDom }).happyDOM.setViewport({ width });
}

/** スマホの幅。柱は畳まれ、記入は簡易から始まる。 */
export function narrowScreen(): void {
  setWidth(390);
}

/** 柱をそのまま置ける幅。 */
export function wideScreen(): void {
  setWidth(1024);
}
