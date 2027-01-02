import { ChevronLeft, ChevronRight } from "@carbon/icons-react";
import { useRef, useState, type UIEvent } from "react";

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
import {
  MAX_TILE_COLUMNS,
  rootlessNames,
  trimStartToWidth,
} from "./tileLabel";

/**
 * 勘定科目を選ぶパネル。最上段では上に「最近使用」の横スクロール、下に「一覧」を置く。
 *
 * 一覧は三列のページに分け、横スワイプで送る。並びは勘定科目の表示順
 * (`accounts.json`) だけで決まり、使った回数や順番では変わらない。同じ科目が
 * いつも同じ位置にあるので、場所を覚えて押せる。
 *
 * 下の階層へ移ったときは「最近使用」を隠し、空いた高さを使って三列三行で並べる。
 */

/** 「最近使用」と一緒に並べる一ページのタイルの数 (三列 × 二行)。 */
const PAGE_SIZE = 6;

/** 「最近使用」を出さないときの一ページのタイルの数 (三列 × 三行)。 */
const FULL_PAGE_SIZE = 9;

type AccountPanelProps = {
  label: string;
  /** 最近使った勘定科目。空なら「最近使用」を見出しごと出さない。 */
  recent: readonly string[];
  /** 選べる勘定科目。 */
  options: readonly string[];
  roots: AccountRoots;
  /** 並べる根の順。 */
  rootOrder: readonly string[];
  value: string;
  onChoose(account: string): void;
};

/** タイル一つ分の表示内容。 */
type TileItem = {
  account: string;
  name: string;
  selected: boolean;
  /** 押すと選ばずに、下の階層へ移るか。 */
  drills?: boolean;
  onPress(): void;
};

type DrillDownPanelProps = AccountPanelProps & {
  /** 根の直下から、いま開いている科目までの経路。空なら根の直下を出している。 */
  path: readonly string[];
  /** 子を持つ科目を開いて下の階層へ移る。 */
  onOpen(account: string): void;
  /** 一つ上の階層へ戻る。 */
  onBack(): void;
};

/**
 * 一覧が根の直下の科目から始まり、子を持つ科目を押すとその下の階層に移るパネル。
 *
 * 子を持つ科目自身も選べるときは、移った先の先頭に `（食費）` の形で並べる。
 * 下の階層にいるあいだは「最近使用」を出さず、一覧を広く使う。
 */
export function DrillDownPanel({
  label,
  recent,
  options,
  roots,
  rootOrder,
  value,
  path,
  onOpen,
  onBack,
  onChoose,
}: DrillDownPanelProps) {
  const { accountOrder } = useLedger();
  const m = useMessages();

  const top = rootBranches(options, roots, accountOrder, rootOrder).flatMap(
    (root) =>
      // 根そのものが選べる台帳では、その子と同じ段に並べる
      root.selectable ? [{ ...root, children: [] }, ...root.children] : root.children,
  );
  const opened = openedBranches(top, path);
  const parent = opened.at(-1);
  const branches = parent?.children ?? top;
  const names = shortNames(branches.map((branch) => branch.account));

  const self: TileItem[] =
    parent?.selectable === true
      ? [
          {
            account: parent.account,
            name: m.entry.simple.selfAccount(parent.name),
            selected: value === parent.account,
            onPress: () => onChoose(parent.account),
          },
        ]
      : [];
  const items = branches.map(({ account, children }): TileItem => {
    const drills = children.length > 0;
    return {
      account,
      name: names.get(account) ?? account,
      selected:
        value === account || (drills && value.startsWith(`${account}:`)),
      drills,
      onPress: () => (drills ? onOpen(account) : onChoose(account)),
    };
  });
  const showRecent = parent === undefined && recent.length > 0;

  return (
    <section className="account-panel" aria-label={label}>
      {showRecent && (
        <RecentRail
          accounts={recent}
          value={value}
          roots={roots}
          onChoose={onChoose}
        />
      )}
      {parent === undefined ? (
        <p className="account-panel-head">{m.entry.simple.all}</p>
      ) : (
        <BackBar
          // 階層を移ると押したタイルが消えるので、焦点をここに移す
          key={parent.account}
          path={opened.map((branch) => branch.name).join(" / ")}
          onPress={onBack}
        />
      )}
      {/* 階層ごとに作り直し、最初のページから出す */}
      <PagedTiles
        key={`pages:${parent?.account ?? ""}`}
        items={[...self, ...items]}
        pageSize={showRecent ? PAGE_SIZE : FULL_PAGE_SIZE}
        roots={roots}
      />
    </section>
  );
}

/** 選べる科目をすべて一覧に並べるパネル。階層は移らない。 */
export function FlatPanel({
  label,
  recent,
  options,
  roots,
  rootOrder,
  value,
  onChoose,
}: AccountPanelProps) {
  const { accountOrder } = useLedger();
  const m = useMessages();
  const accounts = selectableAccounts(
    rootBranches(options, roots, accountOrder, rootOrder),
  );
  const showRecent = recent.length > 0;

  return (
    <section className="account-panel" aria-label={label}>
      {showRecent && (
        <RecentRail
          accounts={recent}
          value={value}
          roots={roots}
          onChoose={onChoose}
        />
      )}
      <p className="account-panel-head">{m.entry.simple.all}</p>
      <PagedTiles
        items={leafItems(accounts, value, onChoose)}
        pageSize={showRecent ? PAGE_SIZE : FULL_PAGE_SIZE}
        roots={roots}
      />
    </section>
  );
}

/** 押すとそのまま選ばれるタイル。名前は根を除いて出す。 */
function leafItems(
  accounts: readonly string[],
  value: string,
  onChoose: (account: string) => void,
): TileItem[] {
  const names = rootlessNames(accounts);
  return accounts.map((account) => ({
    account,
    name: names.get(account) ?? account,
    selected: value === account,
    onPress: () => onChoose(account),
  }));
}

/** 最近使った科目。一行に並べ、はみ出す分は横にスクロールする。 */
function RecentRail({
  accounts,
  value,
  roots,
  onChoose,
}: {
  accounts: readonly string[];
  value: string;
  roots: AccountRoots;
  onChoose(account: string): void;
}) {
  const m = useMessages();
  if (accounts.length === 0) return null;

  return (
    <>
      <p className="account-panel-head">{m.entry.simple.recent}</p>
      <ul className="account-recent" aria-label={m.entry.simple.recent}>
        {leafItems(accounts, value, onChoose).map((item) => (
          <Tile key={item.account} item={item} roots={roots} />
        ))}
      </ul>
    </>
  );
}

/** タイルを三列のページに分けて横に並べ、スワイプかドットでページを送る。 */
function PagedTiles({
  items,
  pageSize,
  roots,
}: {
  items: readonly TileItem[];
  pageSize: number;
  roots: AccountRoots;
}) {
  const m = useMessages();
  const viewport = useRef<HTMLDivElement>(null);
  const [scrolled, setScrolled] = useState(0);

  const pages = Array.from(
    { length: Math.ceil(items.length / pageSize) },
    (_, index) => items.slice(index * pageSize, (index + 1) * pageSize),
  );
  // 台帳が変わってページが減ったときは、最後のページを指す
  const current = Math.min(scrolled, pages.length - 1);

  const onScroll = (event: UIEvent<HTMLDivElement>) => {
    const { scrollLeft, clientWidth } = event.currentTarget;
    if (clientWidth > 0) setScrolled(Math.round(scrollLeft / clientWidth));
  };
  const showPage = (index: number) => {
    const element = viewport.current;
    // 滑らかに送るかどうかは CSS の scroll-behavior が決める
    element?.scrollTo({ left: index * element.clientWidth });
  };

  return (
    <>
      <div
        ref={viewport}
        className="account-pages"
        role="group"
        aria-label={m.entry.simple.all}
        onScroll={onScroll}
      >
        {pages.map((page, index) => (
          <ul key={index} className="account-page">
            {page.map((item) => (
              <Tile key={item.account} item={item} roots={roots} />
            ))}
          </ul>
        ))}
      </div>
      {pages.length > 1 && (
        <div className="account-dots">
          {pages.map((_, index) => (
            <button
              key={index}
              type="button"
              aria-label={m.entry.simple.page(index + 1, pages.length)}
              aria-current={index === current}
              onClick={() => showPage(index)}
            />
          ))}
        </div>
      )}
    </>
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
      className="account-panel-head"
      aria-label={m.entry.simple.leaveAccount(path)}
      onClick={onPress}
    >
      <ChevronLeft size={16} aria-hidden="true" />
      <span>{path}</span>
    </button>
  );
}

/** アイコンの下に名前を最大二行で出すタイル。「最近使用」と一覧で同じものを使う。 */
function Tile({ item, roots }: { item: TileItem; roots: AccountRoots }) {
  const { accountAppearance } = useLedger();
  const appearance: AccountAppearance = resolveAppearance(
    item.account,
    accountAppearance,
    roots,
  );

  return (
    <li>
      <button
        type="button"
        className="account-tile"
        aria-current={item.selected}
        // 見えている名前は先頭を省略することがあるので、読み上げには全体を渡す
        aria-label={item.name}
        title={item.account}
        onClick={item.onPress}
      >
        <AccountIcon appearance={appearance} size={20} />
        <span className="account-tile-name">
          {trimStartToWidth(item.name, MAX_TILE_COLUMNS)}
        </span>
        {item.drills === true && (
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
