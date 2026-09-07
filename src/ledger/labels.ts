/**
 * タグとリンクの名前。
 *
 * beancount は非 ASCII を受けない。`#日用品` はパースエラー (P0012) になるので、
 * 台帳に書く前にここで落とす。記入フォームの検査と、boki の設定 (`import_tag`)
 * の両方が同じ見方をする。
 */
const LABEL = /^[A-Za-z0-9\-_/.]+$/;

export function isLabelName(text: string): boolean {
  return LABEL.test(text);
}
