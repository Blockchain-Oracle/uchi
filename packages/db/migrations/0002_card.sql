CREATE TYPE "app"."card_state" AS ENUM('signing', 'making', 'ready', 'frozen', 'stopping', 'stopped', 'ended', 'failed');--> statement-breakpoint
CREATE TYPE "app"."purchase_status" AS ENUM('deciding', 'held', 'paid', 'paid_some_held', 'refunded', 'reclaimed', 'owed', 'declined', 'late_back');--> statement-breakpoint
CREATE TABLE "app"."card" (
	"id" text PRIMARY KEY NOT NULL,
	"account_id" uuid NOT NULL,
	"state" "app"."card_state" DEFAULT 'signing' NOT NULL,
	"name" text NOT NULL,
	"allowance_id" text,
	"key_index" serial NOT NULL,
	"card_key" text NOT NULL,
	"cap_per_period" bigint NOT NULL,
	"max_per_spend" bigint NOT NULL,
	"period" integer NOT NULL,
	"starts_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone NOT NULL,
	"shop_kinds" integer NOT NULL,
	"one_purchase" boolean DEFAULT false NOT NULL,
	"issuer" text DEFAULT 'lithic' NOT NULL,
	"issuer_token" text,
	"last4" text,
	"exp_month" text,
	"exp_year" text,
	"refusals_today" integer DEFAULT 0 NOT NULL,
	"refusals_day" text,
	"approve_tx" text,
	"revoke_tx" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"stopped_at" timestamp with time zone,
	CONSTRAINT "card_allowanceId_unique" UNIQUE("allowance_id"),
	CONSTRAINT "card_keyIndex_unique" UNIQUE("key_index"),
	CONSTRAINT "card_issuerToken_unique" UNIQUE("issuer_token")
);
--> statement-breakpoint
CREATE TABLE "app"."card_notice" (
	"id" text PRIMARY KEY NOT NULL,
	"type" text NOT NULL,
	"issuer_token" text,
	"body" jsonb NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	"claimed_at" timestamp with time zone,
	"done_at" timestamp with time zone,
	"error" text
);
--> statement-breakpoint
CREATE TABLE "app"."purchase" (
	"id" text PRIMARY KEY NOT NULL,
	"card_id" text NOT NULL,
	"account_id" uuid NOT NULL,
	"issuer_token" text NOT NULL,
	"hold_id" text NOT NULL,
	"status" "app"."purchase_status" DEFAULT 'deciding' NOT NULL,
	"shop" text NOT NULL,
	"mcc" text,
	"shop_kind" integer NOT NULL,
	"asked" bigint NOT NULL,
	"held" bigint NOT NULL,
	"captured" bigint DEFAULT 0 NOT NULL,
	"returned" bigint DEFAULT 0 NOT NULL,
	"refunded" bigint DEFAULT 0 NOT NULL,
	"owed" bigint DEFAULT 0 NOT NULL,
	"decline_reason" text,
	"decline_values" jsonb,
	"answer" text,
	"decided_ms" integer,
	"relayer" text,
	"hold_tx" text,
	"hold_block" bigint,
	"refusal_tx" text,
	"expires_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ended_at" timestamp with time zone,
	CONSTRAINT "purchase_issuerToken_unique" UNIQUE("issuer_token"),
	CONSTRAINT "purchase_holdId_unique" UNIQUE("hold_id")
);
--> statement-breakpoint
CREATE TABLE "app"."purchase_step" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"purchase_id" text NOT NULL,
	"kind" text NOT NULL,
	"amount" bigint NOT NULL,
	"ref" text NOT NULL,
	"tx" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"done_at" timestamp with time zone,
	CONSTRAINT "purchase_step_ref_unique" UNIQUE("ref")
);
--> statement-breakpoint
ALTER TABLE "app"."user_op" ALTER COLUMN "payment_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "app"."user_op" ADD COLUMN "card_id" text;--> statement-breakpoint
ALTER TABLE "app"."card" ADD CONSTRAINT "card_account_id_account_id_fk" FOREIGN KEY ("account_id") REFERENCES "app"."account"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."purchase" ADD CONSTRAINT "purchase_card_id_card_id_fk" FOREIGN KEY ("card_id") REFERENCES "app"."card"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."purchase" ADD CONSTRAINT "purchase_account_id_account_id_fk" FOREIGN KEY ("account_id") REFERENCES "app"."account"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."purchase_step" ADD CONSTRAINT "purchase_step_purchase_id_purchase_id_fk" FOREIGN KEY ("purchase_id") REFERENCES "app"."purchase"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "card_account" ON "app"."card" USING btree ("account_id","created_at");--> statement-breakpoint
CREATE INDEX "card_notice_open" ON "app"."card_notice" USING btree ("received_at") WHERE "app"."card_notice"."done_at" is null;--> statement-breakpoint
CREATE INDEX "purchase_card" ON "app"."purchase" USING btree ("card_id","created_at");--> statement-breakpoint
CREATE INDEX "purchase_account" ON "app"."purchase" USING btree ("account_id","created_at");--> statement-breakpoint
CREATE INDEX "purchase_step_purchase" ON "app"."purchase_step" USING btree ("purchase_id");--> statement-breakpoint
ALTER TABLE "app"."user_op" ADD CONSTRAINT "user_op_card_id_card_id_fk" FOREIGN KEY ("card_id") REFERENCES "app"."card"("id") ON DELETE no action ON UPDATE no action;