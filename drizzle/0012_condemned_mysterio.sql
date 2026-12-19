CREATE TABLE "sales_orders" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"partner_id" uuid NOT NULL,
	"category_id" uuid NOT NULL,
	"spec_id" uuid NOT NULL,
	"quantity" numeric(18, 4),
	"due_date" date,
	"memo" text,
	"completed_sales_document_id" uuid,
	"completed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	CONSTRAINT "sales_orders_completed_check" CHECK (("sales_orders"."completed_sales_document_id" IS NULL) = ("sales_orders"."completed_at" IS NULL)),
	CONSTRAINT "sales_orders_quantity_check" CHECK ("sales_orders"."quantity" > 0)
);
--> statement-breakpoint
ALTER TABLE "sales_orders" ADD CONSTRAINT "sales_orders_partner_id_fkey" FOREIGN KEY ("partner_id") REFERENCES "public"."partners"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_orders" ADD CONSTRAINT "sales_orders_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "public"."item_categories"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_orders" ADD CONSTRAINT "sales_orders_spec_id_fkey" FOREIGN KEY ("spec_id") REFERENCES "public"."specs"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_orders" ADD CONSTRAINT "sales_orders_completed_sales_document_id_fkey" FOREIGN KEY ("completed_sales_document_id") REFERENCES "public"."sales_documents"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "sales_orders_open_idx" ON "sales_orders" USING btree ("due_date","created_at") WHERE "sales_orders"."completed_sales_document_id" IS NULL;--> statement-breakpoint
CREATE INDEX "sales_orders_partner_id_idx" ON "sales_orders" USING btree ("partner_id");--> statement-breakpoint
CREATE INDEX "sales_orders_category_id_idx" ON "sales_orders" USING btree ("category_id");--> statement-breakpoint
CREATE INDEX "sales_orders_spec_id_idx" ON "sales_orders" USING btree ("spec_id");--> statement-breakpoint
CREATE INDEX "sales_orders_completed_sales_document_id_idx" ON "sales_orders" USING btree ("completed_sales_document_id");--> statement-breakpoint
-- 監査トリガーと RLS（0006 の purchase_drafts と同じ）
CREATE TRIGGER set_audit BEFORE INSERT OR UPDATE ON sales_orders FOR EACH ROW EXECUTE FUNCTION set_audit();
--> statement-breakpoint
ALTER TABLE sales_orders ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON sales_orders FROM anon, authenticated;
