import { connect } from "node:net";
import type { IncomingHttpHeaders } from "node:http";

export type RawAnswer = { status: number; headers: IncomingHttpHeaders; body: Buffer };

const CRLF = "\r\n";

/**
 * A `Transfer-Encoding: chunked` PUT on a raw socket, for the specs of
 * what happens when the server answers before the body is consumed
 * (an upload cut short at the size cap): the http client never
 * concludes in that case, so those specs speak raw. Resolves once the
 * answer's headers and body have arrived.
 */
export function putChunked(
  port: number,
  options: { path: string; cookie: string; chunks: Buffer[] },
): Promise<RawAnswer> {
  const pending = [...options.chunks];
  return new Promise((resolve, reject) => {
    const sock = connect(port, "127.0.0.1", () => {
      const head = [
        `PUT ${options.path} HTTP/1.1`,
        "Host: 127.0.0.1",
        `cookie: ${options.cookie}`,
        "content-type: image/png",
        "Transfer-Encoding: chunked",
        "",
        "",
      ].join(CRLF);
      sock.write(head);
      // One framed chunk per write — a backpressured write is retried
      // once the buffer drains, never half-sent.
      const frames = pending.splice(0).map((chunk) =>
        Buffer.concat([Buffer.from(`${chunk.length.toString(16)}${CRLF}`), chunk, Buffer.from(CRLF)]),
      );
      const send = (): void => {
        while (frames.length > 0) {
          if (!sock.write(frames.shift()!)) {
            sock.once("drain", send);
            return;
          }
        }
        sock.write(`0${CRLF}${CRLF}`);
      };
      send();
    });

    let buffer = Buffer.alloc(0);
    sock.on("data", (part: Buffer) => {
      buffer = Buffer.concat([buffer, part]);
      const headerEnd = buffer.indexOf(`${CRLF}${CRLF}`);
      if (headerEnd < 0) return;
      const lines = buffer.subarray(0, headerEnd).toString("latin1").split(CRLF);
      const headers: IncomingHttpHeaders = {};
      for (const line of lines.slice(1)) {
        const colon = line.indexOf(":");
        if (colon > 0) {
          headers[line.slice(0, colon).trim().toLowerCase()] = line.slice(colon + 1).trim();
        }
      }
      const body = buffer.subarray(headerEnd + 2 * CRLF.length);
      const length = Number(headers["content-length"] ?? 0);
      if (body.length < length) return;
      sock.destroy();
      resolve({ status: Number(lines[0]!.split(" ")[1]), headers, body: body.subarray(0, length) });
    });
    sock.on("error", reject);
  });
}
