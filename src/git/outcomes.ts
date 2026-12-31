import type {
  FetchOutcome,
  PullOutcome,
  PushOutcome,
} from "../storage/repository";
import type { Messages } from "../ui/messages";
import { settledSync, type SyncOutcome } from "./sync";

/**
 * git の操作の結果を、そのまま見せられる一文にする。
 *
 * 上のバー (`SyncBar`) と git の画面が同じ文言を出せるように、画面ではなく
 * ここに置く。
 */

/** 取ってきた結果。 */
export function fetched(outcome: FetchOutcome, m: Messages): string {
  return outcome.status === "fetched" ? m.git.fetched : unreached(outcome, m);
}

/** 相手とやり取りできなかった理由。届かないのと、断られたのを分ける。 */
export function unreached(
  outcome: Extract<FetchOutcome, { status: "unreachable" | "unauthorized" }>,
  m: Messages,
): string {
  return outcome.status === "unauthorized"
    ? m.git.unauthorized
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
    case "unauthorized":
      return unreached(outcome, m);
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
    case "unauthorized":
      return unreached(outcome, m);
  }
}

/**
 * 取り込んで送った結果。
 *
 * 通ったときは「同期完了」だけを出す。
 * 止まったときは、止まった段階 (取り込みか送信か) の理由をそのまま出す。
 */
export function synced(outcome: SyncOutcome, m: Messages): string {
  if (settledSync(outcome)) return m.git.syncDone;
  if (outcome.push === undefined) return pulled(outcome.pull, m);
  return pushed(outcome.push, m);
}
