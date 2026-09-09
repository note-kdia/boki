/**
 * テンキーの打鍵。押した字を、いま出ている金額にどう足すか。
 *
 * 金額は打った文字列のまま持つ (`EntryDraft` と同じ)。ここでするのは字を
 * 足し引きすることだけで、数として読めるかは `validateDraft` が見る。
 */

export const KEYPAD_DIGITS = [
  "7",
  "8",
  "9",
  "4",
  "5",
  "6",
  "1",
  "2",
  "3",
  "0",
  "00",
  ".",
] as const;

export type KeypadKey = (typeof KEYPAD_DIGITS)[number] | "backspace";

export function pressKey(amount: string, key: KeypadKey): string {
  switch (key) {
    case "backspace":
      return amount.slice(0, -1);
    case ".":
      // 小数点は一つだけ。何も打っていなければ 0 から始める
      if (amount.includes(".")) return amount;
      return amount === "" ? "0." : `${amount}.`;
    case "00":
      return pressKey(pressKey(amount, "0"), "0");
    default:
      // 頭の 0 は打ち替える。1200 のつもりが 01200 にならないように
      return amount === "0" ? key : amount + key;
  }
}
