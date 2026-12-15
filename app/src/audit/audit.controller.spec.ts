import { beforeEach, describe, expect, it, vi } from "vitest";
import { BadRequestException } from "@nestjs/common";
import { METHOD_METADATA, PATH_METADATA } from "@nestjs/common/constants";
import { AuditController } from "./audit.controller.js";
import type { AuditReport, AuditService } from "./audit.service.js";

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
    runAudit: vi.fn(async () =>
      ({
        gaps: { ok: true, pendingCount: 1 },
        deadLinks: { ok: true, links: [], count: 0 },
        orphans: { ok: true, records: [], count: 0 },
        templateViolations: { ok: true, violations: [], count: 0 },
        assetAnomalies: {
          ok: false,
          error: "asset_anomalies",
        },
      }) satisfies AuditReport,
    ),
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

  it("serves the gaps inventory under /api/gaps and the audit under /api/audit", () => {
    // Same controller, two mounted GETs — the gaps URL is unchanged by
    // the audit change (the gap page and the shell cache it).
    expect(Reflect.getMetadata(PATH_METADATA, AuditController)).toBe("api");
    const handlers = Object.getOwnPropertyNames(Object.getPrototypeOf(controller))
      .filter((name) => name !== "constructor")
      .map((name) => ({
        name,
        method: Reflect.getMetadata(METHOD_METADATA, controller[name]),
        path: Reflect.getMetadata(PATH_METADATA, controller[name]),
      }));
    expect(handlers).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: "inventory", method: 0 /* GET */, path: "gaps" }),
        expect.objectContaining({ name: "audit", method: 0 /* GET */, path: "audit" }),
      ]),
    );
  });

  it("exposes only GET routes — the audit surface has no write path", () => {
    // Nest 12 RequestMethod: GET=0, POST=1, PUT=2, DELETE=3, PATCH=4.
    const REQUEST_METHOD = { 0: "GET", 1: "POST", 2: "PUT", 3: "DELETE", 4: "PATCH" } as const;
    const handlers = Object.getOwnPropertyNames(Object.getPrototypeOf(controller)).filter(
      (name) => name !== "constructor",
    );
    for (const name of handlers) {
      const verb = Reflect.getMetadata(METHOD_METADATA, controller[name]) as number;
      expect(REQUEST_METHOD[verb as keyof typeof REQUEST_METHOD]).toBe("GET");
    }
    expect(handlers.sort()).toEqual(["audit", "inventory"]);
  });

  it("returns the audit report as-is, including an errored slot", async () => {
    const report = await controller.audit();
    expect(service.runAudit).toHaveBeenCalledOnce();
    expect(report.deadLinks).toEqual({ ok: true, links: [], count: 0 });
    expect(report.gaps).toEqual({ ok: true, pendingCount: 1 });
    // The errored check is data, not a failed request: the slot is
    // returned untouched for the page to label.
    expect(report.assetAnomalies).toEqual({ ok: false, error: "asset_anomalies" });
  });
});
