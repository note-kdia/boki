import type { AppCaches } from "../pwa/swCore";

/**
 * メモリの上の `CacheStorage`。Node にも happy-dom にも本物が無いので、
 * Service Worker のテストではこれを端末のキャッシュに見立てる。
 */
export function memoryCaches(): AppCaches {
  const stored = new Map<string, Map<string, Response>>();

  return {
    has: (name) => Promise.resolve(stored.has(name)),
    keys: () => Promise.resolve([...stored.keys()]),
    delete: (name) => Promise.resolve(stored.delete(name)),
    open: (name) => {
      const entries = stored.get(name) ?? new Map<string, Response>();
      stored.set(name, entries);
      return Promise.resolve({
        // 本物と同じく、取り出すたびに読める応答を返す
        match: (path) => Promise.resolve(entries.get(path)?.clone()),
        put: (path, response) => {
          entries.set(path, response);
          return Promise.resolve();
        },
      });
    },
  };
}
