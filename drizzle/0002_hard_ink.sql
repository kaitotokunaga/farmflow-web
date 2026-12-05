CREATE TABLE "carryovers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"partner_id" uuid NOT NULL,
	"side" "settlement_side" NOT NULL,
	"from_unit_id" uuid NOT NULL,
	"to_unit_id" uuid NOT NULL,
	"amount" integer NOT NULL,
	"carryover_date" date NOT NULL,
	"cancelled" boolean DEFAULT false NOT NULL,
	"cancelled_at" timestamp with time zone,
	"cancelled_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	CONSTRAINT "carryovers_amount_check" CHECK ("carryovers"."amount" > 0),
	CONSTRAINT "carryovers_units_check" CHECK ("carryovers"."from_unit_id" <> "carryovers"."to_unit_id")
);
--> statement-breakpoint
CREATE TABLE "cash_allocations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"side" "settlement_side" NOT NULL,
	"cash_entry_id" uuid NOT NULL,
	"settlement_unit_id" uuid NOT NULL,
	"amount" integer NOT NULL,
	"allocation_date" date NOT NULL,
	"cancelled" boolean DEFAULT false NOT NULL,
	"cancelled_at" timestamp with time zone,
	"cancelled_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	CONSTRAINT "cash_allocations_amount_check" CHECK ("cash_allocations"."amount" > 0)
);
--> statement-breakpoint
CREATE TABLE "cash_entries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"side" "settlement_side" NOT NULL,
	"partner_id" uuid NOT NULL,
	"entry_date" date NOT NULL,
	"amount" integer NOT NULL,
	"memo" text,
	"replaces_entry_id" uuid,
	"cancelled" boolean DEFAULT false NOT NULL,
	"cancelled_at" timestamp with time zone,
	"cancelled_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	CONSTRAINT "cash_entries_id_side_key" UNIQUE("id","side"),
	CONSTRAINT "cash_entries_amount_check" CHECK ("cash_entries"."amount" <> 0)
);
--> statement-breakpoint
CREATE TABLE "cash_refund_allocations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"side" "settlement_side" NOT NULL,
	"source_entry_id" uuid NOT NULL,
	"refund_entry_id" uuid NOT NULL,
	"amount" integer NOT NULL,
	"cancelled" boolean DEFAULT false NOT NULL,
	"cancelled_at" timestamp with time zone,
	"cancelled_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	CONSTRAINT "cash_refund_allocations_amount_check" CHECK ("cash_refund_allocations"."amount" > 0),
	CONSTRAINT "cash_refund_allocations_entries_check" CHECK ("cash_refund_allocations"."source_entry_id" <> "cash_refund_allocations"."refund_entry_id")
);
--> statement-breakpoint
CREATE TABLE "offset_generations" (
	"offset_id" uuid NOT NULL,
	"generation" integer NOT NULL,
	"amount" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	CONSTRAINT "offset_generations_pkey" PRIMARY KEY("offset_id","generation"),
	CONSTRAINT "offset_generations_amount_check" CHECK ("offset_generations"."amount" >= 0)
);
--> statement-breakpoint
CREATE TABLE "offsets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"partner_id" uuid NOT NULL,
	"receivable_unit_id" uuid NOT NULL,
	"payable_unit_id" uuid NOT NULL,
	"offset_date" date NOT NULL,
	"cancelled" boolean DEFAULT false NOT NULL,
	"cancelled_at" timestamp with time zone,
	"cancelled_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid
);
--> statement-breakpoint
CREATE TABLE "settlement_adjustment_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"unit_id" uuid NOT NULL,
	"line_no" integer NOT NULL,
	"spec_id" uuid,
	"name" text NOT NULL,
	"quantity" numeric(18, 4) NOT NULL,
	"measure_unit_id" uuid,
	"unit_name" text NOT NULL,
	"unit_price" numeric(18, 4) NOT NULL,
	"unit_price_tax_mode" "unit_price_tax_mode" NOT NULL,
	"sign" "adjustment_sign" NOT NULL,
	"amount" integer NOT NULL,
	"tax_category_id" uuid NOT NULL,
	"memo" text,
	CONSTRAINT "settlement_adjustment_lines_unit_id_line_no_key" UNIQUE("unit_id","line_no"),
	CONSTRAINT "settlement_adjustment_lines_quantity_check" CHECK ("settlement_adjustment_lines"."quantity" <> 0)
);
--> statement-breakpoint
CREATE TABLE "settlement_unit_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"unit_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"change" "version_change" NOT NULL,
	"snapshot" jsonb NOT NULL,
	"migrated" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	CONSTRAINT "settlement_unit_versions_unit_id_version_key" UNIQUE("unit_id","version")
);
--> statement-breakpoint
CREATE TABLE "settlement_units" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"side" "settlement_side" NOT NULL,
	"unit_number" text NOT NULL,
	"partner_id" uuid NOT NULL,
	"name" text NOT NULL,
	"issue_date" date NOT NULL,
	"transfer_due_date" date,
	"seal_choice" "seal_choice" DEFAULT 'round' NOT NULL,
	"delivery_status" "delivery_status" DEFAULT 'undelivered' NOT NULL,
	"memo" text,
	"internal_memo" text,
	"print_layout" jsonb DEFAULT '{"mergeGroups":[],"lineSpecs":[]}'::jsonb NOT NULL,
	"documents_total" integer DEFAULT 0 NOT NULL,
	"adjustments_total" integer DEFAULT 0 NOT NULL,
	"tax_total" integer DEFAULT 0 NOT NULL,
	"clearing_amount" integer DEFAULT 0 NOT NULL,
	"offset_amount" integer DEFAULT 0 NOT NULL,
	"carryover_amount" integer DEFAULT 0 NOT NULL,
	"target_amount" integer DEFAULT 0 NOT NULL,
	"allocated_total" integer DEFAULT 0 NOT NULL,
	"difference" integer DEFAULT 0 NOT NULL,
	"cash_progress" "cash_progress" DEFAULT 'unpaid' NOT NULL,
	"needs_settlement" boolean DEFAULT false NOT NULL,
	"has_been_fully_settled" boolean DEFAULT false NOT NULL,
	"voided_at" timestamp with time zone,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	CONSTRAINT "settlement_units_unit_number_key" UNIQUE("unit_number"),
	CONSTRAINT "settlement_units_id_side_key" UNIQUE("id","side"),
	CONSTRAINT "settlement_units_transfer_due_date_check" CHECK (("settlement_units"."side" = 'receivable' AND "settlement_units"."transfer_due_date" IS NOT NULL AND "settlement_units"."transfer_due_date" >= "settlement_units"."issue_date") OR ("settlement_units"."side" = 'payable' AND "settlement_units"."transfer_due_date" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "purchase_document_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"document_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"change" "version_change" NOT NULL,
	"snapshot" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	CONSTRAINT "purchase_document_versions_document_id_version_key" UNIQUE("document_id","version")
);
--> statement-breakpoint
CREATE TABLE "purchase_documents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" "purchase_kind" NOT NULL,
	"document_number" text NOT NULL,
	"purchase_date" date NOT NULL,
	"delivery_date" date,
	"partner_id" uuid,
	"rounding_method" "rounding_method" NOT NULL,
	"invoice_registration_confirmed" boolean DEFAULT false NOT NULL,
	"memo" text,
	"internal_memo" text,
	"settlement_unit_id" uuid,
	"voided_at" timestamp with time zone,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	CONSTRAINT "purchase_documents_document_number_key" UNIQUE("document_number"),
	CONSTRAINT "purchase_documents_harvest_settlement_check" CHECK ("purchase_documents"."kind" <> 'harvest' OR "purchase_documents"."settlement_unit_id" IS NULL)
);
--> statement-breakpoint
CREATE TABLE "purchase_line_auxiliaries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"line_id" uuid NOT NULL,
	"auxiliary_quantity_type_id" uuid NOT NULL,
	"name" text NOT NULL,
	"unit_name" text NOT NULL,
	"quantity" numeric(18, 4) NOT NULL,
	CONSTRAINT "purchase_line_auxiliaries_line_id_type_id_key" UNIQUE("line_id","auxiliary_quantity_type_id")
);
--> statement-breakpoint
CREATE TABLE "purchase_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"document_id" uuid NOT NULL,
	"line_no" integer NOT NULL,
	"spec_id" uuid NOT NULL,
	"partner_id" uuid NOT NULL,
	"gross_quantity" numeric(18, 4),
	"inbound_quantity" numeric(18, 4) NOT NULL,
	"quantity" numeric(18, 4),
	"unit_price" numeric(18, 4) NOT NULL,
	"unit_price_tax_mode" "unit_price_tax_mode" NOT NULL,
	"applied_unit_price_id" uuid,
	"tax_category_id" uuid NOT NULL,
	"line_amount" integer,
	"memo" text,
	"internal_memo" text,
	CONSTRAINT "purchase_lines_document_id_line_no_key" UNIQUE("document_id","line_no"),
	CONSTRAINT "purchase_lines_gross_quantity_check" CHECK ("purchase_lines"."gross_quantity" <> 0),
	CONSTRAINT "purchase_lines_inbound_quantity_check" CHECK ("purchase_lines"."inbound_quantity" <> 0),
	CONSTRAINT "purchase_lines_quantity_check" CHECK ("purchase_lines"."quantity" <> 0),
	CONSTRAINT "purchase_lines_line_amount_check" CHECK (("purchase_lines"."quantity" IS NULL) = ("purchase_lines"."line_amount" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "sales_document_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"document_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"change" "version_change" NOT NULL,
	"snapshot" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	CONSTRAINT "sales_document_versions_document_id_version_key" UNIQUE("document_id","version")
);
--> statement-breakpoint
CREATE TABLE "sales_documents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"document_number" text NOT NULL,
	"sales_date" date NOT NULL,
	"customer_id" uuid NOT NULL,
	"rounding_method" "rounding_method" NOT NULL,
	"shipping_status" "shipping_status" DEFAULT 'pending' NOT NULL,
	"memo" text,
	"internal_memo" text,
	"settlement_unit_id" uuid,
	"voided_at" timestamp with time zone,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	CONSTRAINT "sales_documents_document_number_key" UNIQUE("document_number")
);
--> statement-breakpoint
CREATE TABLE "sales_line_auxiliaries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"line_id" uuid NOT NULL,
	"auxiliary_quantity_type_id" uuid NOT NULL,
	"name" text NOT NULL,
	"unit_name" text NOT NULL,
	"quantity" numeric(18, 4) NOT NULL,
	CONSTRAINT "sales_line_auxiliaries_line_id_type_id_key" UNIQUE("line_id","auxiliary_quantity_type_id")
);
--> statement-breakpoint
CREATE TABLE "sales_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"document_id" uuid NOT NULL,
	"line_no" integer NOT NULL,
	"spec_id" uuid NOT NULL,
	"source_partner_id" uuid,
	"quantity" numeric(18, 4) NOT NULL,
	"unit_price" numeric(18, 4) NOT NULL,
	"unit_price_tax_mode" "unit_price_tax_mode" NOT NULL,
	"applied_unit_price_id" uuid,
	"tax_category_id" uuid NOT NULL,
	"surcharge_type_id" uuid,
	"surcharge_name" text,
	"surcharge_unit_price" integer,
	"line_amount" integer NOT NULL,
	"memo" text,
	"internal_memo" text,
	CONSTRAINT "sales_lines_document_id_line_no_key" UNIQUE("document_id","line_no"),
	CONSTRAINT "sales_lines_quantity_check" CHECK ("sales_lines"."quantity" <> 0),
	CONSTRAINT "sales_lines_surcharge_check" CHECK (("sales_lines"."surcharge_type_id" IS NULL) = ("sales_lines"."surcharge_name" IS NULL) AND ("sales_lines"."surcharge_type_id" IS NULL) = ("sales_lines"."surcharge_unit_price" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "inventory_adjustment_auxiliaries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"adjustment_id" uuid NOT NULL,
	"auxiliary_quantity_type_id" uuid NOT NULL,
	"name" text NOT NULL,
	"unit_name" text NOT NULL,
	"before" numeric(18, 4) NOT NULL,
	"after" numeric(18, 4) NOT NULL,
	"delta" numeric(18, 4) NOT NULL,
	CONSTRAINT "inventory_adjustment_auxiliaries_adjustment_id_type_id_key" UNIQUE("adjustment_id","auxiliary_quantity_type_id")
);
--> statement-breakpoint
CREATE TABLE "inventory_adjustments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"spec_id" uuid NOT NULL,
	"partner_id" uuid,
	"reason" "adjustment_reason" NOT NULL,
	"quantity_before" numeric(18, 4) NOT NULL,
	"quantity_after" numeric(18, 4) NOT NULL,
	"quantity_delta" numeric(18, 4) NOT NULL,
	"memo" text,
	"occurred_at" timestamp with time zone NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	CONSTRAINT "inventory_adjustments_delta_check" CHECK ("inventory_adjustments"."quantity_delta" = "inventory_adjustments"."quantity_after" - "inventory_adjustments"."quantity_before")
);
--> statement-breakpoint
ALTER TABLE "carryovers" ADD CONSTRAINT "carryovers_partner_id_fkey" FOREIGN KEY ("partner_id") REFERENCES "public"."partners"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "carryovers" ADD CONSTRAINT "carryovers_from_unit_id_side_fkey" FOREIGN KEY ("from_unit_id","side") REFERENCES "public"."settlement_units"("id","side") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "carryovers" ADD CONSTRAINT "carryovers_to_unit_id_side_fkey" FOREIGN KEY ("to_unit_id","side") REFERENCES "public"."settlement_units"("id","side") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cash_allocations" ADD CONSTRAINT "cash_allocations_cash_entry_id_side_fkey" FOREIGN KEY ("cash_entry_id","side") REFERENCES "public"."cash_entries"("id","side") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cash_allocations" ADD CONSTRAINT "cash_allocations_settlement_unit_id_side_fkey" FOREIGN KEY ("settlement_unit_id","side") REFERENCES "public"."settlement_units"("id","side") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cash_entries" ADD CONSTRAINT "cash_entries_partner_id_fkey" FOREIGN KEY ("partner_id") REFERENCES "public"."partners"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cash_entries" ADD CONSTRAINT "cash_entries_replaces_entry_id_fkey" FOREIGN KEY ("replaces_entry_id") REFERENCES "public"."cash_entries"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cash_refund_allocations" ADD CONSTRAINT "cash_refund_allocations_source_entry_id_side_fkey" FOREIGN KEY ("source_entry_id","side") REFERENCES "public"."cash_entries"("id","side") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cash_refund_allocations" ADD CONSTRAINT "cash_refund_allocations_refund_entry_id_side_fkey" FOREIGN KEY ("refund_entry_id","side") REFERENCES "public"."cash_entries"("id","side") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "offset_generations" ADD CONSTRAINT "offset_generations_offset_id_fkey" FOREIGN KEY ("offset_id") REFERENCES "public"."offsets"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "offsets" ADD CONSTRAINT "offsets_partner_id_fkey" FOREIGN KEY ("partner_id") REFERENCES "public"."partners"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "offsets" ADD CONSTRAINT "offsets_receivable_unit_id_fkey" FOREIGN KEY ("receivable_unit_id") REFERENCES "public"."settlement_units"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "offsets" ADD CONSTRAINT "offsets_payable_unit_id_fkey" FOREIGN KEY ("payable_unit_id") REFERENCES "public"."settlement_units"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "settlement_adjustment_lines" ADD CONSTRAINT "settlement_adjustment_lines_unit_id_fkey" FOREIGN KEY ("unit_id") REFERENCES "public"."settlement_units"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "settlement_adjustment_lines" ADD CONSTRAINT "settlement_adjustment_lines_spec_id_fkey" FOREIGN KEY ("spec_id") REFERENCES "public"."specs"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "settlement_adjustment_lines" ADD CONSTRAINT "settlement_adjustment_lines_measure_unit_id_fkey" FOREIGN KEY ("measure_unit_id") REFERENCES "public"."units"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "settlement_adjustment_lines" ADD CONSTRAINT "settlement_adjustment_lines_tax_category_id_fkey" FOREIGN KEY ("tax_category_id") REFERENCES "public"."tax_categories"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "settlement_unit_versions" ADD CONSTRAINT "settlement_unit_versions_unit_id_fkey" FOREIGN KEY ("unit_id") REFERENCES "public"."settlement_units"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "settlement_units" ADD CONSTRAINT "settlement_units_partner_id_fkey" FOREIGN KEY ("partner_id") REFERENCES "public"."partners"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_document_versions" ADD CONSTRAINT "purchase_document_versions_document_id_fkey" FOREIGN KEY ("document_id") REFERENCES "public"."purchase_documents"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_documents" ADD CONSTRAINT "purchase_documents_partner_id_fkey" FOREIGN KEY ("partner_id") REFERENCES "public"."partners"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_documents" ADD CONSTRAINT "purchase_documents_settlement_unit_id_fkey" FOREIGN KEY ("settlement_unit_id") REFERENCES "public"."settlement_units"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_line_auxiliaries" ADD CONSTRAINT "purchase_line_auxiliaries_line_id_fkey" FOREIGN KEY ("line_id") REFERENCES "public"."purchase_lines"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_line_auxiliaries" ADD CONSTRAINT "purchase_line_auxiliaries_auxiliary_quantity_type_id_fkey" FOREIGN KEY ("auxiliary_quantity_type_id") REFERENCES "public"."auxiliary_quantity_types"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_lines" ADD CONSTRAINT "purchase_lines_document_id_fkey" FOREIGN KEY ("document_id") REFERENCES "public"."purchase_documents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_lines" ADD CONSTRAINT "purchase_lines_spec_id_fkey" FOREIGN KEY ("spec_id") REFERENCES "public"."specs"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_lines" ADD CONSTRAINT "purchase_lines_partner_id_fkey" FOREIGN KEY ("partner_id") REFERENCES "public"."partners"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_lines" ADD CONSTRAINT "purchase_lines_applied_unit_price_id_fkey" FOREIGN KEY ("applied_unit_price_id") REFERENCES "public"."unit_price_exceptions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_lines" ADD CONSTRAINT "purchase_lines_tax_category_id_fkey" FOREIGN KEY ("tax_category_id") REFERENCES "public"."tax_categories"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_document_versions" ADD CONSTRAINT "sales_document_versions_document_id_fkey" FOREIGN KEY ("document_id") REFERENCES "public"."sales_documents"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_documents" ADD CONSTRAINT "sales_documents_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "public"."partners"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_documents" ADD CONSTRAINT "sales_documents_settlement_unit_id_fkey" FOREIGN KEY ("settlement_unit_id") REFERENCES "public"."settlement_units"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_line_auxiliaries" ADD CONSTRAINT "sales_line_auxiliaries_line_id_fkey" FOREIGN KEY ("line_id") REFERENCES "public"."sales_lines"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_line_auxiliaries" ADD CONSTRAINT "sales_line_auxiliaries_auxiliary_quantity_type_id_fkey" FOREIGN KEY ("auxiliary_quantity_type_id") REFERENCES "public"."auxiliary_quantity_types"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_lines" ADD CONSTRAINT "sales_lines_document_id_fkey" FOREIGN KEY ("document_id") REFERENCES "public"."sales_documents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_lines" ADD CONSTRAINT "sales_lines_spec_id_fkey" FOREIGN KEY ("spec_id") REFERENCES "public"."specs"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_lines" ADD CONSTRAINT "sales_lines_source_partner_id_fkey" FOREIGN KEY ("source_partner_id") REFERENCES "public"."partners"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_lines" ADD CONSTRAINT "sales_lines_applied_unit_price_id_fkey" FOREIGN KEY ("applied_unit_price_id") REFERENCES "public"."unit_price_exceptions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_lines" ADD CONSTRAINT "sales_lines_tax_category_id_fkey" FOREIGN KEY ("tax_category_id") REFERENCES "public"."tax_categories"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_lines" ADD CONSTRAINT "sales_lines_surcharge_type_id_fkey" FOREIGN KEY ("surcharge_type_id") REFERENCES "public"."surcharge_types"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_adjustment_auxiliaries" ADD CONSTRAINT "inventory_adjustment_auxiliaries_adjustment_id_fkey" FOREIGN KEY ("adjustment_id") REFERENCES "public"."inventory_adjustments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_adjustment_auxiliaries" ADD CONSTRAINT "inventory_adjustment_auxiliaries_type_id_fkey" FOREIGN KEY ("auxiliary_quantity_type_id") REFERENCES "public"."auxiliary_quantity_types"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_adjustments" ADD CONSTRAINT "inventory_adjustments_spec_id_fkey" FOREIGN KEY ("spec_id") REFERENCES "public"."specs"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_adjustments" ADD CONSTRAINT "inventory_adjustments_partner_id_fkey" FOREIGN KEY ("partner_id") REFERENCES "public"."partners"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "carryovers_partner_id_idx" ON "carryovers" USING btree ("partner_id");--> statement-breakpoint
CREATE INDEX "carryovers_from_unit_id_idx" ON "carryovers" USING btree ("from_unit_id");--> statement-breakpoint
CREATE INDEX "carryovers_to_unit_id_idx" ON "carryovers" USING btree ("to_unit_id");--> statement-breakpoint
CREATE INDEX "cash_allocations_settlement_unit_id_idx" ON "cash_allocations" USING btree ("settlement_unit_id") WHERE NOT "cash_allocations"."cancelled";--> statement-breakpoint
CREATE INDEX "cash_allocations_cash_entry_id_idx" ON "cash_allocations" USING btree ("cash_entry_id") WHERE NOT "cash_allocations"."cancelled";--> statement-breakpoint
CREATE INDEX "cash_entries_partner_id_side_entry_date_idx" ON "cash_entries" USING btree ("partner_id","side","entry_date");--> statement-breakpoint
CREATE INDEX "cash_entries_created_at_idx" ON "cash_entries" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "cash_entries_replaces_entry_id_idx" ON "cash_entries" USING btree ("replaces_entry_id");--> statement-breakpoint
CREATE INDEX "cash_refund_allocations_source_entry_id_idx" ON "cash_refund_allocations" USING btree ("source_entry_id") WHERE NOT "cash_refund_allocations"."cancelled";--> statement-breakpoint
CREATE INDEX "cash_refund_allocations_refund_entry_id_idx" ON "cash_refund_allocations" USING btree ("refund_entry_id") WHERE NOT "cash_refund_allocations"."cancelled";--> statement-breakpoint
CREATE INDEX "offsets_partner_id_idx" ON "offsets" USING btree ("partner_id");--> statement-breakpoint
CREATE INDEX "offsets_receivable_unit_id_idx" ON "offsets" USING btree ("receivable_unit_id") WHERE NOT "offsets"."cancelled";--> statement-breakpoint
CREATE INDEX "offsets_payable_unit_id_idx" ON "offsets" USING btree ("payable_unit_id") WHERE NOT "offsets"."cancelled";--> statement-breakpoint
CREATE INDEX "settlement_adjustment_lines_spec_id_idx" ON "settlement_adjustment_lines" USING btree ("spec_id");--> statement-breakpoint
CREATE INDEX "settlement_adjustment_lines_measure_unit_id_idx" ON "settlement_adjustment_lines" USING btree ("measure_unit_id");--> statement-breakpoint
CREATE INDEX "settlement_adjustment_lines_tax_category_id_idx" ON "settlement_adjustment_lines" USING btree ("tax_category_id");--> statement-breakpoint
CREATE INDEX "settlement_units_side_issue_date_idx" ON "settlement_units" USING btree ("side","issue_date") WHERE "settlement_units"."voided_at" IS NULL;--> statement-breakpoint
CREATE INDEX "settlement_units_partner_id_side_idx" ON "settlement_units" USING btree ("partner_id","side");--> statement-breakpoint
CREATE INDEX "settlement_units_side_open_idx" ON "settlement_units" USING btree ("side") WHERE "settlement_units"."voided_at" IS NULL AND ("settlement_units"."cash_progress" <> 'paid' OR "settlement_units"."needs_settlement");--> statement-breakpoint
CREATE INDEX "purchase_documents_kind_purchase_date_idx" ON "purchase_documents" USING btree ("kind","purchase_date") WHERE "purchase_documents"."voided_at" IS NULL;--> statement-breakpoint
CREATE INDEX "purchase_documents_partner_id_purchase_date_idx" ON "purchase_documents" USING btree ("partner_id","purchase_date");--> statement-breakpoint
CREATE INDEX "purchase_documents_settlement_unit_id_idx" ON "purchase_documents" USING btree ("settlement_unit_id");--> statement-breakpoint
CREATE INDEX "purchase_documents_unsettled_idx" ON "purchase_documents" USING btree ("partner_id") WHERE "purchase_documents"."settlement_unit_id" IS NULL AND "purchase_documents"."voided_at" IS NULL AND "purchase_documents"."kind" = 'purchase';--> statement-breakpoint
CREATE INDEX "purchase_line_auxiliaries_auxiliary_quantity_type_id_idx" ON "purchase_line_auxiliaries" USING btree ("auxiliary_quantity_type_id");--> statement-breakpoint
CREATE INDEX "purchase_lines_spec_id_partner_id_idx" ON "purchase_lines" USING btree ("spec_id","partner_id");--> statement-breakpoint
CREATE INDEX "purchase_lines_partner_id_idx" ON "purchase_lines" USING btree ("partner_id");--> statement-breakpoint
CREATE INDEX "purchase_lines_applied_unit_price_id_idx" ON "purchase_lines" USING btree ("applied_unit_price_id");--> statement-breakpoint
CREATE INDEX "purchase_lines_tax_category_id_idx" ON "purchase_lines" USING btree ("tax_category_id");--> statement-breakpoint
CREATE INDEX "sales_documents_sales_date_idx" ON "sales_documents" USING btree ("sales_date") WHERE "sales_documents"."voided_at" IS NULL;--> statement-breakpoint
CREATE INDEX "sales_documents_customer_id_sales_date_idx" ON "sales_documents" USING btree ("customer_id","sales_date");--> statement-breakpoint
CREATE INDEX "sales_documents_settlement_unit_id_idx" ON "sales_documents" USING btree ("settlement_unit_id");--> statement-breakpoint
CREATE INDEX "sales_documents_unshipped_idx" ON "sales_documents" USING btree ("sales_date") WHERE "sales_documents"."shipping_status" = 'pending' AND "sales_documents"."voided_at" IS NULL;--> statement-breakpoint
CREATE INDEX "sales_documents_unsettled_idx" ON "sales_documents" USING btree ("customer_id") WHERE "sales_documents"."settlement_unit_id" IS NULL AND "sales_documents"."voided_at" IS NULL;--> statement-breakpoint
CREATE INDEX "sales_line_auxiliaries_auxiliary_quantity_type_id_idx" ON "sales_line_auxiliaries" USING btree ("auxiliary_quantity_type_id");--> statement-breakpoint
CREATE INDEX "sales_lines_spec_id_source_partner_id_idx" ON "sales_lines" USING btree ("spec_id","source_partner_id");--> statement-breakpoint
CREATE INDEX "sales_lines_source_partner_id_idx" ON "sales_lines" USING btree ("source_partner_id");--> statement-breakpoint
CREATE INDEX "sales_lines_applied_unit_price_id_idx" ON "sales_lines" USING btree ("applied_unit_price_id");--> statement-breakpoint
CREATE INDEX "sales_lines_tax_category_id_idx" ON "sales_lines" USING btree ("tax_category_id");--> statement-breakpoint
CREATE INDEX "sales_lines_surcharge_type_id_idx" ON "sales_lines" USING btree ("surcharge_type_id");--> statement-breakpoint
CREATE INDEX "inventory_adjustment_auxiliaries_auxiliary_quantity_type_id_idx" ON "inventory_adjustment_auxiliaries" USING btree ("auxiliary_quantity_type_id");--> statement-breakpoint
CREATE INDEX "inventory_adjustments_spec_id_partner_id_idx" ON "inventory_adjustments" USING btree ("spec_id","partner_id");--> statement-breakpoint
CREATE INDEX "inventory_adjustments_partner_id_idx" ON "inventory_adjustments" USING btree ("partner_id");--> statement-breakpoint
CREATE INDEX "inventory_adjustments_occurred_at_idx" ON "inventory_adjustments" USING btree ("occurred_at");