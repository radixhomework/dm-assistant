import { Controller, Get } from "@nestjs/common";
import { TagsService } from "./tags.service.js";

/**
 * Tags inventory (record-tags capability): the tag filters, the
 * completions, the admin Tags tab and the MCP `list_tags()` tool all
 * read it. The query lives in the service — the two input adapters
 * (REST, MCP) share it. Auth comes from the global session guard:
 * every authenticated DM account may read the inventory.
 */
@Controller("api/tags")
export class TagsController {
  constructor(private readonly tagsService: TagsService) {}

  @Get()
  inventory() {
    return this.tagsService.inventory();
  }
}
