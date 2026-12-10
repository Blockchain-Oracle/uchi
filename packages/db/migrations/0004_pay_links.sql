CREATE TABLE "app"."device" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"secret_hash" text NOT NULL,
	"account_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "device_secretHash_unique" UNIQUE("secret_hash")
);
--> statement-breakpoint
CREATE TABLE "app"."pay_link" (
	"id" text PRIMARY KEY NOT NULL,
	"attempt" integer DEFAULT 0 NOT NULL,
	"owner_account_id" uuid,
	"owner_device_id" uuid,
	"asked_by" text NOT NULL,
	"note" text,
	"ask" jsonb NOT NULL,
	"verified_name" text,
	"kobo" bigint NOT NULL,
	"saved_bill_id" uuid,
	"status" text DEFAULT 'open' NOT NULL,
	"replaced_by" text,
	"lease_holder" text,
	"lease_until" timestamp with time zone,
	"payment_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"ended_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "app"."account" ADD COLUMN "kind" text DEFAULT 'passkey' NOT NULL;--> statement-breakpoint
ALTER TABLE "app"."payment" ADD COLUMN "link_id" text;--> statement-breakpoint
ALTER TABLE "app"."payment" ADD COLUMN "link_attempt" integer;--> statement-breakpoint
ALTER TABLE "app"."payment" ADD COLUMN "payer_device_id" uuid;--> statement-breakpoint
ALTER TABLE "app"."payment" ADD COLUMN "auth_sig" text;--> statement-breakpoint
ALTER TABLE "app"."device" ADD CONSTRAINT "device_account_id_account_id_fk" FOREIGN KEY ("account_id") REFERENCES "app"."account"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."pay_link" ADD CONSTRAINT "pay_link_owner_account_id_account_id_fk" FOREIGN KEY ("owner_account_id") REFERENCES "app"."account"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."pay_link" ADD CONSTRAINT "pay_link_owner_device_id_device_id_fk" FOREIGN KEY ("owner_device_id") REFERENCES "app"."device"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."pay_link" ADD CONSTRAINT "pay_link_saved_bill_id_saved_bill_id_fk" FOREIGN KEY ("saved_bill_id") REFERENCES "app"."saved_bill"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "pay_link_owner_account" ON "app"."pay_link" USING btree ("owner_account_id","created_at");--> statement-breakpoint
CREATE INDEX "pay_link_owner_device" ON "app"."pay_link" USING btree ("owner_device_id","created_at");