import { useMessages } from "../ui/useMessages";
import { isOperator, KEYPAD_KEYS, type KeypadKey } from "./keypad";

/**
 * 金額を打つためのテンキー。右の列は四則演算。
 *
 * 端末のキーボードは出さず、テンキーを自前で描く。
 */

export function Keypad({ onPress }: { onPress(key: KeypadKey): void }) {
  return (
    <div className="keypad">
      {KEYPAD_KEYS.map((key) => (
        <button
          key={key}
          type="button"
          className={isOperator(key) ? "keypad-operator" : undefined}
          onClick={() => onPress(key)}
        >
          {key}
        </button>
      ))}
    </div>
  );
}

/** 一字消す。打ち終わりの行の右端に置く。 */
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
