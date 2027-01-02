import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
  type Ref,
} from "react";

import type { AccountRoots } from "../ledger/accountRoots";
import type { DirectiveJson } from "../ledger/rustledger";
import { useComposingText } from "../ui/composingText";
import { useHeightAboveKeyboard } from "../ui/softKeyboard";
import { useMessages } from "../ui/useMessages";
import { under } from "./accountGroups";
import { DrillDownPanel, FlatPanel } from "./AccountGrid";
import type { DraftProblem } from "./draft";
import { QuickDate } from "./QuickDate";
import { readRecent, recentIn } from "./recentAccounts";
import type { SimpleState } from "./simpleDraft";
import {
  matchOptions,
  recentLedgerAccounts,
  recentPayees,
  type EntrySuggestions,
  type RecentAccountRole,
} from "./suggestions";

/**
 * 簡易の記入の、詳細の段。上半分で確かめ、下半分で操作する。
 *
 * 上半分には金額・日付と四つの欄が常に並ぶ。下半分には、いま選んでいる欄の操作
 * (勘定科目か出金元のタイル、取引先の候補) だけが出る。保存は、必須の欄が揃えば
 * いつでも押せる。
 *
 * 欄は勘定科目 → 出金元 (入金先) → 取引先 → 摘要の順に進む。出金元がすでに
 * 選んであっても飛ばさない。毎回同じ回数・同じ順番で押せるようにするため。
 */

type Field = "account" | "funding" | "payee" | "narration";

/** 取引先の候補に出す数。 */
const QUICK_PAYEES = 6;

/** 「最近使用」に出す勘定科目の数。 */
const RECENT_SHOWN = 8;

const PANEL_ID = "simple-bottom";

/**
 * 変換の確定に使われたキーか。
 *
 * Safari は確定の Enter を `compositionend` の後に届けるので、変換中かどうかの
 * 印だけでは見分けられない。そのときの `keyCode` は 229 になる。
 */
function confirmsComposition(event: KeyboardEvent): boolean {
  return event.nativeEvent.isComposing || event.keyCode === 229;
}

/** 「最近使用」を、台帳のどの役割の科目から集めるか。 */
function recentRole(
  { kind, direction }: SimpleState,
  field: "account" | "funding",
): RecentAccountRole {
  return kind === "balance" ? "balance-account" : `${direction}-${field}`;
}

export type SimpleDetailsProps = {
  form: SimpleState;
  /** 桁区切りを付けた、見せるための金額。 */
  amount: string;
  /** いまの記入の誤り。一つでもあれば保存できない。 */
  problems: readonly DraftProblem[];
  saving: boolean;
  /** この段に入ったとき、最初に選んでいる欄。 */
  startAt: "account" | "funding";
  /** それぞれの欄で選べる勘定科目の根。一覧もこの順に並ぶ。 */
  choices: { account: readonly string[]; funding: readonly string[] };
  roots: AccountRoots;
  suggestions: EntrySuggestions;
  directives: readonly DirectiveJson[];
  /** 段の頭の行。 */
  head: ReactNode;
  /** 保存できなかったときの知らせ。 */
  failure: ReactNode;
  /** 勘定科目の一覧で、いま開いている階層の経路。URL と同期して戻る操作で戻れる。 */
  drillPath: readonly string[];
  /** 子を持つ科目を開いて下の階層へ移る。 */
  onDrillOpen(account: string): void;
  /** 一つ上の階層へ戻る。 */
  onDrillBack(): void;
  /** 階層を根の直下に戻す。 */
  onDrillReset(): void;
  onUpdate(patch: Partial<SimpleState>): void;
  onEditAmount(): void;
  /** 保存する。取引先と摘要は、変換中の字も含めて見えているまま渡す。 */
  onSave(typed: Pick<SimpleState, "payee" | "narration">): void;
};

export function SimpleDetails({
  form,
  amount,
  problems,
  saving,
  startAt,
  choices,
  roots,
  suggestions,
  directives,
  head,
  failure,
  drillPath,
  onDrillOpen,
  onDrillBack,
  onDrillReset,
  onUpdate,
  onEditAmount,
  onSave,
}: SimpleDetailsProps) {
  const m = useMessages();
  const transaction = form.kind === "transaction";
  // 残高には出金元が無い
  const start = transaction ? startAt : "account";

  const [field, setField] = useState<Field>(start);
  // 矢印キーで指している取引先の候補。指していなければ -1
  const [active, setActive] = useState(-1);

  const dateInput = useRef<HTMLInputElement>(null);
  const accountRow = useRef<HTMLButtonElement>(null);
  const fundingRow = useRef<HTMLButtonElement>(null);
  const payeeInput = useRef<HTMLInputElement>(null);
  const narrationInput = useRef<HTMLInputElement>(null);
  const listId = useId();

  const payee = useComposingText(form.payee, (next) =>
    onUpdate({ payee: next }),
  );
  const narration = useComposingText(form.narration, (next) =>
    onUpdate({ narration: next }),
  );

  const today = new Date().toLocaleDateString("sv-SE");
  const quickPayees = useMemo(
    () => recentPayees(directives, today, QUICK_PAYEES, form.account),
    [directives, today, form.account],
  );
  const matched = useMemo(
    () =>
      payee.text.trim() === ""
        ? []
        : matchOptions(suggestions.payees, payee.text),
    [suggestions, payee.text],
  );
  const picking = field === "funding" ? "funding" : "account";
  const role = recentRole(form, picking);
  const ledgerRecent = useMemo(
    () => recentLedgerAccounts(directives, today, role, roots),
    [directives, today, role, roots],
  );
  const pickable = under(suggestions.accounts, choices[picking]);
  const recent = recentIn(
    readRecent(picking),
    ledgerRecent,
    pickable,
    RECENT_SHOWN,
  );
  const listing = field === "payee" && matched.length > 0;

  // キーボードが出たら、残った高さにこの段を収め直す。欄を見せるために
  // ブラウザが画面をずらしていれば、頭に戻す
  const height = useHeightAboveKeyboard();
  const keyboardOpen = height !== undefined;
  useEffect(() => {
    if (height === undefined) return;
    window.scrollTo(0, 0);
    document.activeElement
      ?.closest(".simple-row")
      ?.scrollIntoView({ block: "nearest" });
  }, [height, field]);

  useEffect(() => {
    if (active < 0) return;
    document
      .getElementById(`${listId}-${active}`)
      ?.scrollIntoView({ block: "nearest" });
  }, [active, listId]);

  /*
   * 欄を移る。
   *
   * iOS Safari は、タップのイベントの中で同期的に focus() を呼んだときだけ
   * キーボードを出す。effect に回さず、必ずイベントハンドラから呼ぶ。勘定科目の
   * 行にも focus() するのは、開いているキーボードを閉じるため。
   */
  const moveTo = (next: Field) => {
    if (next !== "account" && drillPath.length > 0) onDrillReset();
    switch (next) {
      case "account":
        accountRow.current?.focus();
        break;
      case "funding":
        fundingRow.current?.focus();
        break;
      case "payee":
        payeeInput.current?.focus();
        break;
      case "narration":
        narrationInput.current?.focus();
        break;
    }
    setField(next);
    setActive(-1);
  };

  const chooseAccount = (account: string) => {
    onUpdate({ account });
    // 残高には続きの欄が無い
    if (transaction) moveTo("funding");
  };
  const chooseFunding = (funding: string) => {
    onUpdate({ funding });
    moveTo("payee");
  };
  const choosePayee = (chosen: string) => {
    // 先に欄を移る。変換中なら、ここで確定した字が欄に入るので、そのあとに
    // 選んだ取引先で上書きする
    moveTo("narration");
    payee.set(chosen);
  };

  const ready = problems.length === 0;
  const submit = () =>
    onSave({ payee: payee.text, narration: narration.text });

  /** 摘要まで打ち終えたとき。揃っていれば保存し、足りなければその欄へ戻る。 */
  const finish = () => {
    if (saving) return;
    if (ready) {
      submit();
      return;
    }
    if (form.account === "") {
      moveTo("account");
      return;
    }
    if (form.funding === "") {
      moveTo("funding");
      return;
    }
    switch (problems[0].field) {
      case "date":
        dateInput.current?.focus();
        break;
      case "payee":
        moveTo("payee");
        break;
      case "amount":
      case "currency":
        onEditAmount();
        break;
    }
  };

  const onPayeeKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (payee.isComposing() || confirmsComposition(event)) return;

    if (event.key === "Enter") {
      event.preventDefault();
      if (listing && active >= 0) choosePayee(matched[active]);
      else moveTo("narration");
      return;
    }
    if (!listing) return;

    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActive((current) => (current + 1) % matched.length);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActive((current) => (current <= 0 ? matched.length : current) - 1);
    } else if (event.key === "Escape") {
      setActive(-1);
    }
  };

  const onNarrationKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (narration.isComposing() || confirmsComposition(event)) return;
    if (event.key !== "Enter") return;
    event.preventDefault();
    finish();
  };

  const labels: Record<Field, string> = {
    account: m.entry.account,
    funding:
      form.direction === "expense" ? m.entry.simple.from : m.entry.simple.into,
    payee: m.entry.payee,
    narration: m.entry.narration,
  };
  const choosing = field === "account" || field === "funding";
  const showPayeeChips =
    field === "payee" && payee.text.trim() === "" && quickPayees.length > 0;
  const suggesting = showPayeeChips || listing;
  const fitted =
    height === undefined
      ? undefined
      : ({ "--visible-height": `${height}px` } as CSSProperties);

  return (
    <div
      className="simple-details"
      data-keyboard={keyboardOpen ? "true" : undefined}
      style={fitted}
    >
      {head}

      <div className="simple-confirm">
        <div className="simple-fields">
          <div className="simple-summary">
            {/* 金額は押すと金額の段に戻って打ち直せる */}
            <button
              type="button"
              className="simple-total"
              aria-label={m.entry.simple.editAmount(
                `${amount} ${form.currency}`,
              )}
              onClick={onEditAmount}
            >
              <span className="currency">{form.currency}</span>
              <span className="number">{amount}</span>
            </button>
            <QuickDate
              ref={dateInput}
              value={form.date}
              onChange={(date) => onUpdate({ date })}
            />
          </div>

          <ChoiceRow
            ref={accountRow}
            label={labels.account}
            value={form.account}
            focused={field === "account"}
            autoFocus={start === "account"}
            onPress={() => {
              if (drillPath.length > 0) onDrillReset();
              moveTo("account");
            }}
          />

          {transaction && (
            <>
              <ChoiceRow
                ref={fundingRow}
                label={labels.funding}
                value={form.funding}
                focused={field === "funding"}
                autoFocus={start === "funding"}
                onPress={() => moveTo("funding")}
              />

              {/* 打つ二つの欄は、選んでいないあいだも置いておく。無い欄には
                  タップの中で focus() できない */}
              <label className="simple-row" data-focused={field === "payee"}>
                <span className="label">{labels.payee}</span>
                <input
                  ref={payeeInput}
                  role="combobox"
                  aria-label={labels.payee}
                  aria-autocomplete="list"
                  aria-expanded={listing}
                  aria-controls={listId}
                  aria-activedescendant={
                    listing && active >= 0 ? `${listId}-${active}` : undefined
                  }
                  autoComplete="off"
                  enterKeyHint="next"
                  value={payee.text}
                  onChange={(event) => {
                    payee.handlers.onChange(event);
                    setActive(-1);
                  }}
                  onCompositionStart={payee.handlers.onCompositionStart}
                  onCompositionEnd={payee.handlers.onCompositionEnd}
                  onFocus={() => setField("payee")}
                  onKeyDown={onPayeeKey}
                />
              </label>

              <label
                className="simple-row"
                data-focused={field === "narration"}
              >
                <span className="label">{labels.narration}</span>
                <input
                  ref={narrationInput}
                  aria-label={labels.narration}
                  autoComplete="off"
                  enterKeyHint="done"
                  value={narration.text}
                  onChange={narration.handlers.onChange}
                  onCompositionStart={narration.handlers.onCompositionStart}
                  onCompositionEnd={narration.handlers.onCompositionEnd}
                  onFocus={() => setField("narration")}
                  onKeyDown={onNarrationKey}
                />
              </label>
            </>
          )}
        </div>

        {failure}

        {/* 上パネルの一番下に横長の保存ボタンを置く */}
        <div className="simple-save-row">
          <button
            type="button"
            className="simple-next"
            disabled={!ready || saving}
            onClick={submit}
          >
            {saving ? m.entry.saving : m.entry.save}
          </button>
        </div>
      </div>

      {choosing && (
        <div className="simple-bottom" id={PANEL_ID} data-mode="pick">
          {field === "account" ? (
            <DrillDownPanel
              key="account"
              label={labels.account}
              recent={recent}
              options={pickable}
              roots={roots}
              rootOrder={choices.account}
              value={form.account}
              path={drillPath}
              onOpen={onDrillOpen}
              onBack={onDrillBack}
              onChoose={chooseAccount}
            />
          ) : (
            <FlatPanel
              key="funding"
              label={labels.funding}
              recent={recent}
              options={pickable}
              roots={roots}
              rootOrder={choices.funding}
              value={form.funding}
              onChoose={chooseFunding}
            />
          )}
        </div>
      )}

      {suggesting && (
        <div
          className="simple-bottom"
          id={PANEL_ID}
          data-mode="suggest"
          data-suggest={showPayeeChips ? "chips" : "matches"}
        >
          <div className="simple-bottom-body">
            {showPayeeChips && (
              <PayeeChips
                label={m.entry.simple.candidates(labels.payee)}
                payees={quickPayees}
                onChoose={choosePayee}
              />
            )}

            {listing && (
              <ul
                className="simple-matches"
                id={listId}
                role="listbox"
                aria-label={m.entry.simple.candidates(labels.payee)}
              >
                {matched.map((option, index) => (
                  <li
                    key={option}
                    id={`${listId}-${index}`}
                    role="option"
                    aria-selected={index === active}
                    // 欄から離れるとキーボードが閉じるので、押しても焦点を移さない
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => choosePayee(option)}
                  >
                    {option}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

/** 勘定科目を選ぶ行。押すと、下半分がこの欄のタイルになる。 */
function ChoiceRow({
  ref,
  label,
  value,
  focused,
  autoFocus,
  onPress,
}: {
  ref: Ref<HTMLButtonElement>;
  label: string;
  value: string;
  focused: boolean;
  /** 段に入ったときに焦点を置くか。 */
  autoFocus: boolean;
  onPress(): void;
}) {
  const m = useMessages();

  return (
    <button
      ref={ref}
      type="button"
      className="simple-row"
      data-focused={focused}
      aria-expanded={focused}
      aria-controls={PANEL_ID}
      autoFocus={autoFocus}
      onClick={onPress}
    >
      <span className="label">{label}</span>
      <span className="value" data-unset={value === ""}>
        {value === "" ? m.entry.simple.unset : value}
      </span>
    </button>
  );
}

/** 何も打っていないうちに出す取引先の候補。一行に並べ、はみ出す分は横に送る。 */
function PayeeChips({
  label,
  payees,
  onChoose,
}: {
  label: string;
  payees: readonly string[];
  onChoose(payee: string): void;
}) {
  if (payees.length === 0) return null;

  return (
    <div className="simple-quick-chips" role="group" aria-label={label}>
      {payees.map((payee) => (
        <button
          key={payee}
          type="button"
          // 欄から離れるとキーボードが閉じるので、押しても焦点を移さない
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => onChoose(payee)}
        >
          {payee}
        </button>
      ))}
    </div>
  );
}
