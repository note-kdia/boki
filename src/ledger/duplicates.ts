import Decimal from "decimal.js";

import type { AmountValue, DirectiveJson } from "./rustledger";

/**
 * 同じ記入を二度書いてしまった候補を挙げる。
 *
 * 判定は beancount のインポータ (beangulp の `similar.py`) の形をそのまま
 * 借りる。取引ごとに `(勘定科目, 通貨) → 金額` を作り、共通する組で金額が
 * 一致するものが一つでもあり、かつ勘定科目の集合が包含関係にあれば候補とする。
 *
 * 向こうと変えたのは二つ。日付の許容幅は既定で 0 日 (同じ日) にした。向こうの
 * 2 日は銀行の計上日がずれても一致させるためで、手で打つ家計簿には広すぎる
 * (毎日同じ額で買うものが並んで挙がる)。金額の許容も置かない。手で打つ額に
 * 5% の幅を持たせると、780 と 800 のような別物を拾う。
 *
 * 判定に使うのは日付と、勘定科目・通貨ごとの金額。支払先や摘要は打ち方が揺れる
 * ので、条件に入れると重複を見逃す。
 *
 * ここで挙がるのはあくまで候補で、台帳の誤りではない。同じ日に同じ店で同じ額を
 * 二度買うことは実際にあるので、消すかどうかは人が決める。
 */

/** 既定の日付の窓。同じ日に書いたものだけを見る。 */
export const DEFAULT_WINDOW_DAYS = 0;

/** 重複しているとみた二件。台帳での並び順に並ぶ。 */
export type DuplicateCandidate = {
  entry: DirectiveJson;
  /** 先に書いてあるほう。 */
  earlier: DirectiveJson;
};

/**
 * 突き合わせに使う、取引の骨格。
 *
 * 金額を持たない posting (帳尻を台帳に合わせてもらう行) は含めない。書いた側の
 * 勘定科目の集合が、既に台帳にある側の部分集合になり、包含の判定がそのまま
 * 効く。
 */
export type EntrySignature = {
  date: string;
  /** `勘定科目\t通貨` ごとの合計額。金額は桁を正規化した十進数の文字列。 */
  amounts: ReadonlyMap<string, string>;
};

/** 金額を持つ posting。台帳の posting も、記入の下書きも同じ形にして渡す。 */
export type SignedPosting = {
  account: string;
  units?: AmountValue;
};

export function signatureOfPostings(
  date: string,
  postings: readonly SignedPosting[],
): EntrySignature {
  const amounts = new Map<string, string>();
  for (const { account, units } of postings) {
    if (units === undefined) continue;
    const key = `${account}\t${units.currency}`;
    const running = amounts.get(key);
    const number = normalize(units.number);
    amounts.set(
      key,
      running === undefined
        ? number
        : new Decimal(running).plus(number).toString(),
    );
  }
  return { date, amounts };
}

/** 取引以外の directive には骨格が無い (残高や open は二度書いても重複でない)。 */
export function signatureOf(
  directive: DirectiveJson,
): EntrySignature | undefined {
  return directive.type === "transaction"
    ? signatureOfPostings(directive.date, directive.postings)
    : undefined;
}

/** 二つの取引が、同じ記入を二度書いたものに見えるか。 */
export function looksDuplicate(
  left: EntrySignature,
  right: EntrySignature,
  windowDays: number = DEFAULT_WINDOW_DAYS,
): boolean {
  if (daysApart(left.date, right.date) > windowDays) return false;

  // 共通する (勘定科目, 通貨) で額が一致するものが要る
  const matched = [...left.amounts].some(
    ([key, number]) => right.amounts.get(key) === number,
  );
  if (!matched) return false;

  // そのうえで、触っている勘定科目が包含関係にあること。額が一つ揃うだけでは、
  // たまたま同じ額の別の買い物と区別が付かない
  const here = accountsOf(left);
  const there = accountsOf(right);
  return isSubset(here, there) || isSubset(there, here);
}

/**
 * 台帳の中の重複の候補をすべて挙げる。
 *
 * 一件につき、先に書いてあるもののうち最初に当たった一つとだけ組む
 * (beangulp と同じ)。三件並んだときは二組として挙がる。
 *
 * 日付ごとに束ねてから突き合わせるので、同じ日の件数を k として O(n·k)。
 * 家計簿の一日の件数はたかが知れているため、台帳を丸ごと見ても軽い。
 */
export function findDuplicates(
  directives: readonly DirectiveJson[],
  windowDays: number = DEFAULT_WINDOW_DAYS,
): DuplicateCandidate[] {
  const seen: { directive: DirectiveJson; signature: EntrySignature }[] = [];
  const candidates: DuplicateCandidate[] = [];

  for (const directive of directives) {
    const signature = signatureOf(directive);
    if (signature === undefined) continue;

    const earlier = seen.find((other) =>
      looksDuplicate(other.signature, signature, windowDays),
    );
    if (earlier !== undefined) {
      candidates.push({ entry: directive, earlier: earlier.directive });
    }
    seen.push({ directive, signature });

    // 窓から外れたものは、これ以降のどれとも組めない
    while (
      seen.length > 0 &&
      daysApart(seen[0].signature.date, signature.date) > windowDays
    ) {
      seen.shift();
    }
  }

  return candidates;
}

/** これから書く一件が、台帳にあるどれと重なるか。 */
export function duplicatesOf(
  signature: EntrySignature,
  directives: readonly DirectiveJson[],
  windowDays: number = DEFAULT_WINDOW_DAYS,
): DirectiveJson[] {
  return directives.filter((directive) => {
    const other = signatureOf(directive);
    return other !== undefined && looksDuplicate(signature, other, windowDays);
  });
}

/** 触っている勘定科目。通貨は落とす。 */
function accountsOf(signature: EntrySignature): Set<string> {
  return new Set([...signature.amounts.keys()].map((key) => key.split("\t")[0]));
}

function isSubset(here: Set<string>, there: Set<string>): boolean {
  return [...here].every((account) => there.has(account));
}

const DAY = 24 * 60 * 60 * 1000;

/** 日付の隔たり (日)。台帳の日付は `YYYY-MM-DD` で、時刻を持たない。 */
function daysApart(left: string, right: string): number {
  return Math.abs(Date.parse(left) - Date.parse(right)) / DAY;
}

/**
 * 金額を突き合わせられる形に揃える。`4200` と `4,200.00` は同じ額。
 *
 * 桁を保つ `src/journal/amounts.ts` とは向きが逆で、ここでは落とす。表示では
 * 台帳に書いた桁のまま見せたいが、突き合わせでは同じ数を同じ鍵にしたい。
 */
function normalize(number: string): string {
  return new Decimal(number.replace(/[,\s]/g, "")).toString();
}
