import Decimal from "decimal.js";

import type { DirectiveJson } from "../ledger/rustledger";

/**
 * その行が、台帳のどの取引と重なっているか。
 *
 * 見るのは、その行が動かす口座に、同じ日・同じ額の posting があるかどうか
 * だけ。摘要も相手科目も見ない。摘要は台帳に書くときに整える (正規化する、
 * ルールで payee を付け替える) ので明細の文字列とは一致しなくなるし、相手科目は
 * 取り込む前にはまだ決まっていない。人がこれから選ぶものを判定の材料にはできない。
 *
 * 日付は日単位で合わせ、窓は持たない。同じ明細をもう一度落とせば日付は同じで、
 * ずれるとしたら口座を跨いだときだが、そのときは口座が違うので元々当たらない。
 *
 * 一行ずつではなく件数で数える。同じ日に同じ額の買い物が本当に何度も並ぶので
 * (自販機の 200 円が一日に何度も出る)、一行ずつ突き合わせると、一行取り込んだ
 * だけで残りが全部取り込み済みに見える。
 *
 * 見込み (`#`) の取引も数える。除かない。家賃の見込みと実際の引き落としが
 * 同じ日・同じ額なら、それは重なりとして挙がってほしい。見込みが実績になった
 * ということなので、見込みの側を片付ける作業が要る (`plans/forecast.md`)。
 * ただし人がすることは実績どうしの重なりとは違うので、真偽ではなく重なった
 * 取引そのものを返し、どちらなのかは呼ぶ側が `flag` を見て決める。
 *
 * `duplicatesOf` (`src/ledger/duplicates.ts`) とは別物。あちらは手で打った記入が
 * 二重になっていないかを、勘定科目の集合の包含まで見て判じる。ここで要るのは
 * 一つの口座の一つの額だけ。
 */

/** 突き合わせる一件分。CSV の行からも、台帳の posting からも同じ形にする。 */
export type ImportKey = {
  /**
   * その行が動かす口座。
   *
   * 一枚の明細が複数の口座を混ぜることがあるので (`profile.accounts`)、鍵に持つ。
   * 口座ごとに数え分ける仕事は、これで `keyOf` の中だけに収まる。
   */
  account: string;
  /** `YYYY-MM-DD`。 */
  date: string;
  /** 口座から見た符号つきの額。桁は正規化して持つ。 */
  number: string;
  currency: string;
};

/** 台帳にある取引を、突き合わせの鍵で引けるようにしたもの。 */
export type LedgerMatches = ReadonlyMap<string, DirectiveJson[]>;

/**
 * 台帳から、これらの口座を動かした取引を鍵ごとに集める。
 *
 * 口座を複数受けるのは、一枚の明細が複数の口座を混ぜることがあるため。鍵に口座が
 * 入っているので、集めたものは口座ごとに混ざらない。
 *
 * 取引以外の directive (balance、pad) は数えない。明細の一行として書いたもの
 * ではないため。
 */
export function indexLedger(
  directives: readonly DirectiveJson[],
  accounts: readonly string[],
): LedgerMatches {
  const wanted = new Set(accounts);
  const found = new Map<string, DirectiveJson[]>();

  for (const directive of directives) {
    if (directive.type !== "transaction") continue;
    for (const posting of directive.postings) {
      if (!wanted.has(posting.account) || posting.units === undefined) continue;
      const key = keyOf({
        account: posting.account,
        date: directive.date,
        number: posting.units.number,
        currency: posting.units.currency,
      });
      found.set(key, [...(found.get(key) ?? []), directive]);
    }
  }

  return found;
}

/**
 * 行ごとに、重なった台帳の取引を返す。並びは渡した行のまま。
 *
 * 同じ鍵の行が n 行あり、台帳に m 件あるなら、先の m 行が重なったことになる。
 * どの行を重なりとみなすかに意味は無い (中身が同じなので)。人が見るのは、その
 * 鍵であと何行残っているか。
 *
 * 金額を読めなかった行は `undefined` を渡す。取り込めない行なので、重なりも
 * 返さない。
 */
export function matchRows(
  rows: readonly (ImportKey | undefined)[],
  ledger: LedgerMatches,
): (DirectiveJson | undefined)[] {
  const remaining = new Map([...ledger].map(([key, found]) => [key, [...found]]));

  return rows.map((row) => {
    if (row === undefined) return undefined;
    return remaining.get(keyOf(row))?.shift();
  });
}

/**
 * 突き合わせの鍵。`4200` と `4,200.00` は同じ額として扱う。
 *
 * 台帳のテキストは桁を保って書かれるが (`journal/amounts.ts`)、突き合わせでは
 * 同じ数を同じ鍵にしたい。`duplicates.ts` と同じ向き。
 */
function keyOf({ account, date, number, currency }: ImportKey): string {
  return `${account}\t${date}\t${normalize(number)}\t${currency}`;
}

function normalize(number: string): string {
  return new Decimal(number.replace(/[,\s]/g, "")).toString();
}
