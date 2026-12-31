/** GitHub への通信。テストからは偽の GitHub を渡す。 */
export type Upstream = (request: Request) => Promise<Response>;

/** 応答を途中のキャッシュに残さない。`_headers` は Worker の応答には付かない。 */
export const PRIVATE_HEADERS = {
  "cache-control": "no-store",
  "x-content-type-options": "nosniff",
};

/** boki の画面からの通信か。ほかのサイトのページからは使わせない。 */
export function fromBokiItself(request: Request): boolean {
  return request.headers.get("sec-fetch-site") === "same-origin";
}

export function refuse(
  status: number,
  message: string,
  headers: Record<string, string> = {},
): Response {
  return new Response(`${message}\n`, {
    status,
    headers: { "content-type": "text/plain", ...PRIVATE_HEADERS, ...headers },
  });
}
