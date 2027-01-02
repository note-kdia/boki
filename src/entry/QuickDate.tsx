import { Calendar } from "@carbon/icons-react";
import type { RefObject } from "react";

import { useMessages } from "../ui/useMessages";

/**
 * 日付を今日・昨日・それ以外から選ぶ、三つのボタン。
 *
 * それ以外のボタンには、透明にした日付の入力欄を重ねてある。指で押すと入力欄が
 * 直接受けるので、どのモバイルブラウザでも端末の日付選択が開く。
 */
export function QuickDate({
  ref,
  value,
  onChange,
}: {
  /** 日付の入力欄。日付に誤りがあるとき、ここに焦点を移す。 */
  ref: RefObject<HTMLInputElement | null>;
  /** `YYYY-MM-DD`。入力欄を消すと空になる。 */
  value: string;
  onChange(date: string): void;
}) {
  const m = useMessages();
  const today = isoDaysAgo(0);
  const yesterday = isoDaysAgo(1);
  const other = value !== "" && value !== today && value !== yesterday;
  const shown = other ? shortDate(value, today) : undefined;

  const openPicker = () => {
    const input = ref.current;
    if (input === null) return;
    try {
      input.showPicker();
    } catch {
      // showPicker の無いブラウザや、開くのを断られたとき。焦点を移せば、
      // 入力欄のほうから日付を打てる
      input.focus();
    }
  };

  return (
    <div className="quick-date">
      <button
        type="button"
        aria-pressed={value === today}
        onClick={() => onChange(today)}
      >
        {m.entry.simple.today}
      </button>
      <button
        type="button"
        aria-pressed={value === yesterday}
        onClick={() => onChange(yesterday)}
      >
        {m.entry.simple.yesterday}
      </button>
      <span className="quick-date-other">
        <button
          type="button"
          aria-pressed={other}
          aria-label={m.entry.simple.pickDate(shown)}
          onClick={openPicker}
        >
          {shown ?? <Calendar size={20} aria-hidden="true" />}
        </button>
        <input
          ref={ref}
          type="date"
          tabIndex={-1}
          aria-label={m.entry.date}
          value={value}
          onClick={openPicker}
          onChange={(event) => onChange(event.target.value)}
        />
      </span>
    </div>
  );
}

/** 端末の暦での、その日数だけ前の日付。 */
function isoDaysAgo(days: number): string {
  const date = new Date();
  date.setDate(date.getDate() - days);
  return date.toLocaleDateString("sv-SE");
}

/** `01/05`。今年でなければ `25/12/31` のように年も付ける。 */
function shortDate(iso: string, today: string): string {
  const [year, month, day] = iso.split("-");
  const monthDay = `${month}/${day}`;
  return year === today.slice(0, 4) ? monthDay : `${year.slice(-2)}/${monthDay}`;
}
