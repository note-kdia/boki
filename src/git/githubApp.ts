/**
 * 「GitHub でログイン」に使う GitHub App (https://github.com/apps/boki-ledger)。
 *
 * Client ID は公開される値で、画面と Worker の両方が使う。client secret は
 * Worker の secret (`GITHUB_CLIENT_SECRET`) にだけ置く。
 */
export const GITHUB_CLIENT_ID = "Iv23li2sJe3Yr8VSn7EB";

/** App を入れるリポジトリを選ぶ画面。入れたリポジトリにだけアクセスできる。 */
export const GITHUB_INSTALL_URL =
  "https://github.com/apps/boki-ledger/installations/new";
