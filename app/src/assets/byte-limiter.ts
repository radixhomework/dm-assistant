import { Readable, Transform } from "node:stream";
import { AssetTooLargeError } from "./asset-errors.js";

export type ByteSource = Readable;

/**
 * Pass-through limiter (ARCHITECTURE §6: the cap is enforced on the
 * transfer, not checked after it). The source flows through untouched
 * until it has carried `maxBytes` bytes; the next byte aborts the
 * stream with the too-large error, so nothing past the limit reaches
 * the store. `bytesSeen` is readable once the transfer ended.
 */
export class ByteLimiter {
  private readonly transform: Transform;
  bytesSeen = 0;
  exceeded = false;

  constructor(maxBytes: number) {
    this.transform = new Transform({
      transform: (chunk: Buffer, _encoding, callback) => {
        this.bytesSeen += chunk.length;
        if (this.bytesSeen > maxBytes) {
          this.exceeded = true;
          callback(new AssetTooLargeError());
          return;
        }
        callback(null, chunk);
      },
    });
  }

  wrap(source: ByteSource): ByteSource {
    source.on("error", (error: Error) => this.transform.destroy(error));
    // Past the limit the source is released, not destroyed: the request
    // stays readable so the 413 answer can be sent, but nothing more is
    // pulled from it.
    this.transform.on("close", () => source.unpipe(this.transform));
    return source.pipe(this.transform, { end: true });
  }
}
