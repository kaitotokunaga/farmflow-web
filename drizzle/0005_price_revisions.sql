CREATE TABLE "price_revision_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"revision_id" uuid NOT NULL,
	"spec_id" uuid NOT NULL,
	"purchase_unit_price" integer,
	"sales_unit_price" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	CONSTRAINT "price_revision_lines_revision_id_spec_id_key" UNIQUE("revision_id","spec_id"),
	CONSTRAINT "price_revision_lines_not_empty" CHECK ("price_revision_lines"."purchase_unit_price" IS NOT NULL OR "price_revision_lines"."sales_unit_price" IS NOT NULL),
	CONSTRAINT "price_revision_lines_price_check" CHECK (("price_revision_lines"."purchase_unit_price" IS NULL OR "price_revision_lines"."purchase_unit_price" >= 0) AND ("price_revision_lines"."sales_unit_price" IS NULL OR "price_revision_lines"."sales_unit_price" >= 0))
);
--> statement-breakpoint
CREATE TABLE "price_revisions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"effective_from" date NOT NULL,
	"memo" text,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	CONSTRAINT "price_revisions_effective_from_key" UNIQUE("effective_from")
);
--> statement-breakpoint
ALTER TABLE "price_revision_lines" ADD CONSTRAINT "price_revision_lines_revision_id_fkey" FOREIGN KEY ("revision_id") REFERENCES "public"."price_revisions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "price_revision_lines" ADD CONSTRAINT "price_revision_lines_spec_id_fkey" FOREIGN KEY ("spec_id") REFERENCES "public"."specs"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "price_revision_lines_spec_id_idx" ON "price_revision_lines" USING btree ("spec_id");
--> statement-breakpoint
-- 規格の今の単価を「当初」の改定に移す（規格が無ければ何もしない）。列を消す前
INSERT INTO price_revisions (id, effective_from, memo)
SELECT gen_random_uuid(), DATE '2000-01-01', '当初' WHERE EXISTS (SELECT 1 FROM specs);
--> statement-breakpoint
INSERT INTO price_revision_lines (id, revision_id, spec_id, purchase_unit_price, sales_unit_price)
SELECT gen_random_uuid(), r.id, s.id, s.purchase_unit_price, s.sales_unit_price
FROM specs s CROSS JOIN price_revisions r WHERE r.effective_from = DATE '2000-01-01';
--> statement-breakpoint
ALTER TABLE "purchase_lines" DROP CONSTRAINT "purchase_lines_applied_unit_price_id_fkey";
--> statement-breakpoint
ALTER TABLE "sales_lines" DROP CONSTRAINT "sales_lines_applied_unit_price_id_fkey";
--> statement-breakpoint
ALTER TABLE "unit_price_exceptions" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
DROP TABLE "unit_price_exceptions" CASCADE;--> statement-breakpoint
DROP INDEX "purchase_lines_applied_unit_price_id_idx";--> statement-breakpoint
DROP INDEX "sales_lines_applied_unit_price_id_idx";--> statement-breakpoint
ALTER TABLE "specs" DROP COLUMN "purchase_unit_price";--> statement-breakpoint
ALTER TABLE "specs" DROP COLUMN "sales_unit_price";--> statement-breakpoint
ALTER TABLE "purchase_lines" DROP COLUMN "applied_unit_price_id";--> statement-breakpoint
ALTER TABLE "sales_lines" DROP COLUMN "applied_unit_price_id";
--> statement-breakpoint
-- 新しい 2 表に監査トリガーと RLS（0001・0003 と同じ）
CREATE TRIGGER set_audit BEFORE INSERT OR UPDATE ON price_revisions FOR EACH ROW EXECUTE FUNCTION set_audit();
--> statement-breakpoint
CREATE TRIGGER set_audit BEFORE INSERT OR UPDATE ON price_revision_lines FOR EACH ROW EXECUTE FUNCTION set_audit();
--> statement-breakpoint
ALTER TABLE price_revisions ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE price_revision_lines ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON price_revisions, price_revision_lines FROM anon, authenticated;
