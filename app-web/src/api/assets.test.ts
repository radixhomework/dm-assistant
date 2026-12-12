import { afterEach, describe, expect, it, vi } from "vitest";
import {
  assetThumbnailUrl,
  assetUrl,
  deleteAsset,
  listAssets,
  uploadAsset,
} from "./assets.js";
import { ApiError, UnauthorizedError } from "./client.js";

describe("asset URL helpers", () => {
  it("builds the gateway paths", () => {
    const id = "9a4f0c1e-2b3d-4e5f-8a6b-7c8d9e0f1a2b";
    expect(assetUrl(id)).toBe(`/api/assets/${id}`);
    expect(assetThumbnailUrl(id)).toBe(`/api/assets/${id}/thumbnail`);
  });
});

describe("listAssets", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("requests the page and returns the payload", async () => {
    const payload = {
      items: [
        {
          id: "a",
          fileName: "map.png",
          contentType: "image/png",
          size: 1,
          width: 10,
          height: 10,
          uploadedAt: "2026-01-01T00:00:00Z",
          path: "/api/assets/a",
          thumbnailPath: "/api/assets/a/thumbnail",
          referenceCount: 0,
        },
      ],
      page: 2,
      pageSize: 60,
      total: 1,
    };
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({ ok: true, status: 200, json: async () => payload })),
    );
    const page = await listAssets(2);
    expect(page.total).toBe(1);
    const [path] = (fetch as ReturnType<typeof vi.fn>).mock.calls[0] as [string];
    expect(path).toBe("/api/assets?page=2&pageSize=60");
  });

  it("throws UnauthorizedError on a 401", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false, status: 401 })));
    await expect(listAssets()).rejects.toBeInstanceOf(UnauthorizedError);
  });
});

describe("deleteAsset", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("sends DELETE to the asset route", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({ ok: true, status: 204 })),
    );
    await deleteAsset("a");
    const [path, init] = (fetch as ReturnType<typeof vi.fn>).mock.calls[0] as [
      string,
      RequestInit,
    ];
    expect(path).toBe("/api/assets/a");
    expect(init.method).toBe("DELETE");
  });

  it("maps the in-use refusal to an ApiError with the stable code", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: false,
        status: 409,
        json: async () => ({
          message: "asset_in_use",
          code: "asset_in_use",
          records: [{ slug: "x", title: "X" }],
        }),
      })),
    );
    const error = await deleteAsset("a").catch((e: Error) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).code).toBe("asset_in_use");
  });

  it("throws UnauthorizedError on a 401", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false, status: 401 })));
    await expect(deleteAsset("a")).rejects.toBeInstanceOf(UnauthorizedError);
  });
});

describe("uploadAsset", () => {
  const file = new File(["bytes"], "map.png", { type: "image/png" });

  type FakeXhr = {
    upload: {
      onprogress:
        | ((e: { lengthComputable: boolean; loaded: number; total: number }) => void)
        | null;
    };
    onload: (() => void) | null;
    onerror: (() => void) | null;
    onabort: (() => void) | null;
    status: number;
    response: unknown;
    method?: string;
    url?: string;
    contentType?: string;
    body?: unknown;
    withCredentials?: boolean;
  };

  /** A minimal XHR double; `live` captures the instance in flight. */
  function stubXhr(): { live: FakeXhr | null } {
    const state: { live: FakeXhr | null } = { live: null };
    class FakeXhrImpl implements FakeXhr {
      upload = { onprogress: null };
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      onabort: (() => void) | null = null;
      status = 0;
      response: unknown = null;
      method: string | undefined;
      url: string | undefined;
      contentType: string | undefined;
      body: unknown;
      withCredentials: boolean | undefined;
      open(method: string, url: string) {
        this.method = method;
        this.url = url;
      }
      setRequestHeader(name: string, value: string) {
        if (name === "Content-Type") this.contentType = value;
      }
      send(body: unknown) {
        this.body = body;
        this.withCredentials = true;
        state.live = this;
      }
    }
    vi.stubGlobal("XMLHttpRequest", FakeXhrImpl);
    return state;
  }

  /** Lets the promise constructor run, then hands over the live XHR. */
  async function inFlight(state: { live: FakeXhr | null }): Promise<FakeXhr> {
    await new Promise((resolve) => setTimeout(resolve, 0));
    if (!state.live) throw new Error("no upload started");
    return state.live;
  }

  afterEach(() => vi.unstubAllGlobals());

  it("PUTs the file to the gateway path with credentials and content type", async () => {
    const state = stubXhr();
    void uploadAsset({
      id: "9a4f0c1e-2b3d-4e5f-8a6b-7c8d9e0f1a2b",
      fileName: "the map.png",
      file,
    });
    const xhr = await inFlight(state);
    expect(xhr.method).toBe("PUT");
    expect(xhr.url).toBe(
      "/api/assets/9a4f0c1e-2b3d-4e5f-8a6b-7c8d9e0f1a2b/the%20map.png",
    );
    expect(xhr.contentType).toBe("image/png");
    expect(xhr.withCredentials).toBe(true);
    expect(xhr.body).toBe(file);
  });

  it("reports progress percentages, then resolves with the unwrapped asset", async () => {
    const state = stubXhr();
    const percents: number[] = [];
    const promise = uploadAsset({
      id: "a1",
      fileName: "map.png",
      file,
      onProgress: (p) => percents.push(p),
    });
    const xhr = await inFlight(state);
    xhr.upload.onprogress?.({ lengthComputable: true, loaded: 50, total: 100 });
    xhr.upload.onprogress?.({ lengthComputable: true, loaded: 100, total: 100 });
    xhr.status = 201;
    // The server envelope: { asset: AssetView }.
    xhr.response = {
      asset: {
        id: "a1",
        fileName: "map.png",
        path: "/api/assets/a1",
        thumbnailPath: "/api/assets/a1/thumbnail",
      },
    };
    xhr.onload?.();
    const created = await promise;
    expect(created.path).toBe("/api/assets/a1");
    expect(created.fileName).toBe("map.png");
    expect(percents).toEqual([50, 100]);
  });

  it("rejects with an ApiError carrying the stable code on refusal", async () => {
    const state = stubXhr();
    const promise = uploadAsset({ id: "a1", fileName: "map.png", file });
    const xhr = await inFlight(state);
    xhr.status = 413;
    xhr.response = { message: "asset_too_large", code: "asset_too_large" };
    xhr.onload?.();
    const error = await promise.catch((e: Error) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).code).toBe("asset_too_large");
  });

  it("rejects with UnauthorizedError on a 401", async () => {
    const state = stubXhr();
    const promise = uploadAsset({ id: "a1", fileName: "map.png", file });
    const xhr = await inFlight(state);
    xhr.status = 401;
    xhr.response = { message: "unauthenticated" };
    xhr.onload?.();
    await expect(promise).rejects.toBeInstanceOf(UnauthorizedError);
  });

  it("rejects on a network failure", async () => {
    const state = stubXhr();
    const promise = uploadAsset({ id: "a1", fileName: "map.png", file });
    const xhr = await inFlight(state);
    xhr.onerror?.();
    await expect(promise).rejects.toThrow("network error");
  });

  it("rejects when the transfer is aborted", async () => {
    const state = stubXhr();
    const promise = uploadAsset({ id: "a1", fileName: "map.png", file });
    const xhr = await inFlight(state);
    xhr.onabort?.();
    await expect(promise).rejects.toThrow("cancelled");
  });
});
