CREATE TABLE "purchase_drafts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"category_id" uuid NOT NULL,
	"purchase_date" date,
	"partner_id" uuid,
	"item_id" uuid,
	"spec_id" uuid,
	"gross_quantity" numeric(18, 4),
	"quantity" numeric(18, 4),
	"unit_price" numeric(18, 4),
	"memo" text,
	"auxiliaries" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"completed_purchase_id" uuid,
	"completed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	CONSTRAINT "purchase_drafts_completed_check" CHECK (("purchase_drafts"."completed_purchase_id" IS NULL) = ("purchase_drafts"."completed_at" IS NULL))
);
--> statement-breakpoint
ALTER TABLE "purchase_drafts" ADD CONSTRAINT "purchase_drafts_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "public"."item_categories"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_drafts" ADD CONSTRAINT "purchase_drafts_partner_id_fkey" FOREIGN KEY ("partner_id") REFERENCES "public"."partners"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_drafts" ADD CONSTRAINT "purchase_drafts_item_id_fkey" FOREIGN KEY ("item_id") REFERENCES "public"."items"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_drafts" ADD CONSTRAINT "purchase_drafts_spec_id_fkey" FOREIGN KEY ("spec_id") REFERENCES "public"."specs"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_drafts" ADD CONSTRAINT "purchase_drafts_completed_purchase_id_fkey" FOREIGN KEY ("completed_purchase_id") REFERENCES "public"."purchase_documents"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "purchase_drafts_open_idx" ON "purchase_drafts" USING btree ("created_at") WHERE "purchase_drafts"."completed_purchase_id" IS NULL;--> statement-breakpoint
CREATE INDEX "purchase_drafts_category_id_idx" ON "purchase_drafts" USING btree ("category_id");--> statement-breakpoint
CREATE INDEX "purchase_drafts_partner_id_idx" ON "purchase_drafts" USING btree ("partner_id");--> statement-breakpoint
CREATE INDEX "purchase_drafts_item_id_idx" ON "purchase_drafts" USING btree ("item_id");--> statement-breakpoint
CREATE INDEX "purchase_drafts_spec_id_idx" ON "purchase_drafts" USING btree ("spec_id");--> statement-breakpoint
CREATE INDEX "purchase_drafts_completed_purchase_id_idx" ON "purchase_drafts" USING btree ("completed_purchase_id");--> statement-breakpoint
-- 監査トリガーと RLS（0005 と同じ）
CREATE TRIGGER set_audit BEFORE INSERT OR UPDATE ON purchase_drafts FOR EACH ROW EXECUTE FUNCTION set_audit();
--> statement-breakpoint
ALTER TABLE purchase_drafts ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON purchase_drafts FROM anon, authenticated;
