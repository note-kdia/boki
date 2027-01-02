import { Reset } from "@carbon/icons-react";

import { useMessages } from "../ui/useMessages";
import {
  ACCOUNT_COLORS,
  ACCOUNT_ICONS,
  type AccountAppearance,
} from "./accountAppearance";
import { AccountIcon } from "./AccountIcon";

/**
 * 勘定科目のアイコンと色を選ぶ欄。押すとその場で保存される。
 *
 * 推定のままの科目で色だけを選ぶと、そのとき表示しているアイコンも一緒に
 * 選んだことになる。
 */
export function AppearanceEditor({
  account,
  appearance,
  custom,
  onChange,
}: {
  account: string;
  /** いま表示しているアイコンと色。 */
  appearance: AccountAppearance;
  /** 自分で選んだものか。推定のままなら、戻すものが無い。 */
  custom: boolean;
  /** `undefined` は、選択を消して推定に戻すこと。 */
  onChange(next: AccountAppearance | undefined): void;
}) {
  const m = useMessages().accounts;

  return (
    <div
      className="appearance-editor"
      role="group"
      aria-label={m.appearanceOf(account)}
    >
      <div className="appearance-colors" role="group" aria-label={m.color}>
        {ACCOUNT_COLORS.map((color) => (
          <button
            key={color}
            type="button"
            aria-pressed={appearance.color === color}
            aria-label={m.colors[color]}
            title={m.colors[color]}
            onClick={() => onChange({ ...appearance, color })}
          >
            <span
              className="appearance-swatch account-icon"
              data-color={color}
              aria-hidden="true"
            />
          </button>
        ))}
      </div>

      <div className="appearance-icons" role="group" aria-label={m.icon}>
        {ACCOUNT_ICONS.map((icon) => (
          <button
            key={icon}
            type="button"
            aria-pressed={appearance.icon === icon}
            aria-label={m.icons[icon]}
            title={m.icons[icon]}
            onClick={() => onChange({ ...appearance, icon })}
          >
            <AccountIcon
              appearance={{ icon, color: appearance.color }}
              size={20}
            />
          </button>
        ))}
      </div>

      <button
        type="button"
        className="btn"
        disabled={!custom}
        onClick={() => onChange(undefined)}
      >
        <Reset size={14} aria-hidden="true" />
        <span>{m.resetAppearance}</span>
      </button>
    </div>
  );
}
