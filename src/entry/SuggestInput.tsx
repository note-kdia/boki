import { useId, useMemo, useState, type KeyboardEvent } from "react";

import { useComposingText } from "../ui/composingText";

/**
 * 候補を出す入力欄。
 *
 * `datalist` はブラウザが描くので、見た目も並び方も揃えられなかった。同じ
 * 振る舞い — 打ちながら絞れて、候補に無い名前も書ける — を自前で持つ。
 *
 * 候補は促すだけで、閉じた選択肢ではない。新しい勘定科目も通貨も、そのまま
 * 打てば通る。
 */

export type SuggestInputProps = {
  /** 挙げる候補。台帳から採ったもの。 */
  options: readonly string[];
  value: string;
  onChange: (value: string) => void;
  /** 読み上げと、テストからの呼び名。 */
  label: string;
  /** 誤りを指すときの目印 (`EntryFormPage` が DOM の並び順で探す)。 */
  field: string;
  invalid?: boolean;
  placeholder?: string;
  /** 欄から離れたとき。触り終えた欄を覚えるのに使う。 */
  onBlur?: () => void;
  /**
   * まだ何も打っていないときにも候補を出すか。既定は出す。
   *
   * 支払先のように空のままでよい欄では false にする。候補が出ていると Tab がその
   * 一件を選んでしまい、空欄のまま次の欄へ移れないため。
   */
  suggestOnEmpty?: boolean;
};

/** 一度に出す数。多すぎると選ぶより打つほうが早くなる。 */
const LIMIT = 16;

export function SuggestInput({
  options,
  value,
  onChange,
  label,
  field,
  invalid = false,
  placeholder,
  onBlur,
  suggestOnEmpty = true,
}: SuggestInputProps) {
  const listId = useId();
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  // 変換中の字も候補は追う。外に渡すのは確まってから
  const typed = useComposingText(value, onChange);

  const shown = useMemo(
    () =>
      !suggestOnEmpty && typed.text.trim() === ""
        ? []
        : match(options, typed.text),
    [options, typed.text, suggestOnEmpty],
  );
  const visible = open && shown.length > 0;

  const choose = (option: string) => {
    typed.set(option);
    setOpen(false);
    setActive(0);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    // 変換中のキーは変換のもの。確定の Enter で候補を選んでしまわないように
    if (typed.isComposing()) return;

    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (!open) {
        setOpen(true);
        setActive(0);
        return;
      }
      const step = event.key === "ArrowDown" ? 1 : -1;
      setActive((current) => (current + step + shown.length) % shown.length);
      return;
    }

    // 候補を出しているあいだの Enter は、選ぶだけで記入を保存しない
    if (event.key === "Enter" && visible) {
      event.preventDefault();
      choose(shown[active]);
      return;
    }

    // Tab は選んで次の欄へ。移るのはブラウザに任せる (preventDefault しない)
    if (event.key === "Tab" && visible) {
      choose(shown[active]);
      return;
    }

    if (event.key === "Escape" && open) {
      event.preventDefault();
      setOpen(false);
    }
  };

  return (
    <span className="suggest">
      <input
        role="combobox"
        aria-expanded={visible}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={visible ? `${listId}-${active}` : undefined}
        aria-label={label}
        aria-invalid={invalid}
        data-field={field}
        autoComplete="off"
        placeholder={placeholder}
        value={typed.text}
        onChange={(event) => {
          typed.handlers.onChange(event);
          setOpen(true);
          setActive(0);
        }}
        onCompositionStart={typed.handlers.onCompositionStart}
        onCompositionEnd={(event) => {
          typed.handlers.onCompositionEnd(event);
          setOpen(true);
          setActive(0);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => {
          setOpen(false);
          onBlur?.();
        }}
        onKeyDown={onKeyDown}
      />

      {visible && (
        <ul className="suggest-list" id={listId} role="listbox">
          {shown.map((option, index) => (
            <li
              key={option}
              id={`${listId}-${index}`}
              role="option"
              aria-selected={index === active}
              // 押した先で欄から離れてしまうと、選ぶ前に一覧が消える
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => choose(option)}
            >
              {option}
            </li>
          ))}
        </ul>
      )}
    </span>
  );
}

/**
 * 打った字で候補を絞る。頭から一致するものを先に出す。
 *
 * 勘定科目は `Expenses:Food` のように連なるので、途中の語で引きたいこともある
 * (`food` で `Expenses:Food`)。頭一致を先に、それ以外を後に置く。
 */
function match(options: readonly string[], value: string): string[] {
  const text = value.trim().toLowerCase();
  if (text === "") return options.slice(0, LIMIT);

  const heads: string[] = [];
  const rest: string[] = [];
  for (const option of options) {
    const lower = option.toLowerCase();
    if (lower.startsWith(text)) heads.push(option);
    else if (lower.includes(text)) rest.push(option);
  }

  return [...heads, ...rest].slice(0, LIMIT);
}
