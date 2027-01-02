import { ChevronLeft, ChevronRight } from "@carbon/icons-react";
import { useState } from "react";

import {
  resolveAppearance,
  type AccountAppearance,
} from "../accounts/accountAppearance";
import { AccountIcon } from "../accounts/AccountIcon";
import type { AccountRoots } from "../ledger/accountRoots";
import { useLedger } from "../ledger/ledgerContext";
import { useMessages } from "../ui/useMessages";
import {
  rootBranches,
  selectableAccounts,
  shortNames,
  type AccountBranch,
} from "./accountGroups";

/**
 * 勘定科目を選ぶ、三列のマス。
 *
 * 並びは勘定科目の表示順 (`accounts.json`) だけで決まり、使った回数や順番では
 * 変わらない。同じ科目がいつも同じ位置にあるので、場所を覚えて押せる。
 */

type AccountGridProps = {
  label: string;
  /** 選べる勘定科目。 */
  options: readonly string[];
  roots: AccountRoots;
  /** 並べる根の順。 */
  rootOrder: readonly string[];
  value: string;
  onChoose(account: string): void;
};

/**
 * 根の直下の科目から始まり、子を持つ科目を押すとその下の階層に移るマス。
 *
 * 子を持つ科目自身も選べるときは、移った先の先頭に `（食費）` の形で並べる。
 */
export function DrillDownGrid({
  label,
  options,
  roots,
  rootOrder,
  value,
  onChoose,
}: AccountGridProps) {
  const { accountOrder } = useLedger();
  const m = useMessages();
  // 根の直下から、いま開いている科目までの経路。空なら根の直下を出している
  const [path, setPath] = useState<readonly string[]>([]);

  const top = rootBranches(options, roots, accountOrder, rootOrder).flatMap(
    (root) =>
      // 根そのものが選べる台帳では、その子と同じ段に並べる
      root.selectable ? [{ ...root, children: [] }, ...root.children] : root.children,
  );
  const opened = openedBranches(top, path);
  const parent = opened.at(-1);
  const branches = parent?.children ?? top;
  const names = shortNames(branches.map((branch) => branch.account));

  return (
    <section className="account-tier" aria-label={label}>
      {parent === undefined ? (
        <p className="account-tier-head">{label}</p>
      ) : (
        <BackBar
          // 階層を移ると押したマスが消えるので、焦点をここに移す
          key={parent.account}
          path={opened.map((branch) => branch.name).join(" / ")}
          onPress={() => setPath(path.slice(0, -1))}
        />
      )}

      {/* 階層ごとに作り直し、前の階層でスクロールした位置を持ち越さない */}
      <ul className="account-grid" key={`grid:${parent?.account ?? ""}`}>
        {parent?.selectable && (
          <Tile
            account={parent.account}
            name={m.entry.simple.selfAccount(parent.name)}
            selected={value === parent.account}
            roots={roots}
            onPress={() => onChoose(parent.account)}
          />
        )}
        {branches.map(({ account, children }) => {
          const drills = children.length > 0;
          return (
            <Tile
              key={account}
              account={account}
              name={names.get(account) ?? account}
              selected={
                value === account || (drills && value.startsWith(`${account}:`))
              }
              drills={drills}
              roots={roots}
              onPress={() =>
                drills ? setPath([...path, account]) : onChoose(account)
              }
            />
          );
        })}
      </ul>
    </section>
  );
}

/** 選べる科目をすべて一度に並べるマス。階層は移らない。 */
export function FlatGrid({
  label,
  options,
  roots,
  rootOrder,
  value,
  onChoose,
}: AccountGridProps) {
  const { accountOrder } = useLedger();
  const accounts = selectableAccounts(
    rootBranches(options, roots, accountOrder, rootOrder),
  );
  const names = shortNames(accounts);

  return (
    <section className="account-tier" aria-label={label}>
      <p className="account-tier-head">{label}</p>
      <ul className="account-grid">
        {accounts.map((account) => (
          <Tile
            key={account}
            account={account}
            name={names.get(account) ?? account}
            selected={value === account}
            roots={roots}
            onPress={() => onChoose(account)}
          />
        ))}
      </ul>
    </section>
  );
}

/** 経路をたどった節。台帳が変わって無くなった科目があれば、その手前で止まる。 */
function openedBranches(
  top: readonly AccountBranch[],
  path: readonly string[],
): AccountBranch[] {
  const opened: AccountBranch[] = [];
  let branches = top;
  for (const account of path) {
    const next = branches.find(
      (branch) => branch.account === account && branch.children.length > 0,
    );
    if (next === undefined) break;
    opened.push(next);
    branches = next.children;
  }
  return opened;
}

/** 一つ上の階層へ戻る行。いまどの科目の下にいるかも示す。 */
function BackBar({ path, onPress }: { path: string; onPress(): void }) {
  const m = useMessages();
  return (
    <button
      type="button"
      className="account-tier-head"
      aria-label={m.entry.simple.leaveAccount(path)}
      autoFocus
      onClick={onPress}
    >
      <ChevronLeft size={16} aria-hidden="true" />
      <span>{path}</span>
    </button>
  );
}

function Tile({
  account,
  name,
  selected,
  drills = false,
  roots,
  onPress,
}: {
  account: string;
  name: string;
  selected: boolean;
  /** 押すと選ばずに、下の階層へ移るか。 */
  drills?: boolean;
  roots: AccountRoots;
  onPress(): void;
}) {
  const { accountAppearance } = useLedger();
  const appearance: AccountAppearance = resolveAppearance(
    account,
    accountAppearance,
    roots,
  );

  return (
    <li>
      <button
        type="button"
        className="account-tile"
        aria-current={selected}
        title={account}
        onClick={onPress}
      >
        <AccountIcon appearance={appearance} size={20} />
        <span className="account-tile-name">{name}</span>
        {drills && (
          <ChevronRight
            size={16}
            className="account-tile-drill"
            aria-hidden="true"
          />
        )}
      </button>
    </li>
  );
}
