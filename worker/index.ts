import { proxyGit } from "./gitProxy";

/**
 * Worker の入口。
 *
 * 画面のファイルは Workers が直接配るので、ここに来るのは `wrangler.toml` の
 * `run_worker_first` に書いた中継の URL だけ。
 */
export default {
  fetch: (request: Request): Promise<Response> =>
    proxyGit(request, (forwarded) => fetch(forwarded)),
};
