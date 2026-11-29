import { open5eEnvelopeSchema } from "@dm/schemas";
import { EndpointUnreachableError } from "./import-errors.js";

/**
 * Dataset payload handling for the FILE origin. The ENDPOINT-URL
 * origin (server-side fetch with the SSRF guard: HTTPS enforced,
 * DNS resolved and verified against private ranges, the connection
 * pinned to the validated address, pagination under a page cap) is
 * DORMANT since 2026-11-29 — CodeQL's taint analysis flags the guarded
 * fetch (js/request-forgery) and the DM deferred the origin to a later
 * roadmap phase. The complete implementation is preserved commented at
 * the bottom of this file (commit history: "Pin the dataset fetch to
 * the validated address"); the revival change restores it together
 * with its spec and the web origin picker.
 */

/** A payload is either a bare array of elements or the Open5e
 * paginated envelope (`results[]` + `next`). */
export function extractElements(payload: unknown): unknown[] {
  const envelope = open5eEnvelopeSchema.safeParse(payload);
  if (envelope.success) {
    return envelope.data.results;
  }
  if (Array.isArray(payload)) {
    return payload;
  }
  throw new EndpointUnreachableError(
    "the payload is neither a bare array nor an Open5e envelope",
  );
}

/*
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { request as httpsRequest } from "node:https";
import type { IncomingMessage } from "node:http";
import { EndpointUnreachableError, UrlRefusedError } from "./import-errors.js";

export const MAX_DATASET_PAGES = 20;

export function isPrivateAddress(address: string): boolean {
  const version = isIP(address);
  if (version === 4) {
    const [a, b] = address.split(".").map(Number);
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    return false;
  }
  if (version === 6) {
    const lower = address.toLowerCase();
    if (lower === "::" || lower === "::1") return true;
    if (lower.startsWith("fc") || lower.startsWith("fd")) return true;
    if (
      lower.startsWith("fe8") ||
      lower.startsWith("fe9") ||
      lower.startsWith("fea") ||
      lower.startsWith("feb")
    ) {
      return true;
    }
    return false;
  }
  return false;
}

export async function assertPublicHttpsUrl(
  raw: string,
): Promise<{ url: URL; address: string; family: 4 | 6 }> {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new UrlRefusedError(`'${raw}' is not a URL`);
  }
  if (url.protocol !== "https:") {
    throw new UrlRefusedError("only HTTPS URLs are fetched");
  }
  if (isPrivateAddress(url.hostname)) {
    throw new UrlRefusedError("private addresses are refused");
  }
  const addresses = await lookup(url.hostname, { all: true }).catch(
    () => null,
  );
  if (addresses === null || addresses.length === 0) {
    throw new UrlRefusedError(`'${url.hostname}' does not resolve`);
  }
  for (const { address } of addresses) {
    if (isPrivateAddress(address)) {
      throw new UrlRefusedError("private addresses are refused");
    }
  }
  const resolved = addresses[0];
  return { url, address: resolved.address, family: resolved.family as 4 | 6 };
}

export type DatasetResponse = { status: number | undefined; text: string };

function pinnedGet(url: URL, address: string, family: 4 | 6): Promise<DatasetResponse> {
  return new Promise((resolve, reject) => {
    const request = httpsRequest(
      url,
      {
        lookup: (_hostname, options, callback) => {
          if (options.all) {
            callback(null, [{ address, family }]);
          } else {
            callback(null, address, family);
          }
        },
        headers: { accept: "application/json" },
      },
      (response: IncomingMessage) => {
        const chunks: Buffer[] = [];
        response.on("data", (chunk: Buffer) => chunks.push(chunk));
        response.on("end", () =>
          resolve({
            status: response.statusCode,
            text: Buffer.concat(chunks).toString("utf8"),
          }),
        );
      },
    );
    request.setTimeout(30000, () => request.destroy(new Error("timeout")));
    request.on("error", reject);
    request.end();
  });
}

export type DatasetTransport = (
  url: URL,
  address: string,
  family: 4 | 6,
) => Promise<DatasetResponse>;

export async function fetchDataset(
  rawUrl: string,
  transport: DatasetTransport = pinnedGet,
): Promise<unknown[]> {
  const elements: unknown[] = [];
  let target: { url: URL; address: string; family: 4 | 6 } | null =
    await assertPublicHttpsUrl(rawUrl);
  for (let page = 0; target !== null && page < MAX_DATASET_PAGES; page += 1) {
    const { url, address, family } = target;
    const response = await transport(url, address, family).catch(() => null);
    if (response === null || !response.status || response.status >= 400) {
      throw new EndpointUnreachableError(
        `the endpoint '${url}' did not answer correctly`,
      );
    }
    let payload: unknown;
    try {
      payload = JSON.parse(response.text) as unknown;
    } catch {
      payload = null;
    }
    if (payload === null) {
      throw new EndpointUnreachableError("the endpoint sent an unreadable body");
    }
    elements.push(...extractElements(payload));
    const envelope = open5eEnvelopeSchema.safeParse(payload);
    const next = envelope.success ? envelope.data.next : undefined;
    target = next ? await assertPublicHttpsUrl(next) : null;
  }
  return elements;
}
*/
