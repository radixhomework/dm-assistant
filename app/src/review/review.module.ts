import { Module } from "@nestjs/common";
import { EntitiesModule } from "../entities/entities.module.js";
import { RecordReviewController, ReviewController } from "./review.controller.js";
import { ReviewService } from "./review.service.js";

/**
 * The review (proposals-and-annotations capability): the DM decides what
 * a harness proposed. It imports EntitiesModule for the record's save
 * path — an acceptance IS a save — and reads the proposals and
 * annotations tables itself: it needs neither creation service.
 *
 * McpModule never imports this module, so no token reaches a decision
 * through the module graph (review.module.spec.ts pins it), and the
 * creation services stay what the MCP adapter calls: creation only.
 */
@Module({
  imports: [EntitiesModule],
  controllers: [ReviewController, RecordReviewController],
  providers: [ReviewService],
})
export class ReviewModule {}
