CREATE TABLE "app"."sticker" (
	"id" text PRIMARY KEY NOT NULL,
	"account_id" uuid NOT NULL,
	"saved_bill_id" uuid,
	"label" text NOT NULL,
	"made_by" text NOT NULL,
	"preset_kobo" bigint,
	"phone" text,
	"written_at" timestamp with time zone,
	"locked_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"reported_at" timestamp with time zone,
	"reports" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "app"."pay_link" ADD COLUMN "sticker_id" text;--> statement-breakpoint
ALTER TABLE "app"."sticker" ADD CONSTRAINT "sticker_account_id_account_id_fk" FOREIGN KEY ("account_id") REFERENCES "app"."account"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."sticker" ADD CONSTRAINT "sticker_saved_bill_id_saved_bill_id_fk" FOREIGN KEY ("saved_bill_id") REFERENCES "app"."saved_bill"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "sticker_bill" ON "app"."sticker" USING btree ("saved_bill_id","created_at");