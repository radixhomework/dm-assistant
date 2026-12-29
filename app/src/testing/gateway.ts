import { request as httpRequest, type IncomingHttpHeaders } from "node:http";

export type GatewayAnswer = { status: number; headers: IncomingHttpHeaders; body: Buffer };

/** The stable error code of an answer, when it carries one. */
export function codeOf(answer: GatewayAnswer): unknown {
  try {
    return JSON.parse(answer.body.toString("utf8")).code;
  } catch {
    return undefined;
  }
}

/**
 * A raw HTTP request to the spec's own in-process server: full control
 * over Content-Length versus a chunked body.
 */
export function send(
  port: number,
  options: {
    method: string;
    path: string;
    headers?: Record<string, string>;
    chunks?: Buffer[];
  },
): Promise<GatewayAnswer> {
  return new Promise((resolve, reject) => {
    let settled = false;
    // codeql[clear-text-transmission-of-sensitive-cookie] Test fixture:
    // the cookie is a signed row of the throwaway test database, sent
    // over localhost HTTP to this spec's own in-process server.
    const req = httpRequest(
      { host: "127.0.0.1", port, method: options.method, path: options.path, headers: options.headers },
      (res) => {
        const parts: Buffer[] = [];
        res.on("data", (part: Buffer) => parts.push(part));
        res.on("end", () => {
          settled = true;
          resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(parts) });
        });
        res.on("error", reject);
      },
    );
    // A server that cuts the transfer short (413) resets the socket
    // while the client may still be writing: the answer is the point,
    // not the write failure that follows it.
    req.on("error", (error) => {
      if (!settled) reject(error);
    });
    for (const chunk of options.chunks ?? []) req.write(chunk);
    req.end();
  });
}
