import { unzipSync, zipSync } from "fflate";

import type { FileMap } from "../ledger/rustledger";
import type { FileStore } from "./fileStore";

/**
 * 台帳の出し入れ。
 *
 * 保存しているのはテキストだけなので、出し入れもテキストのまま行う。
 * 複数ファイル構成をそのまま保てるよう、書き出しは zip にする。
 */

/** 取り込む対象。ブラウザの `File` がそのまま渡せる形にしてある。 */
export type ImportableFile = {
  name: string;
  text(): Promise<string>;
};

export type ImportResult = {
  /** 取り込んだファイルのパス。 */
  imported: string[];
  /** 取り込まなかったファイルと、その理由。 */
  skipped: { name: string; reason: string }[];
  /** 取り込み後の入口ファイル。決められなかったときは undefined。 */
  entryPoint: string | undefined;
};

const LEDGER_EXTENSIONS = [".beancount", ".bean"];
const CONVENTIONAL_ENTRY_POINT = "main.beancount";

function isLedgerFile(name: string): boolean {
  return LEDGER_EXTENSIONS.some((ext) => name.toLowerCase().endsWith(ext));
}

/**
 * 手元の beancount ファイルを取り込む。
 *
 * 同じパスが既にあれば置き換える。台帳として扱えない拡張子のものは取り込まず、
 * 理由を添えて結果に載せる (黙って捨てない)。
 *
 * 入口ファイルが未設定なら、`main.beancount` があればそれを、なければ取り込みが
 * 1 ファイルだけのときにそれを入口にする。どちらでもないときは未設定のままにして、
 * 呼び出し側に選ばせる。
 */
export async function importLedgerFiles(
  store: FileStore,
  files: readonly ImportableFile[],
): Promise<ImportResult> {
  const skipped: ImportResult["skipped"] = [];
  const accepted: FileMap = {};

  for (const file of files) {
    if (!isLedgerFile(file.name)) {
      skipped.push({
        name: file.name,
        reason: `beancount ファイル (${LEDGER_EXTENSIONS.join(", ")}) ではありません`,
      });
      continue;
    }
    accepted[file.name] = await file.text();
  }

  const imported = Object.keys(accepted);
  if (imported.length > 0) {
    await store.writeAll(accepted);
  }

  return {
    imported,
    skipped,
    entryPoint: await resolveEntryPoint(store, imported),
  };
}

async function resolveEntryPoint(
  store: FileStore,
  imported: string[],
): Promise<string | undefined> {
  const current = await store.getEntryPoint();
  if (current !== undefined) return current;

  const chosen = imported.includes(CONVENTIONAL_ENTRY_POINT)
    ? CONVENTIONAL_ENTRY_POINT
    : imported.length === 1
      ? imported[0]
      : undefined;

  if (chosen !== undefined) await store.setEntryPoint(chosen);
  return chosen;
}

/** 台帳全体を zip にまとめる。ファイル構成はそのまま保つ。 */
export async function exportLedgerArchive(
  store: FileStore,
): Promise<Uint8Array> {
  const files = await store.readAll();
  const encoder = new TextEncoder();
  return zipSync(
    Object.fromEntries(
      Object.entries(files).map(([path, content]) => [
        path,
        encoder.encode(content),
      ]),
    ),
  );
}

/** `exportLedgerArchive` が作った zip を、取り込める形に戻す。 */
export function readLedgerArchive(archive: Uint8Array): ImportableFile[] {
  const decoder = new TextDecoder();
  return Object.entries(unzipSync(archive)).map(([name, bytes]) => ({
    name,
    text: () => Promise.resolve(decoder.decode(bytes)),
  }));
}
