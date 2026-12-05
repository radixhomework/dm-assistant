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

@Controller("api/gaps")
export class AuditController {
  constructor(private readonly auditService: AuditService) {}

  /** Auth comes from the global session guard — no public route here. */
  @Get()
  inventory(@Query("type") type?: string | string[]) {
    return this.auditService.inventory({ type: textParam(type) });
  }
}
