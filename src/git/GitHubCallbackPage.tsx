import { useEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";

import { useMessages } from "../ui/useMessages";
import { finishLogin } from "./githubLogin";

/** GitHub から戻ってくる画面。済んだら、ログインを始めた画面へ移る。 */
export function GitHubCallbackPage() {
  const m = useMessages();
  const { search } = useLocation();
  const navigate = useNavigate();
  const [failure, setFailure] = useState<string | undefined>(undefined);
  // コードは一度しか使えない。StrictMode が効果を二度走らせても一度だけにする
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    finishLogin(search)
      // 使い終えたコードの付いた URL を、履歴に残さない
      .then((returnTo) => navigate(returnTo, { replace: true }))
      .catch((error: unknown) =>
        setFailure(error instanceof Error ? error.message : String(error)),
      );
  }, [navigate, search]);

  if (failure === undefined) {
    return <p className="notice">{m.remote.loggingIn}</p>;
  }
  return (
    <>
      <p className="notice error">{failure}</p>
      <p className="notice">
        <Link to="/git">{m.remote.backToGit}</Link>
      </p>
    </>
  );
}
