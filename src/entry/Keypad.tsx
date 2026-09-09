import { useMessages } from "../ui/useMessages";
import { KEYPAD_DIGITS, type KeypadKey } from "./keypad";

/**
 * 金額を打つためのテンキー。
 *
 * 端末のキーボードは出さない。出すと画面の半分を覆い、金額と「次へ」の位置が
 * 端末ごとに動いてしまう。自分で描けば、打つところと次に押すところが常に同じ
 * 場所にある。
 */

export function Keypad({ onPress }: { onPress(key: KeypadKey): void }) {
  return (
    <div className="keypad">
      {KEYPAD_DIGITS.map((key) => (
        <button key={key} type="button" onClick={() => onPress(key)}>
          {key}
        </button>
      ))}
    </div>
  );
}

/** 一字消す。金額のすぐ脇に置くので、テンキーの外に出してある。 */
export function BackspaceButton({ onPress }: { onPress(): void }) {
  const m = useMessages();

  return (
    <button
      type="button"
      className="keypad-backspace"
      aria-label={m.entry.simple.backspace}
      onClick={onPress}
    >
      ⌫
    </button>
  );
}
