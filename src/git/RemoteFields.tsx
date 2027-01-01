import { ChevronDown, Locked, Renew } from "@carbon/icons-react";
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent,
} from "react";
import { useLocation } from "react-router-dom";

import { useMessages } from "../ui/useMessages";
import { GITHUB_INSTALL_URL } from "./githubApp";
import { beginLogin, isLoggedIn, logout, onLoginChange } from "./githubLogin";
import {
  cachedGitHubRepositories,
  listGitHubRepositories,
  type GitHubRepository,
} from "./githubRepositories";
import { githubRemote, githubRepository, isDirectGitHub } from "./remoteUrl";

/**
 * リモートを決める欄。git の画面と clone の窓で同じものを使う。
 *
 * GitHub ならリポジトリ名とログイン、ほかのサーバなら URL を訊く。
 * GitHub にログイン済みのときはアクセス許可済みのリポジトリをフィルタ付き
 * コンボボックスで選べるようにし、未登録の公開リポジトリ等もそのまま手入力できる。
 * 親に渡すのはどちらも登録する URL で、まだ決まっていなければ undefined。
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
  const loggedIn = useSyncExternalStore(onLoginChange, isLoggedIn);
  const known =
    registered === undefined ? undefined : githubRepository(registered);
  const [kind, setKind] = useState<"github" | "url">(
    registered === undefined || known !== undefined ? "github" : "url",
  );
  const [repository, setRepository] = useState(known ?? "");
  const [url, setUrl] = useState(known === undefined ? (registered ?? "") : "");
  /** 別タブで GitHub App のリポジトリ許可設定を開いたあとに自動再取得する印。 */
  const refreshOnFocus = useRef(false);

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
      {github && (
        <GitHubAccount
          loggedIn={loggedIn}
          onInstallClick={() => {
            refreshOnFocus.current = true;
          }}
        />
      )}
      {github && loggedIn ? (
        <RepositoryCombobox
          value={repository}
          onChange={typed}
          refreshOnFocus={refreshOnFocus}
        />
      ) : (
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
      )}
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
function GitHubAccount({
  loggedIn,
  onInstallClick,
}: {
  loggedIn: boolean;
  onInstallClick: () => void;
}) {
  const m = useMessages();
  const { pathname, search } = useLocation();
  const [failure, setFailure] = useState<string | undefined>(undefined);

  if (loggedIn) {
    return (
      <p className="github-account">
        {m.remote.loggedIn}
        <button type="button" onClick={logout}>
          {m.remote.logout}
        </button>
        <a
          href={GITHUB_INSTALL_URL}
          target="_blank"
          rel="noreferrer"
          onClick={onInstallClick}
        >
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

type LoadStatus = "loading" | "ready" | "failed";

/**
 * GitHub にログイン済みのときに出すリポジトリ選択コンボボックス。
 *
 * 候補から選ぶことも、文字を打って絞り込むことも、一覧にない `owner/name` を
 * 直接入力することもできる。すでにリポジトリが入っている状態から開き直したときは、
 * 他のリポジトリへ切り替えやすいよう全件を表示する。
 */
function RepositoryCombobox({
  value,
  onChange,
  refreshOnFocus,
}: {
  value: string;
  onChange: (value: string) => void;
  refreshOnFocus: { current: boolean };
}) {
  const m = useMessages();
  const inputId = useId();
  const listId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const controllerRef = useRef<AbortController | undefined>(undefined);

  const initial = cachedGitHubRepositories();
  const [repositories, setRepositories] = useState<GitHubRepository[]>(
    () => initial ?? [],
  );
  const [status, setStatus] = useState<LoadStatus>(
    initial !== undefined ? "ready" : "loading",
  );
  const [open, setOpen] = useState(false);
  const [filtering, setFiltering] = useState(false);
  const [active, setActive] = useState(0);

  const reload = useCallback(() => {
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    setStatus("loading");

    listGitHubRepositories({ force: true, signal: controller.signal })
      .then((list) => {
        if (controller.signal.aborted) return;
        setRepositories(list);
        setStatus("ready");
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        if (error instanceof DOMException && error.name === "AbortError") {
          return;
        }
        setStatus("failed");
      });
  }, []);

  useEffect(() => {
    if (cachedGitHubRepositories() !== undefined) return;
    const controller = new AbortController();
    controllerRef.current = controller;

    listGitHubRepositories({ signal: controller.signal })
      .then((list) => {
        if (controller.signal.aborted) return;
        setRepositories(list);
        setStatus("ready");
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        if (error instanceof DOMException && error.name === "AbortError") {
          return;
        }
        setStatus("failed");
      });

    return () => {
      controller.abort();
    };
  }, []);

  // 「アクセス可能なリポジトリを設定」から戻ってきたら一覧を自動で更新する
  useEffect(() => {
    const onFocus = () => {
      if (!refreshOnFocus.current) return;
      refreshOnFocus.current = false;
      reload();
    };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [reload, refreshOnFocus]);

  const shown = useMemo(
    () => (filtering ? filterRepositories(repositories, value) : repositories),
    [repositories, value, filtering],
  );
  const safeActive =
    shown.length === 0 ? 0 : Math.min(active, shown.length - 1);

  const openList = () => {
    setFiltering(false);
    setOpen(true);
    const currentIndex = repositories.findIndex(
      (repo) => repo.fullName.toLowerCase() === value.trim().toLowerCase(),
    );
    setActive(currentIndex >= 0 ? currentIndex : 0);
  };

  const select = (repo: GitHubRepository) => {
    onChange(repo.fullName);
    setOpen(false);
    setFiltering(false);
    setActive(0);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (!open) {
        openList();
        return;
      }
      if (shown.length === 0) return;
      const step = event.key === "ArrowDown" ? 1 : -1;
      setActive((current) => (current + step + shown.length) % shown.length);
      return;
    }

    if (event.key === "Enter" && open && shown.length > 0) {
      event.preventDefault();
      select(shown[safeActive]);
      return;
    }

    if (event.key === "Escape" && open) {
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
    }
  };

  const showDropdown =
    open &&
    (shown.length > 0 ||
      status === "loading" ||
      (filtering && repositories.length > 0));

  return (
    <div className="remote-field">
      <label htmlFor={inputId}>{m.remote.repository}</label>
      <div className="repo-combo-row">
        <div className="repo-combo">
          <input
            ref={inputRef}
            id={inputId}
            type="text"
            role="combobox"
            aria-expanded={showDropdown}
            aria-controls={listId}
            aria-autocomplete="list"
            aria-activedescendant={
              showDropdown && shown.length > 0
                ? `${listId}-${safeActive}`
                : undefined
            }
            value={value}
            placeholder={m.remote.selectRepository}
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            data-1p-ignore
            data-lpignore="true"
            data-form-type="other"
            onFocus={openList}
            onClick={() => {
              if (!open) openList();
            }}
            onBlur={() => {
              setOpen(false);
              setFiltering(false);
            }}
            onChange={(event) => {
              onChange(event.target.value);
              setFiltering(true);
              setOpen(true);
              setActive(0);
            }}
            onKeyDown={onKeyDown}
          />
          <button
            type="button"
            className="repo-combo-toggle"
            tabIndex={-1}
            aria-label={m.remote.toggleRepositories}
            aria-expanded={showDropdown}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => {
              if (open) {
                setOpen(false);
              } else {
                inputRef.current?.focus();
                openList();
              }
            }}
          >
            <ChevronDown
              size={16}
              aria-hidden="true"
              className="repo-combo-chevron"
              data-open={showDropdown}
            />
          </button>

          {showDropdown && (
            <ul className="suggest-list repo-combo-list" id={listId} role="listbox">
              {status === "loading" && repositories.length === 0 ? (
                <li className="repo-combo-empty" role="status">
                  {m.remote.loadingRepositories}
                </li>
              ) : shown.length === 0 ? (
                <li className="repo-combo-empty">
                  {m.remote.noMatchingRepositories}
                </li>
              ) : (
                shown.map((repo, index) => (
                  <li
                    key={repo.fullName}
                    id={`${listId}-${index}`}
                    role="option"
                    aria-selected={index === safeActive}
                    className="repo-combo-item"
                    onMouseDown={(event) => event.preventDefault()}
                    onMouseEnter={() => setActive(index)}
                    onClick={() => select(repo)}
                  >
                    <span className="repo-combo-name">{repo.fullName}</span>
                    {repo.private && (
                      <span
                        className="repo-combo-private"
                        title={m.remote.privateRepository}
                      >
                        <Locked size={12} aria-hidden="true" />
                        <span className="sr-only">
                          {m.remote.privateRepository}
                        </span>
                      </span>
                    )}
                  </li>
                ))
              )}
            </ul>
          )}
        </div>
        <button
          type="button"
          className="btn repo-combo-refresh"
          aria-label={m.remote.refreshRepositories}
          title={m.remote.refreshRepositories}
          disabled={status === "loading"}
          onClick={reload}
        >
          <Renew
            size={16}
            aria-hidden="true"
            className={status === "loading" ? "spin" : undefined}
          />
        </button>
      </div>
      {status === "ready" && repositories.length === 0 && (
        <p className="notice">{m.remote.noRepositories}</p>
      )}
      {status === "failed" && (
        <p className="notice error">{m.remote.repositoriesFailed}</p>
      )}
    </div>
  );
}

/**
 * 入力文字でリポジトリ一覧を絞り込む。
 *
 * `owner/name` 全体の先頭一致、またはリポジトリ名（`/` の後ろ）の先頭一致を優先し、
 * それ以外の部分一致を後ろに並べる。
 */
function filterRepositories(
  repositories: readonly GitHubRepository[],
  query: string,
): GitHubRepository[] {
  const needle = query.trim().toLowerCase();
  if (needle === "") return [...repositories];

  const heads: GitHubRepository[] = [];
  const rest: GitHubRepository[] = [];

  for (const repo of repositories) {
    const full = repo.fullName.toLowerCase();
    const slash = full.indexOf("/");
    const name = slash >= 0 ? full.slice(slash + 1) : full;
    if (full.startsWith(needle) || name.startsWith(needle)) {
      heads.push(repo);
    } else if (full.includes(needle)) {
      rest.push(repo);
    }
  }

  return [...heads, ...rest];
}
