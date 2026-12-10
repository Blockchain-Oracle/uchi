CREATE TABLE "app"."card_share" (
	"id" text PRIMARY KEY NOT NULL,
	"card_id" text NOT NULL,
	"name" text NOT NULL,
	"sharer_name" text NOT NULL,
	"code_hash" text NOT NULL,
	"holder_device_id" uuid,
	"claimed_at" timestamp with time zone,
	"ended_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "card_share_codeHash_unique" UNIQUE("code_hash")
);
--> statement-breakpoint
ALTER TABLE "app"."card_share" ADD CONSTRAINT "card_share_card_id_card_id_fk" FOREIGN KEY ("card_id") REFERENCES "app"."card"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."card_share" ADD CONSTRAINT "card_share_holder_device_id_device_id_fk" FOREIGN KEY ("holder_device_id") REFERENCES "app"."device"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "card_share_card" ON "app"."card_share" USING btree ("card_id","created_at");