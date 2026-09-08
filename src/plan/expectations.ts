import { isPositive, sumByCurrency } from "../journal/amounts";
import { isForecast } from "../ledger/forecast";
import type {
  AmountValue,
  DirectiveJson,
  SourceLocationJson,
} from "../ledger/rustledger";

/**
 * 台帳に書かれた計画を、期待として読む。
 *
 * 予算と見込みを別のものにしない。どちらも `#` を付けた取引で、違うのは
 * 期間の長さだけ。`until:` を書けば期間の枠になり、書かなければ日付の決まった
 * 一度きりの見込みになる。詳しくは `plans/budget_forecast.md`。
 *
 *     2026-09-12 # "箱根の旅行"
 *       until: 2026-09-14
 *       Expenses:Trip        50000 JPY
 *       Assets:Bank:Yucho
 *
 * 見込みの取引は仮想の取引として読む。実績の集計が posting を勘定科目ごとに
 * 足し上げるのと同じように、期待も勘定科目と範囲ごとに足し上げたもの。だから
 * 内訳を一件で書いても、親を先に書いて後から付け替えても、同じ期待になる。
 *
 * 読めない `until:` は台帳の誤りにしない。編集中には当たり前に起きるので、
 * 点の見込みとして扱い、無視した記録として返す。
 */

/** posting のメタデータではなく、取引に書く。範囲は取引ぜんたいのもの。 */
export const UNTIL_KEY = "until";

/** ある勘定科目に、この期間、これだけ。 */
export type Expectation = {
  account: string;
  /** 範囲の始まり。取引の日付。両端を含む。 */
  from: string;
  /** 範囲の終わり。`until:` が無ければ `from` と同じ日。両端を含む。 */
  to: string;
  /** 通貨ごとに一つ。 */
  amounts: AmountValue[];
};

/** 効かせられなかった `until:`。文言は画面側で訳す。 */
export type IgnoredUntil = {
  /** 書いてあった値。直す場所を指せるように、そのまま持つ。 */
  value: string;
  reason: "not_a_date" | "before_start";
  location?: SourceLocationJson;
};

export type ExpectationsView = {
  expectations: Expectation[];
  ignored: IgnoredUntil[];
};

export function readExpectations(
  directives: readonly DirectiveJson[],
): ExpectationsView {
  // 勘定科目と範囲が同じものは、一つの期待に足し合わさる
  type Group = { key: Omit<Expectation, "amounts">; amounts: AmountValue[] };
  const grouped = new Map<string, Group>();
  const ignored: IgnoredUntil[] = [];

  for (const directive of directives) {
    if (!isForecast(directive) || directive.type !== "transaction") continue;

    const range = rangeOf(directive, ignored);
    for (const posting of directive.postings ?? []) {
      // 金額の埋まっていない posting は、釣り合っていない書きかけのもの
      if (posting.units === undefined) continue;

      const key = `${posting.account}\n${range.from}\n${range.to}`;
      const found = grouped.get(key);
      if (found === undefined) {
        grouped.set(key, {
          key: { account: posting.account, ...range },
          amounts: [posting.units],
        });
        continue;
      }
      found.amounts.push(posting.units);
    }
  }

  const expectations: Expectation[] = [];
  for (const { key, amounts } of grouped.values()) {
    // 内訳の付け替えだけが書かれていると合計が負になる。枠にはしない
    const positive = sumByCurrency(amounts).filter((amount) =>
      isPositive(amount.number),
    );
    if (positive.length > 0) expectations.push({ ...key, amounts: positive });
  }

  return { expectations, ignored };
}

/** その取引の期待が広がる範囲。読めない `until:` はその日一日に落とす。 */
function rangeOf(
  directive: Extract<DirectiveJson, { type: "transaction" }>,
  ignored: IgnoredUntil[],
): { from: string; to: string } {
  const from = directive.date;
  const until = directive.meta?.[UNTIL_KEY];
  if (until === undefined || until === null) return { from, to: from };

  // 日付として書けば文字列で届く。数値や真偽値で書かれたものも同じ扱いにする
  const value = typeof until === "string" ? until : String(until);
  if (!isDay(value)) {
    ignored.push({ value, reason: "not_a_date", location: directive.location });
    return { from, to: from };
  }
  if (value < from) {
    ignored.push({
      value,
      reason: "before_start",
      location: directive.location,
    });
    return { from, to: from };
  }
  return { from, to: value };
}

/** 暦にある日か。`2026-02-31` のような綴りを弾く。 */
function isDay(text: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return false;
  return new Date(`${text}T00:00:00Z`).toISOString().startsWith(text);
}
