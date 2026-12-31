/**
 * リモートの URL と、GitHub のリポジトリ名の対応。
 *
 * GitHub とはブラウザから直接通信できないので、boki と同じドメインにある中継
 * (`worker/gitProxy.ts`) の URL を、そのままリモートとして登録する。接続先の
 * 種類は別に保存せず、登録した URL から読み取る。
 */

const proxyBase = (origin: string) => `${origin}/git-proxy/github.com/`;

/** `所有者/名前`。GitHub のページや git の URL を貼ったときも、そこから拾う。 */
const REPOSITORY =
  /^(?:https:\/\/github\.com\/)?([A-Za-z0-9-]+\/[\w.-]+?)(?:\.git)?\/?$/;

/** GitHub のリポジトリを、登録する URL にする。名前の形でなければ undefined。 */
export function githubRemote(
  repository: string,
  origin = location.origin,
): string | undefined {
  const name = REPOSITORY.exec(repository.trim())?.[1];
  return name === undefined ? undefined : `${proxyBase(origin)}${name}.git`;
}

/** 登録した URL が指す GitHub のリポジトリ。GitHub でなければ undefined。 */
export function githubRepository(
  url: string,
  origin = location.origin,
): string | undefined {
  const base = proxyBase(origin);
  return url.startsWith(base)
    ? url.slice(base.length).replace(/\.git$/, "")
    : undefined;
}

/** GitHub の URL そのものか。ブラウザからは通信できない。 */
export function isDirectGitHub(url: string): boolean {
  return /^https?:\/\/(www\.)?github\.com(\/|$)/i.test(url.trim());
}
