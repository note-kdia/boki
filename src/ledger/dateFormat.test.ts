import { describe, expect, it } from "vitest";

import { DEFAULT_BOKI_OPTIONS } from "./bokiOptions";
import {
  dateColumns,
  formatDate,
  parseDateFormat,
  parseDateFormatWithoutYear,
  SAMPLE_DATE,
  showDate,
  type DateFormat,
} from "./dateFormat";

/**
 * 日付の書き方を、基準日 (1987-06-24) の見本で決める仕様。
 *
 * 台帳のテキストは常に `YYYY-MM-DD` で、ここで決まるのは画面に出す形だけ。
 * 見本は人が手で書くので、読めない見本は誤りにせず、読めないと返す。
 */

/** 読める見本として組み立てる。読めない見本を渡すのは、この関数の使い方の誤り。 */
function format(sample: string): DateFormat {
  const parsed = parseDateFormat(sample);
  if (parsed === undefined) throw new Error(`見本として読めない: ${sample}`);
  return parsed;
}

/** 見本のとおりに書いたら、2026-01-05 がどう出るか。 */
function shown(sample: string, date = "2026-01-05"): string {
  return formatDate(date, format(sample));
}

describe("見本から日付の書き方を決める", () => {
  it("区切りは見本に書いた字がそのまま出る", () => {
    expect(shown("1987-06-24")).toBe("2026-01-05");
    expect(shown("1987/06/24")).toBe("2026/01/05");
    expect(shown("1987.06.24")).toBe("2026.01.05");
    // 記号でなくてもよい。数字でない字はすべて区切りとして扱う
    expect(shown("1987年06月24日")).toBe("2026年01月05日");
  });

  it("年月日の並びも見本のまま", () => {
    expect(shown("24/06/1987")).toBe("05/01/2026");
    expect(shown("06/24/1987")).toBe("01/05/2026");
  });

  it("2 桁で書いた年は、下二桁だけになる", () => {
    expect(shown("87-06-24")).toBe("26-01-05");
  });

  it("月をゼロで詰めなければ、日も詰めない", () => {
    // 見本の日は必ず 24 なので、日の詰め方は月に合わせる
    expect(shown("1987/6/24")).toBe("2026/1/5");
    expect(shown("1987年6月24日")).toBe("2026年1月5日");
  });

  it("二桁になる月日は、詰め方によらず同じ", () => {
    expect(shown("1987/6/24", "2026-12-31")).toBe("2026/12/31");
    expect(shown("1987/06/24", "2026-12-31")).toBe("2026/12/31");
  });

  it("既定の見本は、台帳のテキストと同じ ISO", () => {
    expect(SAMPLE_DATE).toBe("1987-06-24");
    expect(DEFAULT_BOKI_OPTIONS.dateFormat).toBe(SAMPLE_DATE);
    // 既定の形は見本を読んだ結果と一致する (書き下しがずれていないこと)
    expect(DEFAULT_BOKI_OPTIONS.dates.full).toEqual(parseDateFormat(SAMPLE_DATE));
    expect(shown(SAMPLE_DATE)).toBe("2026-01-05");
  });
});

describe("曜日", () => {
  it("基準日の曜日 (水) を書いた綴りで、その日の曜日が出る", () => {
    // 2026-01-05 は月曜
    expect(shown("1987-06-24 (水)")).toBe("2026-01-05 (月)");
    expect(shown("1987年6月24日(水曜日)")).toBe("2026年1月5日(月曜日)");
    expect(shown("Wed 1987/6/24")).toBe("Mon 2026/1/5");
    expect(shown("Wednesday, 1987/6/24")).toBe("Monday, 2026/1/5");
    expect(shown("水曜 1987-06-24")).toBe("月曜 2026-01-05");
  });

  it("区切りとしての「日」は曜日と読まれない", () => {
    // 当てるのは水曜の綴りだけ。日曜の「日」は区切りのまま
    expect(shown("1987年6月24日")).toBe("2026年1月5日");
  });

  it("曜日は台帳の日付から計算する (時差で一日ずれない)", () => {
    expect(shown("1987-06-24 (水)", "2026-01-01")).toBe("2026-01-01 (木)");
    expect(shown("1987-06-24 (水)", "2026-12-31")).toBe("2026-12-31 (木)");
  });

  it("曜日を二度書いた見本は読めない", () => {
    expect(parseDateFormat("水 1987-06-24 (水)")).toBeUndefined();
  });
});

describe("日付の桁の幅", () => {
  it("いちばん長くなる書き方の字数で決まる", () => {
    // YYYY-MM-DD は 10 字
    expect(dateColumns({ full: format("1987-06-24") })).toBe(10);
    // 詰めない見本でも、12 月や 31 日は二桁になる
    expect(dateColumns({ full: format("1987/6/24") })).toBe(10);
    // 全角は二つぶん (1987 + 年年 + 月月 + 日日 + 二桁の月 + 二桁の日)
    expect(dateColumns({ full: format("1987年6月24日") })).toBe(14);
    // 曜日は、その綴り方でいちばん長い名前で数える (短い綴りはどれも 3 字)
    expect(dateColumns({ full: format("Wed 1987-06-24") })).toBe(14);
    // 長い綴りは Wednesday の 9 字
    expect(dateColumns({ full: format("Wednesday, 1987-06-24") })).toBe(21);
  });

  it("今年だけの形が長ければ、そちらに合わせる", () => {
    const full = format("1987-06-24");
    const thisYear = parseDateFormatWithoutYear("6月24日 (水曜日)");
    expect(thisYear).toBeDefined();
    if (thisYear === undefined) return;

    // 年つき (10) より、曜日つきの短い形 (2+2+2+2+1+1+6+1 = 17) のほうが長い
    expect(dateColumns({ full, thisYear })).toBe(17);
  });
});

describe("読めない見本", () => {
  it("基準日と違う日を書かれたら読めない", () => {
    // 25 は基準日に無い。区切りとして読み流すと、日付でない字が混ざる
    expect(parseDateFormat("1987-06-25")).toBeUndefined();
    expect(parseDateFormat("2026-01-05")).toBeUndefined();
  });

  it("年月日のどれかが欠けていたら読めない", () => {
    expect(parseDateFormat("06/24")).toBeUndefined();
    expect(parseDateFormat("1987-06")).toBeUndefined();
    expect(parseDateFormat("日付")).toBeUndefined();
  });

  it("同じ場が二度出てくる見本は読めない", () => {
    expect(parseDateFormat("1987-06-24-24")).toBeUndefined();
    expect(parseDateFormat("1987-87-06-24")).toBeUndefined();
  });

  it("台帳の日付として読めない字は、そのまま出す", () => {
    expect(formatDate("2026-1-5", format("1987/06/24"))).toBe("2026-1-5");
  });
});

describe("今年の日付だけ年を省く", () => {
  const shortFormat = (sample: string): DateFormat => {
    const parsed = parseDateFormatWithoutYear(sample);
    if (parsed === undefined) throw new Error(`見本として読めない: ${sample}`);
    return parsed;
  };

  it("年を省いた見本は、今年の日付にだけ効く", () => {
    const formats = {
      full: format("1987/06/24"),
      thisYear: shortFormat("6/24"),
    };

    expect(showDate("2026-01-05", formats, 2026)).toBe("1/5");
    // 去年の記録は年つきのまま。年の無い日付が今年だと読める
    expect(showDate("2025-12-31", formats, 2026)).toBe("2025/12/31");
  });

  it("年を省いた見本が無ければ、いつでも年つきで出る", () => {
    expect(showDate("2026-01-05", { full: format("1987/06/24") }, 2026)).toBe(
      "2026/01/05",
    );
  });

  it("年の入った見本は、今年だけの形としては読めない", () => {
    expect(parseDateFormatWithoutYear("1987/06/24")).toBeUndefined();
    expect(parseDateFormatWithoutYear("87/06/24")).toBeUndefined();
  });
});
