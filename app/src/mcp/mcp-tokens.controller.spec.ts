import { BadRequestException, NotFoundException } from "@nestjs/common";
import { MCP_TOKEN_MINT_THROTTLE } from "./mcp-tokens.controller.js";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AuthedRequest } from "../auth/auth.guard.js";
import { McpTokensController } from "./mcp-tokens.controller.js";
import type { McpTokensService } from "./mcp-tokens.service.js";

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

describe("McpTokensController", () => {
  let service: {
    list: ReturnType<typeof vi.fn>;
    create: ReturnType<typeof vi.fn>;
    revoke: ReturnType<typeof vi.fn>;
    rotate: ReturnType<typeof vi.fn>;
    delete: ReturnType<typeof vi.fn>;
  };
  let controller: McpTokensController;

  beforeEach(() => {
    service = {
      list: vi.fn(async () => []),
      create: vi.fn(async () => ({
        id: "t1",
        name: "claude",
        scope: "read",
        createdAt: new Date(),
        revokedAt: null,
        secret: "dmt_secret",
      })),
      revoke: vi.fn(async () => ({})),
      rotate: vi.fn(async () => ({ id: "t1", secret: "dmt_new" })),
      delete: vi.fn(async () => undefined),
    };
    controller = new McpTokensController(service as unknown as McpTokensService);
  });

  it("creates for the session account and returns the secret once", async () => {
    const created = await controller.create(request("alice"), {
      name: "claude",
      scope: "read",
      lifetimeDays: 30,
    });
    expect(service.create).toHaveBeenCalledWith("alice", {
      name: "claude",
      scope: "read",
      lifetimeDays: 30,
    });
    expect(created.secret).toBe("dmt_secret");
  });

  it("answers not found to a malformed id, without asking the service", async () => {
    // A string that is not a UUID would otherwise reach the UUID-column
    // comparison and come back as a database error.
    for (const action of [
      () => controller.revoke(request("alice"), "not-a-uuid"),
      () => controller.rotate(request("alice"), "not-a-uuid"),
      () => controller.delete(request("alice"), "not-a-uuid"),
    ]) {
      let error: unknown;
      try {
        await action();
      } catch (caught) {
        error = caught;
      }
      expect(error).toBeInstanceOf(NotFoundException);
      expect((error as NotFoundException).getResponse()).toMatchObject({
        code: "mcp_token_not_found",
      });
    }
    expect(service.revoke).not.toHaveBeenCalled();
    expect(service.rotate).not.toHaveBeenCalled();
    expect(service.delete).not.toHaveBeenCalled();
  });

  it("lists without any secret", async () => {
    service.list.mockResolvedValue([
      { id: "t1", name: "claude", scope: "read", createdAt: new Date(), revokedAt: null },
    ]);
    const listed = await controller.list(request("alice"));
    expect(service.list).toHaveBeenCalledWith("alice");
    expect(JSON.stringify(listed)).not.toContain("secret");
  });

  it("revokes only through the service, with the session account", async () => {
    await controller.revoke(request("alice"), "6f1c0d1e-0000-4000-8000-000000000001");
    expect(service.revoke).toHaveBeenCalledWith("alice", "6f1c0d1e-0000-4000-8000-000000000001");
  });

  it("rotates through the service, with the session account, and returns the new secret", async () => {
    const rotated = await controller.rotate(request("alice"), "6f1c0d1e-0000-4000-8000-000000000001");
    expect(service.rotate).toHaveBeenCalledWith("alice", "6f1c0d1e-0000-4000-8000-000000000001");
    expect(rotated.secret).toBe("dmt_new");
  });

  it("deletes only through the service, with the session account", async () => {
    await controller.delete(request("alice"), "6f1c0d1e-0000-4000-8000-000000000001");
    expect(service.delete).toHaveBeenCalledWith("alice", "6f1c0d1e-0000-4000-8000-000000000001");
  });

  it("rate-limits the two requests that mint a secret", () => {
    for (const method of [controller.create, controller.rotate]) {
      const limit = Reflect.getMetadata("THROTTLER:LIMITdefault", method);
      expect(limit).toBe(MCP_TOKEN_MINT_THROTTLE.default.limit);
    }
    // Deleting and revoking mint nothing.
    expect(Reflect.getMetadata("THROTTLER:LIMITdefault", controller.delete)).toBeUndefined();
    expect(Reflect.getMetadata("THROTTLER:LIMITdefault", controller.revoke)).toBeUndefined();
  });

  it("refuses an invalid creation payload without calling the service", async () => {
    await expect(
      // The method is not async: it throws synchronously, as Nest
      // handles a refusal thrown from a handler.
      Promise.resolve().then(() =>
        controller.create(request("alice"), { name: "  ", scope: "admin" }),
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(service.create).not.toHaveBeenCalled();
  });
});
