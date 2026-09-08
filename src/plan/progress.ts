import type { DateRange } from "../balances/monthRange";
import { plainNumber } from "../journal/amounts";
import type { Measured } from "./consume";
import { elapsedRatio } from "./days";

/**
 * 枠の進み具合。どれだけ使ったかと、どれだけ経ったか。
 *
 * 消費率だけでは、超えそうなのか超えなさそうなのかが分からない。月の半ばで
 * 6 割使っているのは速く、月末に 6 割なら余っている。経過割合を並べて置くと、
 * その差が一目で読める。
 *
 * 比は表示のためだけの数なので `number` で持つ。金額は十進数の文字列のまま
 * 扱い、ここには混ぜない。
 */

export type Pace =
  /** 経過割合の内側。このままなら収まる。 */
  | "under"
  /** 経過割合を追い越している。このままなら超える。 */
  | "over_pace"
  /** もう枠を超えている。 */
  | "over";

export type Progress = {
  /**
   * 実績 / 枠。枠が 0 なら undefined (割れないので比を出さない)。
   *
   * 収入の見込みのように枠が負で立つものでも、実績が同じ向きなら正の比になる。
   */
  spentRatio?: number;
  /** その期間のうち、今日までが占める割合。 */
  elapsedRatio: number;
  pace: Pace;
};

export function progressOf(
  measured: Measured,
  range: DateRange,
  today: string,
): Progress {
  const frame = Number(plainNumber(measured.frame));
  const spent = Number(plainNumber(measured.actual));
  const elapsed = elapsedRatio(range, today);

  if (frame === 0) {
    // 枠が無いのに使っている。比は出せないが、超えていることは言える
    return {
      elapsedRatio: elapsed,
      pace: spent === 0 ? "under" : "over",
    };
  }

  const ratio = spent / frame;
  return {
    spentRatio: ratio,
    elapsedRatio: elapsed,
    pace: ratio > 1 ? "over" : ratio > elapsed ? "over_pace" : "under",
  };
}
