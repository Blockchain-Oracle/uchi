CREATE TABLE "app"."email" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"address_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"ref" text NOT NULL,
	"data" jsonb,
	"dedupe" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"next_at" timestamp with time zone DEFAULT now() NOT NULL,
	"provider_id" text,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"sent_at" timestamp with time zone,
	CONSTRAINT "email_dedupe_unique" UNIQUE("dedupe")
);
--> statement-breakpoint
CREATE TABLE "app"."email_address" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"address" text NOT NULL,
	"account_id" uuid,
	"link_id" text,
	"payment_id" text,
	"confirm_hash" text NOT NULL,
	"confirmed_at" timestamp with time zone,
	"removed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "email_address_confirmHash_unique" UNIQUE("confirm_hash")
);
--> statement-breakpoint
ALTER TABLE "app"."email" ADD CONSTRAINT "email_address_id_email_address_id_fk" FOREIGN KEY ("address_id") REFERENCES "app"."email_address"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."email_address" ADD CONSTRAINT "email_address_account_id_account_id_fk" FOREIGN KEY ("account_id") REFERENCES "app"."account"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "email_due" ON "app"."email" USING btree ("next_at") WHERE "app"."email"."status" = 'pending';--> statement-breakpoint
CREATE INDEX "email_address_account" ON "app"."email_address" USING btree ("account_id");--> statement-breakpoint
CREATE INDEX "email_address_link" ON "app"."email_address" USING btree ("link_id");--> statement-breakpoint
CREATE INDEX "email_address_payment" ON "app"."email_address" USING btree ("payment_id");