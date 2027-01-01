import { Add } from "@carbon/icons-react";
import { useEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";

import { useMessages } from "./useMessages";
import { useSoftKeyboardVisible } from "./softKeyboard";

/** スクロールの向きがこれだけ続いたら、隠す・出すを切り替える (px)。 */
const SCROLL_TOLERANCE = 14;
/** ページの先頭からこの範囲では、スクロールの向きによらず出す (px)。 */
const ALWAYS_SHOWN_TOP = 56;

/**
 * ページを下へスクロールしている間は真、上へスクロールすると偽 (Loam 準拠)。
 * iOS で上端・下端を越えてバウンスしている間の位置は無視し、ページ遷移で偽に戻す。
 */
function useHiddenByScrollingDown(): boolean {
  const { key } = useLocation();
  const [hidden, setHidden] = useState(false);
  const hiddenRef = useRef(false);
  const turnRef = useRef(0);

  useEffect(() => {
    const set = (next: boolean) => {
      hiddenRef.current = next;
      setHidden(next);
    };
    set(false);
    turnRef.current = window.scrollY;

    const onScroll = () => {
      const y = window.scrollY;
      const bottom =
        document.documentElement.scrollHeight - window.innerHeight;
      if (y < 0 || y > bottom) return;
      if (y <= ALWAYS_SHOWN_TOP) {
        set(false);
        turnRef.current = y;
        return;
      }
      const hiding = hiddenRef.current;
      if (hiding ? y > turnRef.current : y < turnRef.current) {
        turnRef.current = y;
      } else if (Math.abs(y - turnRef.current) > SCROLL_TOLERANCE) {
        set(!hiding);
        turnRef.current = y;
      }
    };

    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, [key]);

  return hidden;
}

/**
 * スマホ画面右下に固定配置する「+」ボタン (Loam `ActionFab` の使い味に準拠)。
 *
 * タップで簡易入力 (`/new`) を開く。`/new` 表示中・ドロワー展開中・モーダル表示中・
 * ソフトウェアキーボード表示中は描画しない。下方向スクロール時は画面下へ滑らせて退避する。
 */
export function ActionFab({ suppressed }: { suppressed: boolean }) {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const m = useMessages();
  const keyboardVisible = useSoftKeyboardVisible();
  const scrolledAway = useHiddenByScrollingDown();

  if (suppressed || keyboardVisible || pathname === "/new") return null;

  return (
    <div
      className="action-fab-root"
      data-hidden={String(scrolledAway)}
      aria-hidden={scrolledAway || undefined}
      inert={scrolledAway}
    >
      <button
        type="button"
        className="action-fab"
        aria-label={m.entry.add}
        title={m.entry.add}
        onClick={() => navigate("/new")}
      >
        <Add size={24} aria-hidden="true" />
      </button>
    </div>
  );
}
