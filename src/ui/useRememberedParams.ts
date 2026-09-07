import { useLayoutEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";

import { readLocal, writeLocal } from "./localMemory";

/**
 * 絞り込みの条件を、URL に置きつつ前回のものを覚えておく。
 *
 * 正は URL。リロードしても、他の画面から戻っても同じ見え方になり、条件を
 * そのまま人に渡せる。そのうえで前回の条件を localStorage に覚えておき、
 * 条件の付いていない URL で開いたときだけ戻す。URL が条件を持っていれば
 * そちらが勝つ (他の画面から渡された条件や、人からもらった URL を、覚えて
 * いるもので上書きしない)。
 *
 * 覚えるのは人が欄を触ったときだけ (`remember`)。描くたびに覚えると、他の
 * 画面から渡された条件や、戻した条件そのものまで覚えてしまう。
 */
export function useRememberedParams(
  key: string,
): [URLSearchParams, (next: URLSearchParams) => void] {
  const [params, setParams] = useSearchParams();

  /**
   * 条件の付いていない URL で開いたときに戻す、前回の条件。
   *
   * URL に入れるのを待たず、最初の描画からこれを条件として使う。react-router の
   * `setParams` は transition なので、描く前には流し込まれない。効果を待つと、
   * 条件なしの一覧が一度描かれてちらつく。
   */
  const [restored, setRestored] = useState(() =>
    params.toString() === "" ? (readLocal(key) ?? "") : "",
  );
  // URL にも入れる。条件をそのまま人に渡せる状態は保つ。履歴には積まない
  useLayoutEffect(() => {
    if (restored === "") return;
    setParams(new URLSearchParams(restored), { replace: true });
  }, [restored, setParams]);

  // 戻した条件が URL に入るまでのあいだだけ、覚えているほうを見る
  const effective = useMemo(
    () =>
      restored !== "" && params.toString() === ""
        ? new URLSearchParams(restored)
        : params,
    [params, restored],
  );

  const remember = (next: URLSearchParams) => {
    // 人が触ったからには、戻すものはもう無い (消したときに戻ってこないように)
    setRestored("");
    writeLocal(key, next.toString());
    setParams(next, { replace: true });
  };

  return [effective, remember];
}
