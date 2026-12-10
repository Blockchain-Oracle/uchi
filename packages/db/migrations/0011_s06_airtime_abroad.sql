ALTER TABLE "app"."attempt" ADD COLUMN "provider_ref" text;--> statement-breakpoint
ALTER TABLE "app"."attempt" ADD COLUMN "callback" jsonb;--> statement-breakpoint
CREATE INDEX "attempt_provider_ref" ON "app"."attempt" USING btree ("provider_ref");