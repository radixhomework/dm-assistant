import {
  BadRequestException,
  Controller,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  Post,
  Query,
  Req,
} from "@nestjs/common";
import { reviewStates, type ReviewState } from "@dm/schemas";
import type { AuthedRequest } from "../auth/auth.guard.js";
import { ReviewService } from "./review.service.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The `:id` of a decision route, or the not-found answer. A malformed
 * id is no item of the review: refused here, before the database is
 * asked to compare a UUID column with a string that is not one. */
function idOf(id: string, code: "proposal_not_found" | "annotation_not_found"): string {
  if (!UUID.test(id)) {
    throw new NotFoundException({ code, message: code });
  }
  return id;
}

/** The `state` of the review list: what awaits, unless the history is asked. */
function stateOf(value: string | string[] | undefined): ReviewState {
  if (value === undefined) return "pending";
  if (typeof value === "string" && (reviewStates as readonly string[]).includes(value)) {
    return value as ReviewState;
  }
  throw new BadRequestException({ code: "invalid_query", message: "invalid_query" });
}

/**
 * The review (proposals-and-annotations capability): the DM's side of
 * the double lock. Every route here sits behind the global session
 * guard — none is `@Public()` — and reads the account from the session:
 * a token never reaches a decision.
 */
@Controller("api/review")
export class ReviewController {
  constructor(private readonly review: ReviewService) {}

  /** What awaits review; `?state=decided` answers the history instead. */
  @Get()
  list(@Query("state") state?: string | string[]) {
    return this.review.list(stateOf(state));
  }

  /** The header entry's payload: how many items await, per kind. */
  @Get("counts")
  counts() {
    return this.review.counts();
  }

  @HttpCode(204)
  @Post("proposals/:id/accept")
  async accept(@Req() req: AuthedRequest, @Param("id") id: string) {
    await this.review.accept(idOf(id, "proposal_not_found"), req.user!.id);
  }

  @HttpCode(204)
  @Post("proposals/:id/reject")
  async reject(@Req() req: AuthedRequest, @Param("id") id: string) {
    await this.review.reject(idOf(id, "proposal_not_found"), req.user!.id);
  }

  @HttpCode(204)
  @Post("annotations/:id/resolve")
  async resolve(@Req() req: AuthedRequest, @Param("id") id: string) {
    await this.review.resolve(idOf(id, "annotation_not_found"), req.user!.id);
  }
}

/**
 * One record's proposals and annotations: on the records path for the
 * sheet's natural fetch, served by the review module (as the record's
 * external references are by theirs).
 */
@Controller("api/records")
export class RecordReviewController {
  constructor(private readonly review: ReviewService) {}

  @Get(":slug/review")
  list(@Param("slug") slug: string) {
    return this.review.listForRecord(slug);
  }
}
