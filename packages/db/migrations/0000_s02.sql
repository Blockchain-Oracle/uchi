CREATE SCHEMA "app";
--> statement-breakpoint
CREATE TYPE "app"."attempt_state" AS ENUM('prepared', 'dispatching', 'answered');--> statement-breakpoint
CREATE TYPE "app"."chain_send_status" AS ENUM('signed', 'sent', 'mined', 'failed', 'replaced');--> statement-breakpoint
CREATE TYPE "app"."chain_status" AS ENUM('none', 'held', 'released', 'refunded', 'reclaimed');--> statement-breakpoint
CREATE TYPE "app"."grant_status" AS ENUM('reserved', 'sending', 'confirmed', 'failed');--> statement-breakpoint
CREATE TYPE "app"."payment_status" AS ENUM('signing', 'not_funded', 'held', 'sent', 'taking_longer', 'unresolved', 'delivered', 'refunding', 'refunded', 'reclaimed', 'delivered_after_refund');--> statement-breakpoint
CREATE TYPE "app"."user_op_status" AS ENUM('prepared', 'sending', 'included', 'failed', 'abandoned');--> statement-breakpoint
CREATE TABLE "app"."account" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"address" text NOT NULL,
	"recipient_salt" text NOT NULL,
	"contact_phone" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "account_address_unique" UNIQUE("address")
);
--> statement-breakpoint
CREATE TABLE "app"."alarm" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" text NOT NULL,
	"message" text NOT NULL,
	"data" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"emailed_at" timestamp with time zone,
	"resolved_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "app"."attempt" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"payment_id" text NOT NULL,
	"request_id" text NOT NULL,
	"state" "app"."attempt_state" DEFAULT 'prepared' NOT NULL,
	"body" jsonb NOT NULL,
	"live" boolean DEFAULT true NOT NULL,
	"last_outcome" text,
	"refused_as_duplicate" boolean DEFAULT false NOT NULL,
	"answers_enc" text,
	"requeries" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"dispatched_at" timestamp with time zone,
	"answered_at" timestamp with time zone,
	"next_check_at" timestamp with time zone,
	CONSTRAINT "attempt_requestId_unique" UNIQUE("request_id")
);
--> statement-breakpoint
CREATE TABLE "app"."catalogue_service" (
	"service_id" text PRIMARY KEY NOT NULL,
	"kind" text NOT NULL,
	"name" text NOT NULL,
	"min_kobo" bigint,
	"max_kobo" bigint,
	"up" boolean DEFAULT true NOT NULL,
	"on" boolean DEFAULT true NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "app"."catalogue_variation" (
	"service_id" text NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"kobo" bigint NOT NULL,
	"fixed" boolean NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "catalogue_variation_service_id_code_pk" PRIMARY KEY("service_id","code")
);
--> statement-breakpoint
CREATE TABLE "app"."chain_send" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"lane" text NOT NULL,
	"nonce" bigint NOT NULL,
	"purpose" text NOT NULL,
	"subject" text,
	"to" text NOT NULL,
	"data" text NOT NULL,
	"gas_price" bigint NOT NULL,
	"gas" bigint NOT NULL,
	"raw" text NOT NULL,
	"hash" text NOT NULL,
	"status" "app"."chain_send_status" DEFAULT 'signed' NOT NULL,
	"bumps" integer DEFAULT 0 NOT NULL,
	"mined_block" bigint,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"sent_at" timestamp with time zone,
	"ended_at" timestamp with time zone,
	CONSTRAINT "chain_send_hash_unique" UNIQUE("hash")
);
--> statement-breakpoint
CREATE TABLE "app"."challenge" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" text NOT NULL,
	"challenge" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "app"."cursor" (
	"name" text PRIMARY KEY NOT NULL,
	"position" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "app"."lane" (
	"name" text PRIMARY KEY NOT NULL,
	"next_nonce" bigint,
	"stopped" boolean DEFAULT false NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "app"."name_check" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"service_id" text NOT NULL,
	"number" text NOT NULL,
	"variant" text DEFAULT '' NOT NULL,
	"result" jsonb NOT NULL,
	"checked_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "app"."outbox" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" text NOT NULL,
	"subject" text NOT NULL,
	"claimed_at" timestamp with time zone,
	"done_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "app"."passkey" (
	"credential_id" text PRIMARY KEY NOT NULL,
	"account_id" uuid NOT NULL,
	"public_key" text NOT NULL,
	"qx" text NOT NULL,
	"qy" text NOT NULL,
	"factory_salt" text NOT NULL,
	"counter" bigint DEFAULT 0 NOT NULL,
	"transports" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_used_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "app"."payment" (
	"id" text PRIMARY KEY NOT NULL,
	"account_id" uuid NOT NULL,
	"quote_id" text NOT NULL,
	"order_id" text NOT NULL,
	"status" "app"."payment_status" DEFAULT 'signing' NOT NULL,
	"chain" "app"."chain_status" DEFAULT 'none' NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"kind" text NOT NULL,
	"service_id" text NOT NULL,
	"number" text NOT NULL,
	"number_last4" text NOT NULL,
	"verified_name" text,
	"kobo" bigint NOT NULL,
	"usd" bigint NOT NULL,
	"receipt_slug" text NOT NULL,
	"deliver_by" timestamp with time zone,
	"fund_tx" text,
	"release_tx" text,
	"refund_tx" text,
	"reclaim_tx" text,
	"refund_reason" text,
	"unresolved" jsonb,
	"proof_hash" text,
	"proof_salt" text,
	"provider_reference" text,
	"secrets_enc" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"held_at" timestamp with time zone,
	"sent_at" timestamp with time zone,
	"delivered_at" timestamp with time zone,
	"ended_at" timestamp with time zone,
	CONSTRAINT "payment_quoteId_unique" UNIQUE("quote_id"),
	CONSTRAINT "payment_orderId_unique" UNIQUE("order_id"),
	CONSTRAINT "payment_receiptSlug_unique" UNIQUE("receipt_slug")
);
--> statement-breakpoint
CREATE TABLE "app"."quote" (
	"id" text PRIMARY KEY NOT NULL,
	"account_id" uuid,
	"ask" jsonb NOT NULL,
	"name_check_id" uuid,
	"verified_name" text,
	"kobo" bigint NOT NULL,
	"usd" bigint NOT NULL,
	"rate_scaled" text NOT NULL,
	"rate_decimals" integer NOT NULL,
	"rate_source" text NOT NULL,
	"rate_at" timestamp with time zone NOT NULL,
	"deliver_window_s" integer NOT NULL,
	"test_window" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"order" jsonb,
	"order_id" text,
	"quote_sig" text,
	"preview_id" text,
	CONSTRAINT "quote_orderId_unique" UNIQUE("order_id")
);
--> statement-breakpoint
CREATE TABLE "app"."rate" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"currency" text NOT NULL,
	"source" text NOT NULL,
	"scaled" text NOT NULL,
	"decimals" integer NOT NULL,
	"at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "app"."saved_bill" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"account_id" uuid NOT NULL,
	"label" text NOT NULL,
	"kind" text NOT NULL,
	"service_id" text NOT NULL,
	"number" text NOT NULL,
	"variant" text,
	"verified_name" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "app"."session" (
	"id" text PRIMARY KEY NOT NULL,
	"account_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "app"."starter_grant" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"account_id" uuid NOT NULL,
	"credential_id" text NOT NULL,
	"usd" bigint NOT NULL,
	"status" "app"."grant_status" DEFAULT 'reserved' NOT NULL,
	"chain_send_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"confirmed_at" timestamp with time zone,
	CONSTRAINT "starter_grant_accountId_unique" UNIQUE("account_id"),
	CONSTRAINT "starter_grant_credentialId_unique" UNIQUE("credential_id")
);
--> statement-breakpoint
CREATE TABLE "app"."test_fixture" (
	"service_id" text PRIMARY KEY NOT NULL,
	"number" text NOT NULL,
	"meter_type" text NOT NULL,
	"reserved_until" timestamp with time zone,
	"last_paid_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "app"."user_op" (
	"hash" text PRIMARY KEY NOT NULL,
	"account_id" uuid NOT NULL,
	"payment_id" text NOT NULL,
	"status" "app"."user_op_status" DEFAULT 'prepared' NOT NULL,
	"purpose" text DEFAULT 'fund' NOT NULL,
	"op" jsonb NOT NULL,
	"signature" text,
	"submitted_block" bigint,
	"tx_hash" text,
	"success" boolean,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"sent_at" timestamp with time zone,
	"ended_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "app"."vend_slot" (
	"service_id" text NOT NULL,
	"number" text NOT NULL,
	"last_sent_at" timestamp with time zone NOT NULL,
	CONSTRAINT "vend_slot_service_id_number_pk" PRIMARY KEY("service_id","number")
);
--> statement-breakpoint
ALTER TABLE "app"."attempt" ADD CONSTRAINT "attempt_payment_id_payment_id_fk" FOREIGN KEY ("payment_id") REFERENCES "app"."payment"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."passkey" ADD CONSTRAINT "passkey_account_id_account_id_fk" FOREIGN KEY ("account_id") REFERENCES "app"."account"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."payment" ADD CONSTRAINT "payment_account_id_account_id_fk" FOREIGN KEY ("account_id") REFERENCES "app"."account"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."payment" ADD CONSTRAINT "payment_quote_id_quote_id_fk" FOREIGN KEY ("quote_id") REFERENCES "app"."quote"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."quote" ADD CONSTRAINT "quote_account_id_account_id_fk" FOREIGN KEY ("account_id") REFERENCES "app"."account"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."quote" ADD CONSTRAINT "quote_name_check_id_name_check_id_fk" FOREIGN KEY ("name_check_id") REFERENCES "app"."name_check"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."saved_bill" ADD CONSTRAINT "saved_bill_account_id_account_id_fk" FOREIGN KEY ("account_id") REFERENCES "app"."account"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."session" ADD CONSTRAINT "session_account_id_account_id_fk" FOREIGN KEY ("account_id") REFERENCES "app"."account"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."starter_grant" ADD CONSTRAINT "starter_grant_account_id_account_id_fk" FOREIGN KEY ("account_id") REFERENCES "app"."account"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."user_op" ADD CONSTRAINT "user_op_account_id_account_id_fk" FOREIGN KEY ("account_id") REFERENCES "app"."account"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."user_op" ADD CONSTRAINT "user_op_payment_id_payment_id_fk" FOREIGN KEY ("payment_id") REFERENCES "app"."payment"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "alarm_open" ON "app"."alarm" USING btree ("kind") WHERE "app"."alarm"."resolved_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "attempt_one_live" ON "app"."attempt" USING btree ("payment_id") WHERE "app"."attempt"."live";--> statement-breakpoint
CREATE INDEX "chain_send_lane" ON "app"."chain_send" USING btree ("lane","nonce");--> statement-breakpoint
CREATE INDEX "chain_send_subject" ON "app"."chain_send" USING btree ("subject");--> statement-breakpoint
CREATE INDEX "name_check_recent" ON "app"."name_check" USING btree ("service_id","number","variant","checked_at");--> statement-breakpoint
CREATE UNIQUE INDEX "outbox_once" ON "app"."outbox" USING btree ("kind","subject");--> statement-breakpoint
CREATE UNIQUE INDEX "passkey_key" ON "app"."passkey" USING btree ("qx","qy");--> statement-breakpoint
CREATE INDEX "payment_account" ON "app"."payment" USING btree ("account_id","created_at");--> statement-breakpoint
CREATE INDEX "payment_open" ON "app"."payment" USING btree ("status") WHERE "app"."payment"."status" not in ('not_funded', 'refunded', 'reclaimed', 'delivered_after_refund');--> statement-breakpoint
CREATE INDEX "rate_latest" ON "app"."rate" USING btree ("currency","at");--> statement-breakpoint
CREATE UNIQUE INDEX "saved_bill_once" ON "app"."saved_bill" USING btree ("account_id","service_id","number");--> statement-breakpoint
CREATE INDEX "session_account" ON "app"."session" USING btree ("account_id");--> statement-breakpoint
CREATE UNIQUE INDEX "user_op_one_live" ON "app"."user_op" USING btree ("account_id") WHERE "app"."user_op"."status" in ('prepared', 'sending');--> statement-breakpoint
CREATE INDEX "user_op_payment" ON "app"."user_op" USING btree ("payment_id");