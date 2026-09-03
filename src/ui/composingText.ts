import {
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type CompositionEvent,
} from "react";

/**
 * 打っている途中の字を、入力欄の側で持つ。
 *
 * 値が外 (URL や台帳) から戻ってくるまでに間がある入力欄は、変換中 (IME) に
 * 古い値を書き戻してしまう。ブラウザは変換中の字を入れ直すので、「あいう」と
 * 打って「ああいあいう」になる。見えている字はここで持ち、外へ渡すのは変換が
 * 確まってからにする。
 */
export function useComposingText(
  value: string,
  onChange: (value: string) => void,
) {
  const [text, setText] = useState(value);
  const composing = useRef(false);

  // 外から値が変わったとき (条件を消す、URL で開き直す) は、そちらに合わせる
  useEffect(() => {
    if (!composing.current) setText(value);
  }, [value]);

  /** 見えている字を決め、外にも渡す。候補を選んだときにも使う。 */
  const set = (next: string) => {
    setText(next);
    onChange(next);
  };

  return {
    text,
    set,
    /** 変換中か。確まる前の Enter を、選ぶ操作と取り違えないために見る。 */
    isComposing: () => composing.current,
    handlers: {
      onChange: (event: ChangeEvent<HTMLInputElement>) => {
        // 変換中は、見えている字を持つだけ
        if (composing.current) setText(event.target.value);
        else set(event.target.value);
      },
      onCompositionStart: () => {
        composing.current = true;
      },
      onCompositionEnd: (event: CompositionEvent<HTMLInputElement>) => {
        composing.current = false;
        set(event.currentTarget.value);
      },
    },
  };
}
