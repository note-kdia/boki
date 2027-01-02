import type { EntryDraft, PostingDraft } from "../entry/draft";
import {
  emptyPosting,
  formFrom,
  knownFlag,
  toDraft,
  withoutTrailingBlanks,
  type FormState,
} from "../entry/entryFormState";
import { formatEntry, type FormatOptions } from "../entry/format";
import type { DirectiveJson, SourceLocationJson } from "../ledger/rustledger";

/**
 * 台帳にある記入をフォームで編集するための、テキストとフォームの往復。
 *
 * フォームの欄になるのは directive の中身だけで、コメントとメタデータには欄が無い。
 * 開くときに記入のテキストから取り出しておき、書き戻すときに元の場所へ付け直す。
 */

/** フォームに欄が無いので、行ごと持っておくもの。 */
export type PreservedLine = {
  /**
   * 何番目の posting の前にあったか。0 はヘッダのすぐ下で、最後の posting より下と、
   * 一行で終わる directive の下は `end`。
   */
  beforePosting: number | "end";
  text: string;
};

/** フォームに欄が無く、書き戻すときに付け直すもの。コメントは手前の空白も含む。 */
export type Preserved = {
  headerComment?: string;
  /** posting の行末のコメント。鍵は元の取引の何番目の posting か。 */
  postingComments: ReadonlyMap<number, string>;
  /** 金額を省いて書いてあった posting。 */
  elidedPostings: ReadonlySet<number>;
  /** 一行を占めるコメントとメタデータ。 */
  extraLines: readonly PreservedLine[];
  /** open の記帳方法 (`"STRICT"` など)。 */
  booking?: string;
  /** balance の許容誤差 (`~ 0.01` の数)。 */
  tolerance?: string;
};

export type Editable =
  | { editable: false }
  | {
      editable: true;
      preserved: Preserved;
      /** 元のテキストに書いてある順の明細。金額を省いた行は空欄のまま。 */
      postings: readonly PostingDraft[];
    };

const NOT_EDITABLE: Editable = { editable: false };

const METADATA = /^\s+[a-z][A-Za-z0-9_-]*:/;

/** ヘッダの続きとして書いた、タグとリンクだけの行。 */
const LABELS = /^\s+[#^]/;

/** 一行を、中身と行末のコメントに分けたもの。 */
type SplitLine = {
  code: string;
  /** 手前の空白も含む。無ければ空文字。 */
  comment: string;
  /** 文字列が閉じないまま行が終わったか (次の行へ続く文字列)。 */
  open: boolean;
};

/** `"A;B"` のような、文字列の中の `;` はコメントとして扱わない。 */
function splitComment(line: string): SplitLine {
  let quoted = false;
  for (let at = 0; at < line.length; at++) {
    const char = line[at];
    if (quoted && char === "\\") at++;
    else if (char === '"') quoted = !quoted;
    else if (char === ";" && !quoted) {
      const code = line.slice(0, at).trimEnd();
      return { code, comment: line.slice(code.length), open: false };
    }
  }
  return { code: line.trimEnd(), comment: "", open: quoted };
}

/**
 * 記入をフォームで編集できるかを調べ、できるなら付け直すものを取り出す。
 *
 * `block` は、その directive の占める行だけのテキスト。フォームで書き戻すと
 * 失われる構文があるときは、編集できないと答える。
 */
export function analyzeEditable(
  directive: DirectiveJson,
  block: string,
): Editable {
  const [first, ...rest] = block.split(/\r?\n/);
  const header = splitComment(first);
  if (header.open) return NOT_EDITABLE;
  const headerComment = header.comment === "" ? undefined : header.comment;

  switch (directive.type) {
    case "transaction":
      // フォームの文字列の欄は、エスケープの要る字を受けない
      if (header.code.includes("\\")) return NOT_EDITABLE;
      return analyzeTransaction(directive, headerComment, rest);
    case "open":
    case "close":
    case "pad":
    case "balance":
      return {
        editable: true,
        postings: [],
        preserved: {
          headerComment,
          postingComments: new Map(),
          elidedPostings: new Set(),
          extraLines: rest.map((text) => ({ beforePosting: "end", text })),
          booking: directive.type === "open" ? directive.booking : undefined,
          tolerance:
            directive.type === "balance" ? directive.tolerance : undefined,
        },
      };
    default:
      return NOT_EDITABLE;
  }
}

type Transaction = Extract<DirectiveJson, { type: "transaction" }>;

function analyzeTransaction(
  directive: Transaction,
  headerComment: string | undefined,
  lines: readonly string[],
): Editable {
  const plain = directive.postings.every(
    ({ cost, price, flag }) =>
      cost === undefined && price === undefined && flag === undefined,
  );
  if (!plain || knownFlag(directive.flag) === undefined) return NOT_EDITABLE;

  const written: SourcePosting[] = [];
  const postingComments = new Map<number, string>();
  const extras: { at: number; text: string }[] = [];

  for (const line of lines) {
    const { code, comment, open } = splitComment(line);
    if (open) return NOT_EDITABLE;

    const keep = (text: string) => extras.push({ at: written.length, text });
    // コメントと空行のほか、字下げの無い行 (記入の続きにならない) もそのまま残す
    if (code === "" || /^\S/.test(line)) {
      keep(line);
    } else if (METADATA.test(line)) {
      // posting より下のメタデータは、直前の posting に付く。欄も付け直す先も無い
      if (written.length > 0) return NOT_EDITABLE;
      keep(line);
    } else if (LABELS.test(line)) {
      // タグとリンクはフォームの欄に入り、ヘッダに書く
      if (comment !== "") keep(comment);
    } else {
      const [account, ...amount] = code.trim().split(/\s+/);
      if (comment !== "") postingComments.set(written.length, comment);
      written.push({ account, elided: amount.length === 0 });
    }
  }

  const postings = alignPostings(written, directive.postings);
  if (postings === undefined) return NOT_EDITABLE;

  return {
    editable: true,
    postings,
    preserved: {
      headerComment,
      postingComments,
      elidedPostings: new Set(
        written.flatMap(({ elided }, index) => (elided ? [index] : [])),
      ),
      extraLines: extras.map(({ at, text }) => ({
        beforePosting: at > 0 && at === written.length ? "end" : at,
        text,
      })),
    },
  };
}

type SourcePosting = { account: string; elided: boolean };

/**
 * テキストに書いてある posting に、directive の posting の金額を対応づける。
 *
 * 金額を省いた行は、directive では通貨ごとの posting に分かれ、補う額が 0 なら
 * 一つも現れない。位置だけでは対応しないので、勘定科目を順に突き合わせる。
 * 過不足があれば undefined を返す。
 */
function alignPostings(
  written: readonly SourcePosting[],
  parsed: Transaction["postings"],
): PostingDraft[] | undefined {
  const rows: PostingDraft[] = [];
  let at = 0;
  for (const { account, elided } of written) {
    if (elided) {
      while (parsed[at]?.account === account) at++;
      rows.push({ account, amount: "", currency: "" });
      continue;
    }
    const posting = parsed[at++];
    if (posting?.account !== account || posting.units === undefined) {
      return undefined;
    }
    rows.push({
      account,
      amount: posting.units.number,
      currency: posting.units.currency,
    });
  }
  return at === parsed.length ? rows : undefined;
}

/**
 * 記入をフォームの状態に写す。写せない記入なら undefined。
 *
 * 明細は directive ではなくテキストに書いてある形から作る。台帳が補った金額を
 * 欄に入れると、ほかの行の金額を変えたときに貸借が合わなくなる。
 */
export function formFromEntry(
  directive: DirectiveJson,
  block: string,
): { form: FormState; preserved: Preserved } | undefined {
  const entry = analyzeEditable(directive, block);
  const form = formFrom(directive, "");
  if (!entry.editable || form === undefined) return undefined;
  if (form.kind !== "transaction") return { form, preserved: entry.preserved };

  return {
    form: {
      ...form,
      postings: [
        ...entry.postings.map((posting, sourceIndex) => ({
          ...posting,
          sourceIndex,
        })),
        emptyPosting(),
      ],
    },
    preserved: entry.preserved,
  };
}

/** draft の posting が、それぞれ元の取引の何番目だったか。足した行は undefined。 */
export function postingSourceIds(form: FormState): (number | undefined)[] {
  return withoutTrailingBlanks(form.postings).map(
    ({ sourceIndex }) => sourceIndex,
  );
}

/** フォームの中身を、書き換えたかどうかを比べられる形にする。 */
export function editedContent(form: FormState): string {
  return JSON.stringify([
    toDraft(form),
    // 足した行は null になる (JSON に undefined が無い)
    postingSourceIds(form),
  ]);
}

/**
 * フォームで編集した記入のテキスト。末尾に改行は付けない。
 *
 * 取り出しておいたコメントとメタデータを付け直す。posting の行末のコメントは、
 * その posting を消したときだけ一緒に消える。
 */
export function formatEditedBlock(
  draft: EntryDraft,
  preserved: Preserved,
  sourceIds: readonly (number | undefined)[],
  options: FormatOptions,
): string {
  const [header, ...postings] = formatEntry(draft, options)
    .trimEnd()
    .split("\n");
  const head = `${withClauses(header, draft, preserved)}${preserved.headerComment ?? ""}`;

  const body: string[] = [];
  const waiting = [...preserved.extraLines];
  /** `reached` に当たるところまでの行を、元の順のまま出す。 */
  const flush = (reached: (anchor: number | "end") => boolean) => {
    while (waiting.length > 0 && reached(waiting[0].beforePosting)) {
      body.push(waiting[0].text);
      waiting.shift();
    }
  };

  // ヘッダのすぐ下の行は、足した posting よりも前に置く。メタデータが posting の
  // 下に来ると、取引ではなくその posting に付いてしまう
  flush((anchor) => anchor === 0);
  postings.forEach((line, index) => {
    const id = sourceIds[index];
    if (id === undefined) {
      body.push(line);
      return;
    }
    flush((anchor) => anchor !== "end" && anchor <= id);
    body.push(`${line}${preserved.postingComments.get(id) ?? ""}`);
  });
  flush(() => true);

  return [head, ...body].join("\n");
}

/** draft に欄の無い、open の記帳方法と balance の許容誤差を書き足す。 */
function withClauses(
  header: string,
  draft: EntryDraft,
  { booking, tolerance }: Preserved,
): string {
  if (draft.type === "open" && booking !== undefined) {
    return `${header} "${booking}"`;
  }
  if (draft.type === "balance" && tolerance !== undefined) {
    const currency = ` ${draft.currency}`;
    return header.endsWith(currency)
      ? `${header.slice(0, -currency.length)} ~ ${tolerance}${currency}`
      : `${header} ~ ${tolerance}`;
  }
  return header;
}

/**
 * 書き換えたテキストの占める行に、directive がちょうど一つだけあるなら返す。
 *
 * テキストの先頭の行から始まり、下の記入に食い込まずに終わるものだけを認める。
 * 二つ以上あるものや、手前に別の行があるものは、一件のフォームに写せない。
 */
export function findEditedDirective(
  directives: readonly DirectiveJson[],
  location: SourceLocationJson,
  block: string,
): DirectiveJson | undefined {
  const last = location.line + block.split("\n").length - 1;
  const inside = directives.filter(
    ({ location: at }) =>
      at !== undefined &&
      at.file === location.file &&
      at.line <= last &&
      at.end_line >= location.line,
  );
  const [only] = inside;
  return inside.length === 1 &&
    only.location?.line === location.line &&
    only.location.end_line <= last
    ? only
    : undefined;
}
