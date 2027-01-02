import { useMessages } from "../ui/useMessages";
import { nextFlag, summarizeBalance } from "./entryFormState";
import type { EntrySuggestions } from "./suggestions";
import { SuggestInput } from "./SuggestInput";
import type { EntryFieldsState } from "./useEntryFields";

/**
 * 記入フォームの欄。新しく書くフォームと、台帳にある記入を編集する窓で共有する。
 *
 * 種別は `form.kind` で決まり、選び替える手段はここには置かない。
 * 誤りの吹き出しの位置は、親の `.entry-form` から測る。
 */
export function EntryFields({
  fields,
  suggestions,
  separator,
}: {
  fields: EntryFieldsState;
  suggestions: EntrySuggestions;
  /** 貸借の差額に使う桁区切り (boki-option の `thousands_separator`)。 */
  separator: string;
}) {
  const m = useMessages();
  const { form, bubble, update, updatePosting, removePosting, touch, invalid } =
    fields;
  const balance =
    form.kind === "transaction"
      ? summarizeBalance(form.postings, separator)
      : undefined;

  return (
    <>
      <div className="entry-head">
        <label>
          {m.entry.date}
          <input
            type="date"
            value={form.date}
            onChange={(event) => update({ date: event.target.value })}
            onBlur={() => touch("date")}
            aria-invalid={invalid("date")}
            data-field="date"
          />
        </label>

        {form.kind === "transaction" ? (
          <>
            <div className="entry-flag">
              {/* 押すたびに次の記号へ回る。出るのは台帳に書かれる記号
                  そのものだけで、名前は読み上げに残す */}
              <span>{m.entry.flag}</span>
              <button
                type="button"
                className="entry-flag-toggle"
                aria-label={m.entry.flagNames[form.flag]}
                onClick={() => update({ flag: nextFlag(form.flag) })}
              >
                {form.flag}
              </button>
            </div>
            <label className="wide">
              {m.entry.payee}
              <SuggestInput
                options={suggestions.payees}
                value={form.payee}
                onChange={(payee) => update({ payee })}
                label={m.entry.payee}
                field="payee"
                invalid={invalid("payee")}
                onBlur={() => touch("payee")}
                // 支払先は空のままでよい。Tab で素通りできるように、
                // 何も打っていないうちは候補を出さない
                suggestOnEmpty={false}
              />
            </label>
            <label className="wide">
              {m.entry.narration}
              <input
                value={form.narration}
                onChange={(event) => update({ narration: event.target.value })}
                onBlur={() => touch("narration")}
                aria-invalid={invalid("narration")}
                data-field="narration"
              />
            </label>
          </>
        ) : (
          <label className="wide">
            {m.entry.account}
            <SuggestInput
              options={suggestions.accounts}
              value={form.account}
              onChange={(account) => update({ account })}
              label={m.entry.account}
              field="account"
              invalid={invalid("account")}
              onBlur={() => touch("account")}
            />
          </label>
        )}

        {form.kind === "open" && (
          <label className="wide">
            {m.entry.currencies}
            <input
              value={form.currencies}
              onChange={(event) => update({ currencies: event.target.value })}
              onBlur={() => touch("currencies")}
              aria-invalid={invalid("currencies")}
              data-field="currencies"
            />
          </label>
        )}

        {form.kind === "pad" && (
          <label className="wide">
            {m.entry.source}
            <SuggestInput
              options={suggestions.accounts}
              value={form.source}
              onChange={(source) => update({ source })}
              label={m.entry.source}
              field="source"
              invalid={invalid("source")}
              onBlur={() => touch("source")}
            />
          </label>
        )}

        {form.kind === "balance" && (
          <>
            <label>
              {m.entry.amount}
              <input
                inputMode="decimal"
                value={form.amount}
                onChange={(event) => update({ amount: event.target.value })}
                onBlur={() => touch("amount")}
                aria-invalid={invalid("amount")}
                data-field="amount"
              />
            </label>
            <label>
              {m.entry.currency}
              <SuggestInput
                options={suggestions.currencies}
                value={form.currency}
                onChange={(currency) => update({ currency })}
                label={m.entry.currency}
                field="currency"
                invalid={invalid("currency")}
                onBlur={() => touch("currency")}
              />
            </label>
          </>
        )}
      </div>

      {form.kind === "transaction" && (
        <>
          <table className="entry-postings" data-field="postings">
            <thead>
              <tr>
                <th>{m.entry.account}</th>
                <th>{m.entry.amount}</th>
                <th>{m.entry.currency}</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {form.postings.map((posting, index) => (
                <tr key={index}>
                  <td>
                    <SuggestInput
                      options={suggestions.accounts}
                      value={posting.account}
                      onChange={(account) => updatePosting(index, { account })}
                      label={`${m.entry.account} ${index + 1}`}
                      field={`account:${index}`}
                      invalid={invalid(`account:${index}`)}
                      onBlur={() => touch(`account:${index}`)}
                    />
                  </td>
                  <td>
                    <input
                      inputMode="decimal"
                      aria-label={`${m.entry.amount} ${index + 1}`}
                      value={posting.amount}
                      onChange={(event) =>
                        updatePosting(index, { amount: event.target.value })
                      }
                      onBlur={() => touch(`amount:${index}`)}
                      aria-invalid={invalid(`amount:${index}`)}
                      data-field={`amount:${index}`}
                    />
                  </td>
                  <td>
                    <SuggestInput
                      options={suggestions.currencies}
                      value={posting.currency}
                      onChange={(currency) =>
                        updatePosting(index, { currency })
                      }
                      label={`${m.entry.currency} ${index + 1}`}
                      field={`currency:${index}`}
                      invalid={invalid(`currency:${index}`)}
                      onBlur={() => touch(`currency:${index}`)}
                    />
                  </td>
                  <td>
                    {/* 削除ボタンは、いちばん下の空行以外に出す */}
                    {form.postings.length > 2 &&
                      index < form.postings.length - 1 && (
                        <button
                          type="button"
                          className="remove-posting"
                          tabIndex={-1}
                          aria-label={m.entry.removePosting}
                          title={m.entry.removePosting}
                          onClick={() => removePosting(index)}
                        >
                          ×
                        </button>
                      )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>

          {balance !== undefined && (
            <p
              className={`entry-balance entry-balance-${balance.kind}`}
              role="status"
            >
              {balance.kind === "balanced"
                ? m.entry.balanced
                : balance.kind === "autoFill"
                  ? m.entry.autoFill(balance.text)
                  : m.entry.imbalance(balance.text)}
            </p>
          )}

          <div className="entry-labels">
            <label>
              {m.entry.tags}
              <input
                value={form.tags}
                onChange={(event) => update({ tags: event.target.value })}
                onBlur={() => touch("tags")}
                aria-invalid={invalid("tags")}
                data-field="tags"
              />
            </label>
            <label>
              {m.entry.links}
              <input
                value={form.links}
                onChange={(event) => update({ links: event.target.value })}
                onBlur={() => touch("links")}
                aria-invalid={invalid("links")}
                data-field="links"
              />
            </label>
          </div>
        </>
      )}

      {bubble && (
        <p
          className="field-bubble"
          role="alert"
          style={{ top: bubble.top, left: bubble.left }}
        >
          {bubble.text}
        </p>
      )}
    </>
  );
}
