CREATE TABLE "app"."auto_run" (
	"id" text PRIMARY KEY NOT NULL,
	"auto_topup_id" text NOT NULL,
	"account_id" uuid NOT NULL,
	"slot_at" timestamp with time zone NOT NULL,
	"attempt" integer DEFAULT 1 NOT NULL,
	"trigger" text NOT NULL,
	"state" text DEFAULT 'queued' NOT NULL,
	"condition" text,
	"values" jsonb,
	"quote_id" text,
	"payment_id" text,
	"tx_hash" text,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ended_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "app"."auto_topup" (
	"id" text PRIMARY KEY NOT NULL,
	"account_id" uuid NOT NULL,
	"saved_bill_id" uuid NOT NULL,
	"state" text DEFAULT 'signing' NOT NULL,
	"ask" jsonb NOT NULL,
	"plan_name" text,
	"kobo" bigint NOT NULL,
	"schedule" jsonb NOT NULL,
	"heads_up" boolean DEFAULT true NOT NULL,
	"next_run_at" timestamp with time zone,
	"skipped_run_at" timestamp with time zone,
	"heads_up_for" timestamp with time zone,
	"paused_at" timestamp with time zone,
	"paused_by" text,
	"needs" text,
	"needs_values" jsonb,
	"needs_at" timestamp with time zone,
	"retry_at" timestamp with time zone,
	"retry_slot_at" timestamp with time zone,
	"retries" integer DEFAULT 0 NOT NULL,
	"due_date" text,
	"key_index" integer NOT NULL,
	"keeper" text NOT NULL,
	"allowance_id" text NOT NULL,
	"cap_per_period" bigint NOT NULL,
	"max_per_spend" bigint NOT NULL,
	"lifetime_cap" bigint NOT NULL,
	"period" integer NOT NULL,
	"starts_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone NOT NULL,
	"recipient_hash" text NOT NULL,
	"pending" jsonb,
	"approve_tx" text,
	"revoke_tx" text,
	"stopped_by" text,
	"stopped_at" timestamp with time zone,
	"ended_at" timestamp with time zone,
	"now_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "auto_topup_allowanceId_unique" UNIQUE("allowance_id")
);
--> statement-breakpoint
CREATE TABLE "app"."device_join" (
	"id" text PRIMARY KEY NOT NULL,
	"account_id" uuid NOT NULL,
	"code_hash" text NOT NULL,
	"state" text DEFAULT 'waiting' NOT NULL,
	"credential_id" text,
	"device_name" text,
	"claim_hash" text,
	"user_op_hash" text,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"added_at" timestamp with time zone,
	CONSTRAINT "device_join_codeHash_unique" UNIQUE("code_hash")
);
--> statement-breakpoint
CREATE TABLE "app"."notice" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"account_id" uuid NOT NULL,
	"topic" text NOT NULL,
	"kind" text NOT NULL,
	"values" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"href" text NOT NULL,
	"dedupe" text NOT NULL,
	"read_at" timestamp with time zone,
	"pushed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "notice_dedupe_unique" UNIQUE("dedupe")
);
--> statement-breakpoint
CREATE TABLE "app"."push_subscription" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"account_id" uuid NOT NULL,
	"endpoint" text NOT NULL,
	"p256dh" text NOT NULL,
	"auth" text NOT NULL,
	"user_agent" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_ok_at" timestamp with time zone,
	CONSTRAINT "push_subscription_endpoint_unique" UNIQUE("endpoint")
);
--> statement-breakpoint
ALTER TABLE "app"."account" ADD COLUMN "display_name" text;--> statement-breakpoint
ALTER TABLE "app"."account" ADD COLUMN "notify_prefs" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "app"."account" ADD COLUMN "push_asked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "app"."account" ADD COLUMN "history_from" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "app"."account" ADD COLUMN "deleting_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "app"."passkey" ADD COLUMN "device_name" text;--> statement-breakpoint
ALTER TABLE "app"."passkey" ADD COLUMN "state" text DEFAULT 'active' NOT NULL;--> statement-breakpoint
ALTER TABLE "app"."payment" ADD COLUMN "auto_topup_id" text;--> statement-breakpoint
ALTER TABLE "app"."session" ADD COLUMN "credential_id" text;--> statement-breakpoint
ALTER TABLE "app"."user_op" ADD COLUMN "subject" text;--> statement-breakpoint
ALTER TABLE "app"."auto_run" ADD CONSTRAINT "auto_run_auto_topup_id_auto_topup_id_fk" FOREIGN KEY ("auto_topup_id") REFERENCES "app"."auto_topup"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."auto_run" ADD CONSTRAINT "auto_run_account_id_account_id_fk" FOREIGN KEY ("account_id") REFERENCES "app"."account"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."auto_topup" ADD CONSTRAINT "auto_topup_account_id_account_id_fk" FOREIGN KEY ("account_id") REFERENCES "app"."account"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."auto_topup" ADD CONSTRAINT "auto_topup_saved_bill_id_saved_bill_id_fk" FOREIGN KEY ("saved_bill_id") REFERENCES "app"."saved_bill"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."device_join" ADD CONSTRAINT "device_join_account_id_account_id_fk" FOREIGN KEY ("account_id") REFERENCES "app"."account"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."notice" ADD CONSTRAINT "notice_account_id_account_id_fk" FOREIGN KEY ("account_id") REFERENCES "app"."account"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."push_subscription" ADD CONSTRAINT "push_subscription_account_id_account_id_fk" FOREIGN KEY ("account_id") REFERENCES "app"."account"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "auto_run_slot" ON "app"."auto_run" USING btree ("auto_topup_id","slot_at","attempt");--> statement-breakpoint
CREATE UNIQUE INDEX "auto_run_one_live" ON "app"."auto_run" USING btree ("auto_topup_id") WHERE "app"."auto_run"."state" in ('queued', 'sending');--> statement-breakpoint
CREATE INDEX "auto_run_topup" ON "app"."auto_run" USING btree ("auto_topup_id","created_at");--> statement-breakpoint
CREATE INDEX "auto_topup_account" ON "app"."auto_topup" USING btree ("account_id","created_at");--> statement-breakpoint
CREATE INDEX "auto_topup_bill" ON "app"."auto_topup" USING btree ("saved_bill_id");--> statement-breakpoint
CREATE INDEX "notice_account" ON "app"."notice" USING btree ("account_id","created_at");--> statement-breakpoint
CREATE INDEX "notice_unpushed" ON "app"."notice" USING btree ("created_at") WHERE "app"."notice"."pushed_at" is null;--> statement-breakpoint
CREATE INDEX "push_subscription_account" ON "app"."push_subscription" USING btree ("account_id");