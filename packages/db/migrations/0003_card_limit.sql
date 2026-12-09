CREATE TABLE "app"."card_limit" (
	"allowance_id" text PRIMARY KEY NOT NULL,
	"card_id" text NOT NULL,
	"state" text DEFAULT 'pending' NOT NULL,
	"cap_per_period" bigint NOT NULL,
	"max_per_spend" bigint NOT NULL,
	"period" integer NOT NULL,
	"shop_kinds" integer NOT NULL,
	"starts_at" timestamp with time zone NOT NULL,
	"op_hash" text,
	"approve_tx" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ended_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "app"."card_limit" ADD CONSTRAINT "card_limit_card_id_card_id_fk" FOREIGN KEY ("card_id") REFERENCES "app"."card"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "card_limit_card" ON "app"."card_limit" USING btree ("card_id","created_at");