import { BadRequestException, NotFoundException } from "@nestjs/common";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AuthedRequest } from "../auth/auth.guard.js";
import { IS_PUBLIC_KEY } from "../auth/public.decorator.js";
import { RecordReviewController, ReviewController } from "./review.controller.js";
import type { ReviewService } from "./review.service.js";

const PROPOSAL = "6f1c0d1e-0000-4000-8000-000000000001";
const ANNOTATION = "6f1c0d1e-0000-4000-8000-000000000002";

/** The key Nest stores `@HttpCode` under. */
const HTTP_CODE_METADATA = "__httpCode__";

function request(userId: string): AuthedRequest {
  return {
    user: {
      id: userId,
      username: userId,
      email: `${userId}@instance.local`,
      displayName: userId,
      role: "dm",
      status: "active",
      uiLocale: null,
    },
  } as AuthedRequest;
}

describe("ReviewController", () => {
  let service: {
    list: ReturnType<typeof vi.fn>;
    counts: ReturnType<typeof vi.fn>;
    accept: ReturnType<typeof vi.fn>;
    reject: ReturnType<typeof vi.fn>;
    resolve: ReturnType<typeof vi.fn>;
    listForRecord: ReturnType<typeof vi.fn>;
  };
  let controller: ReviewController;

  beforeEach(() => {
    service = {
      list: vi.fn(async () => ({ proposals: [], annotations: [] })),
      counts: vi.fn(async () => ({ proposals: 0, annotations: 0 })),
      accept: vi.fn(async () => undefined),
      reject: vi.fn(async () => undefined),
      resolve: vi.fn(async () => undefined),
      listForRecord: vi.fn(async () => ({ proposals: [], annotations: [] })),
    };
    controller = new ReviewController(service as unknown as ReviewService);
  });

  it("lists what awaits by default, and the history on request", async () => {
    await controller.list(undefined);
    expect(service.list).toHaveBeenLastCalledWith("pending");
    await controller.list("decided");
    expect(service.list).toHaveBeenLastCalledWith("decided");
  });

  it("refuses an unknown or repeated state without asking the service", async () => {
    for (const state of ["all", "", ["pending", "decided"]]) {
      await expect(
        // The method is not async: it throws synchronously, as Nest
        // handles a refusal thrown from a handler.
        Promise.resolve().then(() => controller.list(state)),
      ).rejects.toBeInstanceOf(BadRequestException);
    }
    expect(service.list).not.toHaveBeenCalled();
  });

  it("counts what awaits", async () => {
    await controller.counts();
    expect(service.counts).toHaveBeenCalledWith();
  });

  it("decides with the session account, never with a caller-supplied one", async () => {
    await controller.accept(request("alice"), PROPOSAL);
    await controller.reject(request("alice"), PROPOSAL);
    await controller.resolve(request("alice"), ANNOTATION);
    expect(service.accept).toHaveBeenCalledWith(PROPOSAL, "alice");
    expect(service.reject).toHaveBeenCalledWith(PROPOSAL, "alice");
    expect(service.resolve).toHaveBeenCalledWith(ANNOTATION, "alice");
  });

  it("answers not found to a malformed id, without asking the service", async () => {
    const actions: Array<[() => Promise<void>, "proposal_not_found" | "annotation_not_found"]> = [
      [() => controller.accept(request("alice"), "not-a-uuid"), "proposal_not_found"],
      [() => controller.reject(request("alice"), "not-a-uuid"), "proposal_not_found"],
      [() => controller.resolve(request("alice"), "not-a-uuid"), "annotation_not_found"],
    ];
    for (const [action, code] of actions) {
      let error: unknown;
      try {
        await action();
      } catch (caught) {
        error = caught;
      }
      expect(error).toBeInstanceOf(NotFoundException);
      expect((error as NotFoundException).getResponse()).toMatchObject({ code });
    }
    expect(service.accept).not.toHaveBeenCalled();
    expect(service.reject).not.toHaveBeenCalled();
    expect(service.resolve).not.toHaveBeenCalled();
  });

  it("answers 204 to the three decisions", () => {
    for (const method of [controller.accept, controller.reject, controller.resolve]) {
      expect(Reflect.getMetadata(HTTP_CODE_METADATA, method)).toBe(204);
    }
  });

  it("keeps every review route behind the session guard", () => {
    const records = new RecordReviewController(service as unknown as ReviewService);
    for (const [instance, handlers] of [
      [controller, [controller.list, controller.counts, controller.accept, controller.reject, controller.resolve]],
      [records, [records.list]],
    ] as const) {
      // No `@Public()` anywhere: the global AuthGuard protects the routes.
      expect(Reflect.getMetadata(IS_PUBLIC_KEY, instance.constructor)).toBeUndefined();
      for (const handler of handlers) {
        expect(Reflect.getMetadata(IS_PUBLIC_KEY, handler)).toBeUndefined();
      }
    }
  });
});

describe("RecordReviewController", () => {
  it("answers one record's review, by slug or by uuid, through the service", async () => {
    const listForRecord = vi.fn(async () => ({ proposals: [], annotations: [] }));
    const records = new RecordReviewController({ listForRecord } as unknown as ReviewService);
    const uuid = "9a4f0c1e-2b3d-4e5f-8a6b-7c8d9e0f1a2b";

    await records.list("waterdeep");
    await records.list(uuid);

    expect(listForRecord).toHaveBeenNthCalledWith(1, "waterdeep");
    expect(listForRecord).toHaveBeenNthCalledWith(2, uuid);
  });
});
