/**
 * 閲覧者の都合だけを覚えておく場所。
 *
 * 前回選んだ書き込み先や、前回の絞り込みのように、台帳の中身ではないもの。
 * 台帳 (正はテキスト) にも URL (人に渡せる状態) にも入れたくないが、次に開いた
 * ときには残っていてほしい、という類のものだけを置く。
 *
 * 読み書きできない設定 (プライベートウィンドウ、site data を切っている
 * ブラウザ) では黙って諦める。覚えられないだけで、その場の操作は続けられる。
 */

export function readLocal(key: string): string | undefined {
  try {
    return localStorage.getItem(key) ?? undefined;
  } catch {
    return undefined;
  }
}

export function writeLocal(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // 覚えられなくても、その場では選び直せる
  }
}

export function removeLocal(key: string): void {
  try {
    localStorage.removeItem(key);
  } catch {
    // 読み書きできない設定なら、はじめから何も残っていない
  }
}
