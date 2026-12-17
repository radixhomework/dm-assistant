import { BadRequestException } from "@nestjs/common";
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
    };
    controller = new McpTokensController(service as unknown as McpTokensService);
  });

  it("creates for the session account and returns the secret once", async () => {
    const created = await controller.create(request("alice"), {
      name: "claude",
      scope: "read",
    });
    expect(service.create).toHaveBeenCalledWith("alice", { name: "claude", scope: "read" });
    expect(created.secret).toBe("dmt_secret");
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
    await controller.revoke(request("alice"), "t1");
    expect(service.revoke).toHaveBeenCalledWith("alice", "t1");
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
