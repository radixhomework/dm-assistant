import { Module } from "@nestjs/common";
import { EntitiesModule } from "../entities/entities.module.js";
import { AnnotationsService } from "./annotations.service.js";

/**
 * Coherence annotations (proposals-and-annotations capability): the
 * application service every adapter goes through to create one.
 * EntitiesModule is imported for the record READ only.
 */
@Module({
  imports: [EntitiesModule],
  providers: [AnnotationsService],
  exports: [AnnotationsService],
})
export class AnnotationsModule {}
