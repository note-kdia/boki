import { GITHUB_CLIENT_ID } from "../src/git/githubApp";
import { issueToken, TOKEN_PATH } from "./githubLogin";
import { proxyGit } from "./gitProxy";

type Env = { GITHUB_CLIENT_SECRET: string };

/**
 * Worker の入口。
 *
 * 画面のファイルは Workers が直接配るので、ここに来るのは `wrangler.toml` の
 * `run_worker_first` に書いた URL だけ。
 */
export default {
  fetch(request: Request, env: Env): Promise<Response> {
    const upstream = (forwarded: Request) => fetch(forwarded);

    if (new URL(request.url).pathname === TOKEN_PATH) {
      const app = {
        clientId: GITHUB_CLIENT_ID,
        clientSecret: env.GITHUB_CLIENT_SECRET,
      };
      return issueToken(request, app, upstream);
    }
    return proxyGit(request, upstream);
  },
};
