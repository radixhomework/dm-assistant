import { beforeEach, describe, expect, it, vi } from "vitest";
import { BadRequestException } from "@nestjs/common";
import { AuditController } from "./audit.controller.js";
import type { AuditService } from "./audit.service.js";

function makeService(): vi.Mocked<AuditService> {
  return {
    inventory: vi.fn(async () => ({
      records: [
        {
          id: "uuid-1",
          slug: "ecole-de-magie",
          title: "École de magie",
          type: "places",
          markers: [{ fieldKey: "public_description", note: "founding date" }],
        },
      ],
      recordCount: 1,
      markerCount: 1,
    })),
  } as unknown as vi.Mocked<AuditService>;
}

describe("AuditController", () => {
  let service: vi.Mocked<AuditService>;
  let controller: AuditController;

  beforeEach(() => {
    service = makeService();
    controller = new AuditController(service);
  });

  it("passes the type filter to the service", async () => {
    await controller.inventory("places");
    expect(service.inventory).toHaveBeenCalledWith({ type: "places" });
  });

  it("treats a missing filter as unfiltered", async () => {
    await controller.inventory();
    expect(service.inventory).toHaveBeenCalledWith({ type: undefined });
  });

  it("returns the service inventory as-is", async () => {
    const inventory = await controller.inventory();
    expect(inventory.recordCount).toBe(1);
    expect(inventory.markerCount).toBe(1);
    expect(inventory.records[0].markers[0].note).toBe("founding date");
  });

  it("rejects repeated query parameters with a client error", () => {
    // The guard throws synchronously, before any promise exists.
    expect(() =>
      controller.inventory(["places", "works"] as unknown as string),
    ).toThrow(BadRequestException);
    expect(service.inventory).not.toHaveBeenCalled();
  });
});
