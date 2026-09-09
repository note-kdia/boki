import Decimal from "decimal.js";

import { groupDigits } from "../journal/amounts";
import { stripGrouping } from "./draft";

/**
 * テンキーの打鍵。押した字を、いま出ている金額にどう足すか。
 *
 * 金額は打った文字列のまま持つ (`EntryDraft` と同じ)。ここでするのは字を
 * 足し引きすることだけで、数として読めるかは `validateDraft` が見る。
 *
 * 右の列は四則演算にしてある。買ったものを足し合わせる、割り勘で割る、と
 * いった計算は記入の手前でよく要るので、電卓を出さずに済ませる。式はそのまま
 * 金額の欄に出し、次の段へ移るときに `evaluate` で畳む。
 */

export const KEYPAD_KEYS = [
  "7",
  "8",
  "9",
  "÷",
  "4",
  "5",
  "6",
  "×",
  "1",
  "2",
  "3",
  "−",
  "00",
  "0",
  ".",
  "+",
] as const;

export type KeypadKey = (typeof KEYPAD_KEYS)[number] | "backspace";

const OPERATORS = ["÷", "×", "−", "+"] as const;

type Operator = (typeof OPERATORS)[number];

export function isOperator(key: string): key is Operator {
  return (OPERATORS as readonly string[]).includes(key);
}

/**
 * 打った式を、台帳の表示形式で出す。
 *
 * 桁区切りは台帳が決める (`custom "boki-option" "commodity_format"`)。仕訳帳や
 * 計算書と同じ見え方にして、打っている金額をそのまま見比べられるようにする。
 *
 * 掛かるのは表示だけで、持っている文字列は打ったままにしておく (桁区切りは
 * `stripGrouping` で外れるので、テキストに直すときも計算のときも困らない)。
 * 区切りを入れるのは項ごとで、小数点から後ろは動かさない (打ちかけの `12.` も
 * `1.50` の末尾の 0 も、打った字のまま残る)。
 */
export function showAmount(expression: string, separator: string): string {
  return expression
    .split(/([÷×−+])/)
    .map((part) => (isOperator(part) ? part : groupDigits(part, separator)))
    .join("");
}

/** 式が畳まれていないか。畳むまでは金額ではなく式なので、次の段へは進めない。 */
export function hasOperator(amount: string): boolean {
  return [...amount].some(isOperator);
}

/** いま打っている項 (最後の演算子より後ろ)。頭の 0 と小数点はこの中で見る。 */
function lastTerm(amount: string): string {
  return amount.split(/[÷×−+]/).pop() ?? "";
}

export function pressKey(amount: string, key: KeypadKey): string {
  if (key === "backspace") return amount.slice(0, -1);

  if (isOperator(key)) {
    // 何も打っていないうちは演算子だけ置けない
    if (amount === "") return amount;
    // 続けて押したら打ち替える。小数点のあとも同じ (1. + × → 1×)
    const tail = amount.slice(-1);
    if (isOperator(tail) || tail === ".") return amount.slice(0, -1) + key;
    return amount + key;
  }

  if (key === ".") {
    const term = lastTerm(amount);
    if (term.includes(".")) return amount;
    return term === "" ? `${amount}0.` : `${amount}.`;
  }

  return [...key].reduce(appendDigit, amount);
}

function appendDigit(amount: string, digit: string): string {
  // 頭の 0 は打ち替える。1200 のつもりが 01200 にならないように
  return lastTerm(amount) === "0" ? amount.slice(0, -1) + digit : amount + digit;
}

/**
 * 打った式を一つの数にする。
 *
 * 電卓と同じく、優先順位は見ずに左から順に畳む。書きかけの末尾 (演算子や
 * 小数点) は無かったことにする。割り切れないときは小数第二位で丸める
 * (通貨の最小単位はふつうそこまで)。
 *
 * 数にならないとき (0 で割ったなど) は空にする。式のまま次の段へ持っていくと、
 * 保存できない金額を抱えたまま先に進むことになるため。
 */
export function evaluate(expression: string): string {
  const tokens = expression.split(/([÷×−+])/).filter((token) => token !== "");
  if (tokens.length === 0) return "";

  let total = number(tokens[0]);
  for (let at = 1; at + 1 < tokens.length; at += 2) {
    const right = number(tokens[at + 1]);
    if (total === undefined || right === undefined) return "";
    total = apply(total, tokens[at], right);
  }

  if (total === undefined || !total.isFinite()) return "";
  return total.toDecimalPlaces(2).toString();
}

function number(token: string): Decimal | undefined {
  // 書きかけの小数点 (12.) は打ち終えていない字として落とす。桁区切りは、
  // 詳細のフォームで打った金額を持ってきたときに混じる
  const text = stripGrouping(token).replace(/\.$/, "");
  if (text === "" || isOperator(text)) return undefined;
  try {
    const value = new Decimal(text);
    return value.isNaN() ? undefined : value;
  } catch {
    return undefined;
  }
}

function apply(left: Decimal, operator: string, right: Decimal): Decimal {
  switch (operator) {
    case "÷":
      return right.isZero() ? new Decimal(NaN) : left.div(right);
    case "×":
      return left.times(right);
    case "−":
      return left.minus(right);
    default:
      return left.plus(right);
  }
}
