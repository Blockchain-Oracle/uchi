CREATE TABLE "app"."agent_allowance" (
	"id" text PRIMARY KEY NOT NULL,
	"grant_id" uuid NOT NULL,
	"account_id" uuid NOT NULL,
	"state" text DEFAULT 'signing' NOT NULL,
	"allowance_id" text NOT NULL,
	"cap_per_period" bigint NOT NULL,
	"max_per_spend" bigint NOT NULL,
	"lifetime_cap" bigint NOT NULL,
	"period" integer NOT NULL,
	"starts_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone NOT NULL,
	"bills" jsonb NOT NULL,
	"bills_root" text NOT NULL,
	"shop_kinds" integer NOT NULL,
	"card_id" text,
	"previous_id" text,
	"approve_tx" text,
	"revoke_tx" text,
	"stopped_by" text,
	"refusals_today" integer DEFAULT 0 NOT NULL,
	"refusals_day" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"stopped_at" timestamp with time zone,
	CONSTRAINT "agent_allowance_allowanceId_unique" UNIQUE("allowance_id")
);
--> statement-breakpoint
CREATE TABLE "app"."agent_pay" (
	"quote_id" text PRIMARY KEY NOT NULL,
	"agent_allowance_id" text NOT NULL,
	"payment_id" text,
	"state" text DEFAULT 'queued' NOT NULL,
	"refusal_id" uuid,
	"tx_hash" text,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ended_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "app"."agent_refusal" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"agent_allowance_id" text NOT NULL,
	"account_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"asked" jsonb NOT NULL,
	"error_name" text NOT NULL,
	"args" jsonb NOT NULL,
	"tx_hash" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "app"."oauth_client" (
	"client_id" text PRIMARY KEY NOT NULL,
	"kind" text NOT NULL,
	"name" text,
	"redirect_uris" jsonb NOT NULL,
	"fetched_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "app"."oauth_grant" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"account_id" uuid NOT NULL,
	"client_id" text NOT NULL,
	"client_label" text NOT NULL,
	"app_name" text NOT NULL,
	"verified" boolean NOT NULL,
	"scopes" jsonb NOT NULL,
	"resource" text NOT NULL,
	"key_index" serial NOT NULL,
	"agent_key" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_used_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	CONSTRAINT "oauth_grant_keyIndex_unique" UNIQUE("key_index")
);
--> statement-breakpoint
CREATE TABLE "app"."oauth_request" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"client_id" text NOT NULL,
	"client_label" text NOT NULL,
	"verified" boolean NOT NULL,
	"redirect_uri" text NOT NULL,
	"state" text,
	"code_challenge" text NOT NULL,
	"resource" text NOT NULL,
	"account_id" uuid,
	"scopes" jsonb,
	"grant_id" uuid,
	"code_hash" text,
	"approved_at" timestamp with time zone,
	"used_at" timestamp with time zone,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "oauth_request_codeHash_unique" UNIQUE("code_hash")
);
--> statement-breakpoint
CREATE TABLE "app"."oauth_token" (
	"token_hash" text PRIMARY KEY NOT NULL,
	"grant_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"revoked_at" timestamp with time zone,
	"rotated_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "app"."card" ADD COLUMN "agent_grant_id" uuid;--> statement-breakpoint
ALTER TABLE "app"."payment" ADD COLUMN "agent_allowance_id" text;--> statement-breakpoint
ALTER TABLE "app"."payment" ADD COLUMN "reason" text;--> statement-breakpoint
ALTER TABLE "app"."quote" ADD COLUMN "grant_id" uuid;--> statement-breakpoint
ALTER TABLE "app"."quote" ADD COLUMN "used_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "app"."user_op" ADD COLUMN "agent_allowance_id" text;--> statement-breakpoint
ALTER TABLE "app"."agent_allowance" ADD CONSTRAINT "agent_allowance_grant_id_oauth_grant_id_fk" FOREIGN KEY ("grant_id") REFERENCES "app"."oauth_grant"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."agent_allowance" ADD CONSTRAINT "agent_allowance_account_id_account_id_fk" FOREIGN KEY ("account_id") REFERENCES "app"."account"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."agent_allowance" ADD CONSTRAINT "agent_allowance_card_id_card_id_fk" FOREIGN KEY ("card_id") REFERENCES "app"."card"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."agent_pay" ADD CONSTRAINT "agent_pay_quote_id_quote_id_fk" FOREIGN KEY ("quote_id") REFERENCES "app"."quote"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."agent_pay" ADD CONSTRAINT "agent_pay_agent_allowance_id_agent_allowance_id_fk" FOREIGN KEY ("agent_allowance_id") REFERENCES "app"."agent_allowance"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."agent_pay" ADD CONSTRAINT "agent_pay_payment_id_payment_id_fk" FOREIGN KEY ("payment_id") REFERENCES "app"."payment"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."agent_refusal" ADD CONSTRAINT "agent_refusal_agent_allowance_id_agent_allowance_id_fk" FOREIGN KEY ("agent_allowance_id") REFERENCES "app"."agent_allowance"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."agent_refusal" ADD CONSTRAINT "agent_refusal_account_id_account_id_fk" FOREIGN KEY ("account_id") REFERENCES "app"."account"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."oauth_grant" ADD CONSTRAINT "oauth_grant_account_id_account_id_fk" FOREIGN KEY ("account_id") REFERENCES "app"."account"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."oauth_request" ADD CONSTRAINT "oauth_request_account_id_account_id_fk" FOREIGN KEY ("account_id") REFERENCES "app"."account"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."oauth_token" ADD CONSTRAINT "oauth_token_grant_id_oauth_grant_id_fk" FOREIGN KEY ("grant_id") REFERENCES "app"."oauth_grant"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "agent_allowance_grant" ON "app"."agent_allowance" USING btree ("grant_id","created_at");--> statement-breakpoint
CREATE INDEX "agent_refusal_allowance" ON "app"."agent_refusal" USING btree ("agent_allowance_id","created_at");--> statement-breakpoint
CREATE INDEX "agent_refusal_account" ON "app"."agent_refusal" USING btree ("account_id","created_at");--> statement-breakpoint
CREATE INDEX "oauth_grant_account" ON "app"."oauth_grant" USING btree ("account_id","created_at");--> statement-breakpoint
CREATE INDEX "oauth_request_expiry" ON "app"."oauth_request" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "oauth_token_grant" ON "app"."oauth_token" USING btree ("grant_id");