import { useState, useSyncExternalStore } from "react";
import { useLocation } from "react-router-dom";

import { useMessages } from "../ui/useMessages";
import { GITHUB_INSTALL_URL } from "./githubApp";
import { beginLogin, isLoggedIn, logout, onLoginChange } from "./githubLogin";
import { githubRemote, githubRepository, isDirectGitHub } from "./remoteUrl";

/**
 * リモートを決める欄。git の画面と clone の窓で同じものを使う。
 *
 * GitHub ならリポジトリ名とログイン、ほかのサーバなら URL を訊く。親に渡す
 * のはどちらも登録する URL で、まだ決まっていなければ undefined。
 */
export function RemoteFields({
  registered,
  urlLabel,
  onChange,
}: {
  /** 登録済みの URL。欄の最初の中身になる。 */
  registered?: string;
  urlLabel: string;
  onChange: (url: string | undefined) => void;
}) {
  const m = useMessages();
  const known =
    registered === undefined ? undefined : githubRepository(registered);
  const [kind, setKind] = useState<"github" | "url">(
    registered === undefined || known !== undefined ? "github" : "url",
  );
  const [repository, setRepository] = useState(known ?? "");
  const [url, setUrl] = useState(known === undefined ? (registered ?? "") : "");

  const github = kind === "github";
  const direct = !github && isDirectGitHub(url);

  const typed = (text: string) => {
    if (github) {
      setRepository(text);
      onChange(githubRemote(text));
    } else {
      setUrl(text);
      onChange(urlOf(text));
    }
  };

  const choose = (next: "github" | "url") => {
    setKind(next);
    onChange(next === "github" ? githubRemote(repository) : urlOf(url));
  };

  return (
    <div className="remote-fields">
      <div className="toggles">
        <button
          type="button"
          className="toggle"
          aria-pressed={github}
          onClick={() => choose("github")}
        >
          GitHub
        </button>
        <button
          type="button"
          className="toggle"
          aria-pressed={!github}
          onClick={() => choose("url")}
        >
          {m.remote.byUrl}
        </button>
      </div>
      {github && <GitHubAccount />}
      <label>
        {github ? m.remote.repository : urlLabel}
        <input
          type={github ? "text" : "url"}
          value={github ? repository : url}
          placeholder={github ? "owner/name" : "https://…"}
          // パスワードマネージャに拾わせない (`LedgerSwitcher` と同じ)
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          data-1p-ignore
          data-lpignore="true"
          data-form-type="other"
          onChange={(event) => typed(event.target.value)}
        />
      </label>
      {direct && <p className="notice">{m.remote.chooseGitHub}</p>}
    </div>
  );
}

/** 登録できる URL。GitHub の URL はそのままでは通信できないので登録しない。 */
function urlOf(text: string): string | undefined {
  const url = text.trim();
  return url === "" || isDirectGitHub(url) ? undefined : url;
}

/** ログインの様子。トークンは出さず、済んでいることだけを見せる。 */
function GitHubAccount() {
  const m = useMessages();
  const { pathname, search } = useLocation();
  const loggedIn = useSyncExternalStore(onLoginChange, isLoggedIn);
  const [failure, setFailure] = useState<string | undefined>(undefined);

  if (loggedIn) {
    return (
      <p className="github-account">
        {m.remote.loggedIn}
        <button type="button" onClick={logout}>
          {m.remote.logout}
        </button>
        <a href={GITHUB_INSTALL_URL} target="_blank" rel="noreferrer">
          {m.remote.install}
        </a>
      </p>
    );
  }

  return (
    <p className="github-account">
      <button
        type="button"
        onClick={() => {
          beginLogin(`${pathname}${search}`).catch((error: unknown) =>
            setFailure(error instanceof Error ? error.message : String(error)),
          );
        }}
      >
        {m.remote.login}
      </button>
      {failure !== undefined && <span className="error">{failure}</span>}
    </p>
  );
}
