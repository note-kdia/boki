import type {
  FetchOutcome,
  PullOutcome,
  PushOutcome,
} from "../storage/repository";
import type { Messages } from "../ui/messages";

/**
 * git の操作の結果を、そのまま見せられる一文にする。
 *
 * 上のバー (`SyncBar`) と git の画面が同じ文言を出せるように、画面ではなく
 * ここに置く。
 */

/** 取ってきた結果。 */
export function fetched(outcome: FetchOutcome, m: Messages): string {
  return outcome.status === "fetched"
    ? m.git.fetched
    : m.git.unreachable(outcome.reason);
}

/** 取り込んだ結果。 */
export function pulled(outcome: PullOutcome, m: Messages): string {
  switch (outcome.status) {
    case "up-to-date":
      return m.git.upToDate;
    case "fast-forwarded":
      return m.git.pulled;
    case "merged":
      return m.git.merged;
    case "conflicted":
      return m.git.conflicted(outcome.paths);
    case "unrelated":
      return m.git.unrelated;
    case "unsupported":
      return m.git.unsupported;
    case "unfinished-merge":
      return m.git.unfinishedMerge;
    case "unreachable":
      return m.git.unreachable(outcome.reason);
  }
}

/** 送った結果。 */
export function pushed(outcome: PushOutcome, m: Messages): string {
  switch (outcome.status) {
    case "pushed":
      return m.git.pushed;
    case "rejected":
      return m.git.behind;
    case "unreachable":
      return m.git.unreachable(outcome.reason);
  }
}
