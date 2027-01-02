import type { CSSProperties } from "react";

import type { AccountRoots } from "../ledger/accountRoots";
import { useLedger } from "../ledger/ledgerContext";
import { useMessages } from "../ui/useMessages";
import { rootBranches, type AccountBranch } from "./accountGroups";
import { recentIn } from "./recentAccounts";

/** 「最近使用」に出す数。 */
const RECENT_SHOWN = 8;

/**
 * 選べる勘定科目の一覧。
 *
 * 二段にする。上は最近使ったもの、下は台帳にあるすべてで、こちらは根ごとに
 * 分ける。選べるのは台帳にある科目だけで、新しい科目を使う記入は詳細の
 * フォームで行う。
 */
export function AccountPicker({
  label,
  options,
  recent,
  ledgerRecent,
  roots,
  rootOrder,
  value,
  onChoose,
}: {
  label: string;
  options: readonly string[];
  /** この端末で最近使ったもの。 */
  recent: readonly string[];
  /** 台帳の取引で最近使われているもの。`recent` で足りない分を補う。 */
  ledgerRecent: readonly string[];
  roots: AccountRoots;
  rootOrder?: readonly string[];
  value: string;
  onChoose(account: string): void;
}) {
  const { accountOrder } = useLedger();
  const m = useMessages();
  const lately = recentIn(recent, ledgerRecent, options, RECENT_SHOWN);

  return (
    <div className="account-picker">
      <section aria-label={m.entry.simple.recent}>
        <h3>{m.entry.simple.recent}</h3>
        {lately.length === 0 ? (
          <p className="notice">{m.entry.simple.noRecent(label)}</p>
        ) : (
          <AccountList options={lately} value={value} onChoose={onChoose} />
        )}
      </section>

      <section aria-label={m.entry.simple.all}>
        <h3>{m.entry.simple.all}</h3>
        {/* 根 (資産・負債・費用…) を頭にした木。名前は台帳に書いてあるとおり */}
        <AccountTree
          branches={rootBranches(options, roots, accountOrder, rootOrder)}
          value={value}
          onChoose={onChoose}
        />
      </section>
    </div>
  );
}

function AccountList({
  options,
  value,
  onChoose,
}: {
  options: readonly string[];
  value: string;
  onChoose(account: string): void;
}) {
  return (
    <ul>
      {options.map((account) => (
        <li key={account}>
          <button
            type="button"
            aria-current={account === value}
            onClick={() => onChoose(account)}
          >
            {account}
          </button>
        </li>
      ))}
    </ul>
  );
}

/**
 * 一覧の中身。親子のまま、字下げで並べる。
 *
 * 出すのは末尾の区分だけ。
 * 台帳に無い中継ぎの節は、押せない見出しとして置く。
 */
function AccountTree({
  branches,
  value,
  onChoose,
  depth = 0,
}: {
  branches: readonly AccountBranch[];
  value: string;
  onChoose(account: string): void;
  /**
   * 根からの深さ。子を持つ行は、スクロールしているあいだ上に固定される (sticky)。
   * 固定される高さを深さで決めるので、CSS に渡す (`--depth`)。
   */
  depth?: number;
}) {
  return (
    <ul className={depth === 0 ? "account-tree" : undefined}>
      {branches.map((branch) => {
        const parent = branch.children.length > 0;
        const at = { "--depth": depth } as CSSProperties;

        return (
          <li key={branch.account} className={parent ? "has-children" : undefined}>
            {branch.selectable ? (
              <button
                type="button"
                style={at}
                aria-current={branch.account === value}
                onClick={() => onChoose(branch.account)}
              >
                {branch.name}
              </button>
            ) : (
              <p className="branch" style={at}>
                {branch.name}
              </p>
            )}
            {parent && (
              <AccountTree
                branches={branch.children}
                value={value}
                onChoose={onChoose}
                depth={depth + 1}
              />
            )}
          </li>
        );
      })}
    </ul>
  );
}
