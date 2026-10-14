import Decimal from "decimal.js";

import type { AmountValue } from "../ledger/rustledger";

/**
 * 金額の足し算。
 *
 * beancount の金額は任意精度の十進数で、rustledger からは文字列で来る。
 * `Number` に通すと 0.1 + 0.2 が 0.30000000000000004 になり、台帳の数字と
 * 合わなくなるので、decimal.js で計算する。
 *
 * 桁は落とさないだけでなく、書いた桁数も保つ。`1.50 + 2.5` は `4.00` と出す。
 * decimal.js は末尾の 0 を落とすので、足したもののうち最も細かい小数点以下の
 * 桁数に揃え直している。台帳に書いた金額と見比べられるようにするため。
 */

/** 通貨ごとに合計する。通貨の並びは最初に現れた順。 */
export function sumByCurrency(amounts: readonly AmountValue[]): AmountValue[] {
  const totals = new Map<string, string>();
  for (const { number, currency } of amounts) {
    const running = totals.get(currency);
    totals.set(currency, running === undefined ? number : add(running, number));
  }
  return [...totals].map(([currency, number]) => ({ number, currency }));
}

/** 十進数の文字列どうしを、桁を落とさずに足す。 */
export function add(left: string, right: string): string {
  const a = plainNumber(left);
  const b = plainNumber(right);
  const scale = Math.max(scaleOf(a), scaleOf(b));
  return new Decimal(a).plus(b).toFixed(scale);
}

/**
 * 正の金額か。
 *
 * 0 と負を落とすところで使う。予算枠は、勘定科目ごとに posting を足し上げた
 * 合計で決まるので、内訳の付け替えだけが書かれていると合計が負になる
 * (`src/plan/expectations.ts`)。
 */
export function isPositive(number: string): boolean {
  return new Decimal(plainNumber(number)).greaterThan(0);
}

/** 相殺しきって残らなかった金額か。 */
export function isZero(number: string): boolean {
  return new Decimal(plainNumber(number)).isZero();
}

/**
 * 符号を反転する。桁は `add` と同じく落とさない。
 *
 * 台帳では収入・負債・純資産が負の額で記録される。計算書として読むときだけ正に
 * 直す (`src/balances/statement.ts`)。台帳の数字そのものは動かさない。
 */
export function negate(number: string): string {
  const value = plainNumber(number);
  return new Decimal(value).negated().toFixed(scaleOf(value));
}

/** 台帳には桁区切り付きの `1,000.00` も書ける。計算に回す前に外す。 */
export function plainNumber(text: string): string {
  return text.replace(/[,\s]/g, "");
}

/** 小数点以下の桁数。decimal.js は末尾の 0 を落とすので、文字列から数える。 */
export function scaleOf(text: string): number {
  const point = text.indexOf(".");
  return point < 0 ? 0 : text.length - point - 1;
}

/**
 * 桁区切りを入れる。区切り文字が空なら台帳のテキストのまま返す。
 *
 * 足すのは千の位の区切りだけで、小数部は台帳のまま残す。利用者が台帳に書いてある
 * 数字と見比べられるようにするため。
 */
export function groupDigits(number: string, separator: string): string {
  if (separator === "") return number;

  const point = number.indexOf(".");
  const head = point < 0 ? number : number.slice(0, point);
  const tail = point < 0 ? "" : number.slice(point);
  const sign = head.startsWith("-") ? "-" : "";
  const digits = sign === "" ? head : head.slice(1);

  return `${sign}${digits.replace(/\B(?=(\d{3})+$)/g, separator)}${tail}`;
}
