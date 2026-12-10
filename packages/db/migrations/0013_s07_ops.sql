CREATE TABLE "app"."ops_action" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"operator_id" uuid NOT NULL,
	"action" text NOT NULL,
	"params" jsonb NOT NULL,
	"reason" text NOT NULL,
	"challenge_id" uuid NOT NULL,
	"state" text DEFAULT 'prepared' NOT NULL,
	"result" jsonb,
	"tx" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"done_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "app"."ops_switch" (
	"key" text PRIMARY KEY NOT NULL,
	"on" boolean DEFAULT true NOT NULL,
	"reason" text,
	"by_account_id" uuid,
	"at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "app"."attempt" ADD COLUMN "pay_answer_ms" integer;--> statement-breakpoint
ALTER TABLE "app"."card" ADD COLUMN "ops_frozen_reason" text;--> statement-breakpoint
ALTER TABLE "app"."catalogue_service" ADD COLUMN "off_reason" text;--> statement-breakpoint
ALTER TABLE "app"."name_check" ADD COLUMN "ms" integer;--> statement-breakpoint
ALTER TABLE "app"."ops_action" ADD CONSTRAINT "ops_action_operator_id_account_id_fk" FOREIGN KEY ("operator_id") REFERENCES "app"."account"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."ops_switch" ADD CONSTRAINT "ops_switch_by_account_id_account_id_fk" FOREIGN KEY ("by_account_id") REFERENCES "app"."account"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ops_action_recent" ON "app"."ops_action" USING btree ("created_at");