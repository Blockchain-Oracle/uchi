CREATE TABLE "app"."card_shop_block" (
	"card_id" text NOT NULL,
	"shop_key" text NOT NULL,
	"shop" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "card_shop_block_card_id_shop_key_pk" PRIMARY KEY("card_id","shop_key")
);
--> statement-breakpoint
CREATE TABLE "app"."invoice" (
	"id" text PRIMARY KEY NOT NULL,
	"account_id" uuid NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"draft" jsonb NOT NULL,
	"drafted_by" text,
	"number" integer,
	"client_email" text,
	"reminders_on" boolean DEFAULT false NOT NULL,
	"snapshot" text,
	"chain_id" text,
	"issuer" text,
	"amount" bigint,
	"content_hash" text,
	"issued_at" timestamp with time zone,
	"due_at" timestamp with time zone,
	"due_date" text,
	"replaces" text,
	"replaces_id" text,
	"replaced_by_id" text,
	"epoch" bigint,
	"salt" text,
	"signature" text,
	"publish_tx" text,
	"lease_holder" text,
	"lease_until" timestamp with time zone,
	"wallet_from" text,
	"wallet_valid_before" bigint,
	"wallet_auth_sig" text,
	"wallet_device_id" uuid,
	"payer" text,
	"payer_account_id" uuid,
	"paid_at" timestamp with time zone,
	"paid_tx" text,
	"cancelled_at" timestamp with time zone,
	"cancel_tx" text,
	"refund_tx" text,
	"refunded_at" timestamp with time zone,
	"opened_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "invoice_chainId_unique" UNIQUE("chain_id")
);
--> statement-breakpoint
CREATE TABLE "app"."invoice_event" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"invoice_id" text NOT NULL,
	"kind" text NOT NULL,
	"values" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"dedupe" text NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "invoice_event_dedupe_unique" UNIQUE("dedupe")
);
--> statement-breakpoint
CREATE TABLE "app"."invoice_reminder" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"invoice_id" text NOT NULL,
	"due_at" timestamp with time zone NOT NULL,
	"kind" text DEFAULT 'scheduled' NOT NULL,
	"status" text DEFAULT 'planned' NOT NULL,
	"reason" text,
	"sent_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "app"."email_address" ADD COLUMN "invoice_id" text;--> statement-breakpoint
ALTER TABLE "app"."card_shop_block" ADD CONSTRAINT "card_shop_block_card_id_card_id_fk" FOREIGN KEY ("card_id") REFERENCES "app"."card"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."invoice" ADD CONSTRAINT "invoice_account_id_account_id_fk" FOREIGN KEY ("account_id") REFERENCES "app"."account"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."invoice_event" ADD CONSTRAINT "invoice_event_invoice_id_invoice_id_fk" FOREIGN KEY ("invoice_id") REFERENCES "app"."invoice"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."invoice_reminder" ADD CONSTRAINT "invoice_reminder_invoice_id_invoice_id_fk" FOREIGN KEY ("invoice_id") REFERENCES "app"."invoice"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "invoice_account" ON "app"."invoice" USING btree ("account_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "invoice_account_number" ON "app"."invoice" USING btree ("account_id","number") WHERE "app"."invoice"."status" <> 'draft';--> statement-breakpoint
CREATE INDEX "invoice_open" ON "app"."invoice" USING btree ("status") WHERE "app"."invoice"."status" = 'open';--> statement-breakpoint
CREATE INDEX "invoice_event_invoice" ON "app"."invoice_event" USING btree ("invoice_id","at");--> statement-breakpoint
CREATE INDEX "invoice_reminder_due" ON "app"."invoice_reminder" USING btree ("due_at") WHERE "app"."invoice_reminder"."status" = 'planned';--> statement-breakpoint
CREATE INDEX "invoice_reminder_invoice" ON "app"."invoice_reminder" USING btree ("invoice_id");