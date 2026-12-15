import { BadRequestException, Controller, Get, Query } from "@nestjs/common";
import { AuditService } from "./audit.service.js";

/**
 * Express parses repeated query keys (`?type=a&type=b`) as arrays:
 * forwarding one to the service would scan nothing sensible — reject
 * with a stable client error instead (same guard as the search
 * endpoint).
 */
function textParam(value: string | string[] | undefined): string | undefined {
  if (value === undefined || typeof value === "string") return value;
  throw new BadRequestException({ code: "invalid_query", message: "invalid_query" });
}

@Controller("api")
export class AuditController {
  constructor(private readonly auditService: AuditService) {}

  /** Auth comes from the global session guard — no public route here. */
  @Get("gaps")
  inventory(@Query("type") type?: string | string[]) {
    return this.auditService.inventory({ type: textParam(type) });
  }

  /**
   * The full coherence report (coherence-audit): the four checks plus
   * the gap count, each in its own slot — an errored check comes back
   * as a `{ ok: false }` slot in a 200, never a failed request.
   */
  @Get("audit")
  audit() {
    return this.auditService.runAudit();
  }
}
