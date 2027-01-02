import { useState, type RefObject } from "react";

import type { AccountRoots } from "../ledger/accountRoots";
import { useMessages } from "../ui/useMessages";
import {
  validateDraft,
  type DraftProblem,
  type EntryDraft,
  type PostingDraft,
} from "./draft";
import {
  emptyPosting,
  isBlank,
  keyOf,
  problemText,
  toDraft,
  type FormState,
} from "./entryFormState";

/** 誤りを指す吹き出し。フォームの中の、その欄のすぐ下に置く。 */
export type Bubble = { text: string; top: number; left: number };

export type EntryFieldsState = {
  form: FormState;
  /** いまの欄から組み立てた directive。 */
  draft: EntryDraft;
  problems: DraftProblem[];
  bubble: Bubble | undefined;
  update(patch: Partial<FormState>): void;
  updatePosting(index: number, patch: Partial<PostingDraft>): void;
  removePosting(index: number): void;
  /** 触り終えた欄として覚える。 */
  touch(key: string): void;
  /** その欄に、いま見せている誤りがあるか。枠の色に使う。 */
  invalid(key: string): boolean;
  /** 保存を押したあとだけ見せる誤りを、見せるかどうか。 */
  setAttempted(attempted: boolean): void;
  /** 欄を丸ごと入れ替え、誤りの表示も最初に戻す。 */
  replace(next: FormState | ((current: FormState) => FormState)): void;
  /**
   * 保存の前に欄を確かめる。誤りがあれば、画面でいちばん早い欄に吹き出しを出して
   * false を返す。
   */
  validate(): boolean;
};

/**
 * 記入フォームの欄の状態。新しく書くフォームと、台帳にある記入を編集する窓で
 * 共有する。何を保存するかは、使う側が `draft` から決める。
 */
export function useEntryFields(
  /** 欄を囲む `<form>`。誤りの欄を DOM の並び順で探すのに使う。 */
  formElement: RefObject<HTMLFormElement | null>,
  initial: () => FormState,
  roots: AccountRoots,
  /** 欄が書き換わったときに呼び出す関数。前回の保存の結果を消すのに使う。 */
  onEdit: () => void,
): EntryFieldsState {
  const m = useMessages();
  const [form, setForm] = useState(initial);
  // 打っている最中に赤くしない。触り終えた欄と、保存を押したあとだけ見せる。
  const [touched, setTouched] = useState<string[]>([]);
  const [attempted, setAttempted] = useState(false);
  // 保存を押したときに、いちばん早い誤りの欄に出す吹き出し
  const [bubble, setBubble] = useState<Bubble | undefined>(undefined);

  const draft = toDraft(form);
  const problems = validateDraft(draft, roots);

  const update = (patch: Partial<FormState>) => {
    setForm((current) => ({ ...current, ...patch }));
    // 直し始めたら引っ込める。次に保存を押したときに、また今いちばん早い
    // 誤りを指す
    setBubble(undefined);
    onEdit();
  };

  /**
   * いま誤りのある欄のうち、画面でいちばん早いものを指して吹き出しを出す。
   *
   * 並び順は DOM から採る。
   */
  const pointAtFirstProblem = () => {
    const container = formElement.current;
    if (container === null) return;

    const shown = new Map(problems.map((problem) => [keyOf(problem), problem]));
    for (const element of container.querySelectorAll<HTMLElement>(
      "[data-field]",
    )) {
      const problem = shown.get(element.dataset.field ?? "");
      if (problem === undefined) continue;

      const box = element.getBoundingClientRect();
      const around = container.getBoundingClientRect();
      setBubble({
        text: problemText(problem, m, roots),
        top: box.bottom - around.top,
        left: box.left - around.left,
      });
      element.focus();
      return;
    }
  };

  return {
    form,
    draft,
    problems,
    bubble,
    update,
    updatePosting: (index, patch) => {
      const postings = form.postings.map((posting, at) =>
        at === index ? { ...posting, ...patch } : posting,
      );
      // いちばん下の行に何か入ったら、その下に空の行を出す
      if (index === postings.length - 1 && !isBlank(postings[index])) {
        postings.push(emptyPosting());
      }
      update({ postings });
    },
    removePosting: (index) =>
      update({ postings: form.postings.filter((_, at) => at !== index) }),
    touch: (key) =>
      setTouched((current) =>
        current.includes(key) ? current : [...current, key],
      ),
    invalid: (key) =>
      problems.some(
        (problem) =>
          keyOf(problem) === key && (attempted || touched.includes(key)),
      ),
    setAttempted,
    replace: (next) => {
      setForm(next);
      setTouched([]);
      setAttempted(false);
      setBubble(undefined);
    },
    validate: () => {
      setAttempted(true);
      if (problems.length === 0) return true;
      pointAtFirstProblem();
      return false;
    },
  };
}
