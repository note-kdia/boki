import {
  accountTypeOf,
  type AccountRoots,
  type AccountType,
} from "../ledger/accountRoots";

/**
 * 勘定科目のアイコンと色。
 *
 * 根の直下の科目 (`Expenses:Food`、`資産:銀行`) ごとに一つ決め、その下の科目は
 * すべて同じものを使う。選んでいない科目は、名前から既定のアイコンと色を推定する。
 * 選んだものだけを `accounts.json` の `appearance` に保存する。
 */

/** 選べるアイコン。`AccountIcon` が Carbon のアイコンに対応づける。 */
export const ACCOUNT_ICONS = [
  // 食事
  "restaurant",
  "restaurant-fine",
  "noodle",
  "cafe",
  "drink",
  "apple",
  // 買い物
  "shopping-cart",
  "shopping-bag",
  "store",
  "package",
  "tag",
  "gift",
  // 住まい
  "home",
  "building",
  "hotel",
  "flash",
  "fire",
  "water",
  "umbrella",
  "tools",
  // 通信
  "mobile",
  "phone",
  "laptop",
  "wifi",
  "mail",
  // 移動
  "train",
  "bus",
  "car",
  "taxi",
  "bicycle",
  "gas-station",
  "plane",
  "baggage",
  // 健康
  "health",
  "hospital",
  "medication",
  "run",
  "swim",
  "soccer",
  // 趣味・教育・仕事
  "music",
  "game",
  "book",
  "education",
  "ticket",
  "camera",
  "video",
  "portfolio",
  "calculator",
  "calendar",
  "star",
  "favorite",
  "pet",
  "cut",
  // お金
  "wallet",
  "money",
  "yen",
  "currency",
  "purchase",
  "piggy-bank",
  "bank-vault",
  "finance",
  "receipt",
  "chart",
  // その他
  "folder",
  "category",
  "user",
  "users",
] as const;

export type AccountIconId = (typeof ACCOUNT_ICONS)[number];

/** 選べる色。色の値は `styles.css` の `--account-*` にある。 */
export const ACCOUNT_COLORS = [
  "default",
  "blue",
  "cyan",
  "teal",
  "green",
  "yellow",
  "orange",
  "red",
  "magenta",
  "purple",
] as const;

export type AccountColorId = (typeof ACCOUNT_COLORS)[number];

export type AccountAppearance = {
  icon: AccountIconId;
  color: AccountColorId;
};

/** `appearanceKey` → 選んだアイコンと色。推定に任せている科目は載せない。 */
export type AccountAppearanceMap = Readonly<Record<string, AccountAppearance>>;

export const EMPTY_ACCOUNT_APPEARANCE: AccountAppearanceMap = {};

/** アイコンと色を決める単位。根の直下までの名前で、それより深い階層は切り捨てる。 */
export function appearanceKey(account: string): string {
  return account.split(":").slice(0, 2).join(":");
}

/** その科目に表示するアイコンと色。選んだものが無ければ、名前から推定する。 */
export function resolveAppearance(
  account: string,
  map: AccountAppearanceMap,
  roots: AccountRoots,
): AccountAppearance {
  const key = appearanceKey(account);
  return Object.hasOwn(map, key) ? map[key] : defaultAppearance(account, roots);
}

/** 一つの科目の選択を入れ替える。`undefined` を渡すと選択を消し、推定に戻す。 */
export function withAppearance(
  map: AccountAppearanceMap,
  account: string,
  appearance: AccountAppearance | undefined,
): AccountAppearanceMap {
  const key = appearanceKey(account);
  const rest = Object.entries(map).filter(([each]) => each !== key);
  return Object.fromEntries(
    appearance === undefined ? rest : [...rest, [key, appearance]],
  );
}

type Rule = AccountAppearance & {
  /** 名前のどこかに含まれていれば一致とする日本語。 */
  ja: RegExp;
  /** 単語として一致させる英語。`car` が `Card` に一致しないよう、部分一致にはしない。 */
  en: readonly string[];
};

/**
 * 名前からの推定。上から順に調べ、最初に一致したものを使う。
 *
 * 一つの名前が複数の規則に当たることがあるので、並びに意味がある。例えば
 * 「社会保険」は「保険」より先に税金へ、「定期預金」「ネット銀行」は「定期」
 * 「ネット」より先に銀行へ、「スマホ決済」は「スマホ」より先に電子マネーへ、
 * 「電車」は「車」より先に交通へ当てる。
 */
const RULES: readonly Rule[] = [
  {
    icon: "receipt",
    color: "default",
    ja: /税|社会保険|社保|年金|手数料/,
    en: ["tax", "taxes", "fee", "pension"],
  },
  {
    icon: "finance",
    color: "blue",
    ja: /銀行|口座|ゆうちょ|預金|貯金|信金|信用金庫/,
    en: ["bank", "banking", "checking", "saving"],
  },
  {
    icon: "chart",
    color: "teal",
    ja: /投資|証券|株|積立|配当/,
    en: [
      "invest",
      "investment",
      "investing",
      "nisa",
      "ideco",
      "stock",
      "securities",
      "brokerage",
      "dividend",
    ],
  },
  {
    icon: "mobile",
    color: "cyan",
    ja: /電子マネー|ポイント|決済/,
    en: ["emoney", "paypay", "qr", "point"],
  },
  {
    icon: "restaurant",
    color: "orange",
    ja: /食費|食事|外食|飲食|食材|食料|食品|スーパー|コンビニ/,
    en: [
      "food",
      "grocery",
      "groceries",
      "dining",
      "restaurant",
      "meal",
      "supermarket",
    ],
  },
  {
    icon: "cafe",
    color: "orange",
    ja: /カフェ|コーヒー|珈琲|喫茶/,
    en: ["cafe", "coffee"],
  },
  {
    icon: "drink",
    color: "magenta",
    ja: /酒|飲み会|交際/,
    en: ["bar", "alcohol", "drink", "social"],
  },
  {
    icon: "home",
    color: "teal",
    ja: /住居|家賃|住まい|住宅|家具/,
    en: ["rent", "home", "house", "housing", "mortgage", "furniture"],
  },
  // 「水道光熱」は水道ではなく光熱に当てる
  {
    icon: "flash",
    color: "yellow",
    ja: /電気|光熱/,
    en: ["electric", "electricity", "utility", "utilities", "power"],
  },
  // 英語の gas は、車の燃料ではなくガス代とみなす
  { icon: "fire", color: "orange", ja: /ガス(?!ステーション)/, en: ["gas"] },
  { icon: "water", color: "cyan", ja: /水道/, en: ["water"] },
  {
    icon: "train",
    color: "blue",
    ja: /交通|電車|定期|通勤/,
    en: [
      "transport",
      "transportation",
      "transit",
      "train",
      "commute",
      "commuting",
      "suica",
      "pasmo",
      "icoca",
    ],
  },
  {
    icon: "purchase",
    color: "purple",
    ja: /カード|クレジット|クレカ|負債|ローン/,
    en: ["card", "credit", "creditcard", "loan", "debt"],
  },
  {
    icon: "car",
    color: "blue",
    ja: /車|ガソリン|ガスステーション|高速/,
    en: ["car", "auto", "vehicle", "gasoline", "fuel", "parking"],
  },
  {
    icon: "plane",
    color: "cyan",
    ja: /旅行|出張|ホテル|航空/,
    en: ["travel", "trip", "hotel", "flight", "airline", "vacation"],
  },
  {
    icon: "mobile",
    color: "cyan",
    ja: /通信|携帯|スマホ|ネット/,
    en: [
      "phone",
      "iphone",
      "smartphone",
      "mobile",
      "internet",
      "wifi",
      "telecom",
      "communication",
    ],
  },
  {
    icon: "health",
    color: "red",
    ja: /医療|病院|薬|健康|保険/,
    en: [
      "medical",
      "medicine",
      "health",
      "healthcare",
      "hospital",
      "doctor",
      "pharmacy",
      "insurance",
    ],
  },
  {
    icon: "book",
    color: "teal",
    ja: /教育|書籍|図書|勉強|学費|学校|^本$|本代/,
    en: ["education", "book", "study", "school", "tuition"],
  },
  { icon: "music", color: "purple", ja: /音楽|楽器/, en: ["music"] },
  { icon: "game", color: "purple", ja: /ゲーム/, en: ["game", "gaming"] },
  {
    icon: "ticket",
    color: "purple",
    ja: /映画|ライブ/,
    en: ["movie", "cinema", "concert", "ticket"],
  },
  {
    icon: "star",
    color: "purple",
    ja: /趣味|娯楽|エンタメ/,
    en: ["hobby", "hobbies", "entertainment", "leisure", "fun"],
  },
  {
    icon: "run",
    color: "green",
    ja: /スポーツ|ジム|運動/,
    en: ["sport", "gym", "fitness", "exercise"],
  },
  {
    icon: "cut",
    color: "magenta",
    ja: /美容|理容|散髪/,
    en: ["beauty", "hair", "haircut", "salon", "barber", "cosmetics"],
  },
  {
    icon: "shopping-bag",
    color: "magenta",
    ja: /服|ファッション/,
    en: ["clothes", "clothing", "fashion", "apparel"],
  },
  {
    icon: "gift",
    color: "magenta",
    ja: /贈答|プレゼント|慶弔|贈り物/,
    en: ["gift", "present", "donation"],
  },
  { icon: "pet", color: "orange", ja: /ペット|犬|猫/, en: ["pet", "dog", "cat"] },
  {
    icon: "shopping-bag",
    color: "green",
    ja: /日用品|雑貨|ドラッグ|買い物|ショッピング/,
    en: ["daily", "household", "shopping", "supplies", "drugstore"],
  },
  {
    icon: "wallet",
    color: "green",
    ja: /現金|財布|小遣い/,
    en: ["cash", "wallet", "allowance"],
  },
  {
    icon: "money",
    color: "green",
    ja: /給与|給料|賞与|ボーナス|収入|売上/,
    en: ["salary", "wage", "payroll", "bonus", "income", "sales", "revenue"],
  },
];

const FALLBACK: Record<AccountType, AccountAppearance> = {
  expenses: { icon: "tag", color: "default" },
  assets: { icon: "wallet", color: "default" },
  liabilities: { icon: "purchase", color: "default" },
  income: { icon: "money", color: "default" },
  equity: { icon: "folder", color: "default" },
};

/** 根の直下の名前から推定したアイコンと色。推定できなければ根ごとの既定を返す。 */
export function defaultAppearance(
  account: string,
  roots: AccountRoots,
): AccountAppearance {
  const name = account.split(":")[1] ?? "";
  const words = englishWords(name);
  const rule = RULES.find(
    ({ ja, en }) => ja.test(name) || en.some((keyword) => words.has(keyword)),
  );
  if (rule !== undefined) return { icon: rule.icon, color: rule.color };

  return FALLBACK[accountTypeOf(account, roots) ?? "equity"];
}

/**
 * 名前に含まれる英単語を小文字で返す。
 *
 * `CreditCard` や `Gas-Water` を単語に分け、複数形の s を外した形も加える。
 * `PayPay`・`Wi-Fi` のように分けると意味を失う名前のために、英字だけをつないだ
 * 全体も一語として加える。
 */
function englishWords(name: string): ReadonlySet<string> {
  const words = name
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .toLowerCase()
    .split(/[^a-z]+/)
    .filter((word) => word !== "");
  const joined = name.toLowerCase().replace(/[^a-z]/g, "");
  return new Set(
    [...words, joined].flatMap((word) => [word, word.replace(/s$/, "")]),
  );
}

/** `accounts.json` の `appearance` を読む。読めない項目は捨て、推定に任せる。 */
export function readAppearance(raw: unknown): AccountAppearanceMap {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return EMPTY_ACCOUNT_APPEARANCE;
  }
  return Object.fromEntries(
    Object.entries(raw).flatMap(([account, value]: [string, unknown]) => {
      if (typeof value !== "object" || value === null) return [];
      const { icon, color } = value as { icon?: unknown; color?: unknown };
      const known = {
        icon: ACCOUNT_ICONS.find((each) => each === icon),
        color: ACCOUNT_COLORS.find((each) => each === color),
      };
      return known.icon === undefined || known.color === undefined
        ? []
        : [[account, { icon: known.icon, color: known.color }]];
    }),
  );
}
