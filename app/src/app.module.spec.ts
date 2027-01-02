import { describe, expect, it } from "vitest";
import { Test } from "@nestjs/testing";
import { envSchema, type Env } from "@dm/schemas";
import { AppModule } from "./app.module.js";
import { HealthController } from "./api/health.controller.js";
import { ENV } from "./config/env.js";
import { RecordReviewController, ReviewController } from "./review/review.controller.js";
import { ReviewService } from "./review/review.service.js";
import { BackupsService } from "./backups/backups.service.js";

const env: Env = envSchema.parse({});

describe("AppModule", () => {
  it("wires the modulith graph and exposes the validated env", async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule.register(env)],
    }).compile();

    expect(moduleRef.get(HealthController, { strict: false })).toBeInstanceOf(
      HealthController,
    );
    expect(moduleRef.get(ENV, { strict: false })).toEqual(env);
  });

  it("resolves the backups from the root graph", async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule.register(env)],
    }).compile();

    expect(moduleRef.get(BackupsService, { strict: false })).toBeInstanceOf(BackupsService);
  });

  it("resolves the review — its service and its two controllers — from the root graph", async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule.register(env)],
    }).compile();

    expect(moduleRef.get(ReviewService, { strict: false })).toBeInstanceOf(ReviewService);
    expect(moduleRef.get(ReviewController, { strict: false })).toBeInstanceOf(ReviewController);
    expect(moduleRef.get(RecordReviewController, { strict: false })).toBeInstanceOf(
      RecordReviewController,
    );
  });
});
