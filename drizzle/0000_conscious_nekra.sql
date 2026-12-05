CREATE TYPE "public"."adjustment_reason" AS ENUM('stocktake', 'discard', 'weight_change', 'other');--> statement-breakpoint
CREATE TYPE "public"."adjustment_sign" AS ENUM('add', 'subtract');--> statement-breakpoint
CREATE TYPE "public"."backup_status" AS ENUM('succeeded', 'failed');--> statement-breakpoint
CREATE TYPE "public"."cash_progress" AS ENUM('unpaid', 'partial', 'paid');--> statement-breakpoint
CREATE TYPE "public"."delivery_status" AS ENUM('undelivered', 'delivered', 'needs_redelivery');--> statement-breakpoint
CREATE TYPE "public"."number_scope" AS ENUM('purchase', 'harvest', 'sales', 'invoice', 'payment');--> statement-breakpoint
CREATE TYPE "public"."presence_target" AS ENUM('purchase', 'sales', 'settlement_unit', 'company', 'partner', 'item_category', 'item', 'unit', 'tax_category', 'tax_rate', 'rounding');--> statement-breakpoint
CREATE TYPE "public"."pricing_mode" AS ENUM('standard', 'weight_settlement');--> statement-breakpoint
CREATE TYPE "public"."purchase_kind" AS ENUM('purchase', 'harvest');--> statement-breakpoint
CREATE TYPE "public"."rounding_method" AS ENUM('floor', 'ceiling', 'round_half_up');--> statement-breakpoint
CREATE TYPE "public"."rounding_target" AS ENUM('payable', 'receivable');--> statement-breakpoint
CREATE TYPE "public"."seal_choice" AS ENUM('round', 'square', 'none');--> statement-breakpoint
CREATE TYPE "public"."settlement_side" AS ENUM('receivable', 'payable');--> statement-breakpoint
CREATE TYPE "public"."shipping_status" AS ENUM('pending', 'shipped');--> statement-breakpoint
CREATE TYPE "public"."unit_price_tax_mode" AS ENUM('exclusive', 'inclusive');--> statement-breakpoint
CREATE TYPE "public"."version_change" AS ENUM('created', 'updated', 'voided', 'reclosed', 'print_layout_updated');--> statement-breakpoint
CREATE TABLE "auxiliary_quantity_types" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"item_category_id" uuid NOT NULL,
	"name" text NOT NULL,
	"unit_id" uuid NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"memo" text,
	"is_suspended" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid
);
--> statement-breakpoint
CREATE TABLE "company_profile" (
	"singleton" boolean PRIMARY KEY DEFAULT true NOT NULL,
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"organization_name" text DEFAULT '' NOT NULL,
	"postal_code" text,
	"address" text,
	"phone" text,
	"representative_name" text,
	"has_invoice_registration" boolean DEFAULT false NOT NULL,
	"invoice_registration_number" text,
	"invoice_effective_from" date,
	"bank_name" text,
	"bank_branch_name" text,
	"bank_account_type" text,
	"bank_account_number" text,
	"bank_account_holder" text,
	"round_seal_path" text,
	"round_seal_size_mm" numeric(6, 2),
	"square_seal_path" text,
	"square_seal_size_mm" numeric(6, 2),
	"logo_path" text,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	CONSTRAINT "company_profile_id_key" UNIQUE("id"),
	CONSTRAINT "company_profile_singleton_check" CHECK ("company_profile"."singleton")
);
--> statement-breakpoint
CREATE TABLE "consumption_tax_rates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tax_category_id" uuid NOT NULL,
	"rate_percent" numeric(5, 2) NOT NULL,
	"effective_from" date NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	CONSTRAINT "consumption_tax_rates_tax_category_id_effective_from_key" UNIQUE("tax_category_id","effective_from"),
	CONSTRAINT "consumption_tax_rates_rate_percent_check" CHECK ("consumption_tax_rates"."rate_percent" >= 0 AND "consumption_tax_rates"."rate_percent" < 100)
);
--> statement-breakpoint
CREATE TABLE "item_categories" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"default_tax_category_id" uuid NOT NULL,
	"pricing_mode" "pricing_mode" DEFAULT 'standard' NOT NULL,
	"tracks_inventory" boolean DEFAULT false NOT NULL,
	"split_inventory_by_supplier" boolean DEFAULT false NOT NULL,
	"requires_strict_inbound_quantity" boolean DEFAULT false NOT NULL,
	"allows_surcharge" boolean DEFAULT false NOT NULL,
	"allows_auxiliary_quantity" boolean DEFAULT false NOT NULL,
	"allows_own_harvest" boolean DEFAULT false NOT NULL,
	"allows_settlement_adjustment" boolean DEFAULT false NOT NULL,
	"uses_specs" boolean DEFAULT false NOT NULL,
	"print_spec_on_documents" boolean DEFAULT false NOT NULL,
	"memo" text,
	"is_suspended" boolean DEFAULT false NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	CONSTRAINT "item_categories_name_key" UNIQUE("name"),
	CONSTRAINT "item_categories_split_inventory_check" CHECK (NOT "item_categories"."split_inventory_by_supplier" OR "item_categories"."tracks_inventory"),
	CONSTRAINT "item_categories_strict_inbound_check" CHECK (NOT "item_categories"."requires_strict_inbound_quantity" OR ("item_categories"."tracks_inventory" AND "item_categories"."pricing_mode" = 'weight_settlement')),
	CONSTRAINT "item_categories_settlement_adjustment_check" CHECK (NOT "item_categories"."allows_settlement_adjustment" OR ("item_categories"."pricing_mode" = 'standard' AND NOT "item_categories"."tracks_inventory" AND NOT "item_categories"."split_inventory_by_supplier" AND NOT "item_categories"."requires_strict_inbound_quantity" AND NOT "item_categories"."allows_surcharge" AND NOT "item_categories"."allows_auxiliary_quantity" AND NOT "item_categories"."allows_own_harvest" AND NOT "item_categories"."uses_specs" AND NOT "item_categories"."print_spec_on_documents"))
);
--> statement-breakpoint
CREATE TABLE "items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"category_id" uuid NOT NULL,
	"name" text NOT NULL,
	"unit_id" uuid NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"memo" text,
	"is_suspended" boolean DEFAULT false NOT NULL,
	"stock_low" numeric(18, 4),
	"stock_max" numeric(18, 4),
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	CONSTRAINT "items_stock_threshold_check" CHECK (("items"."stock_low" IS NULL) = ("items"."stock_max" IS NULL) AND ("items"."stock_low" IS NULL OR "items"."stock_low" <= "items"."stock_max"))
);
--> statement-breakpoint
CREATE TABLE "partners" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"is_supplier" boolean DEFAULT false NOT NULL,
	"is_customer" boolean DEFAULT false NOT NULL,
	"is_system_company" boolean DEFAULT false NOT NULL,
	"phone" text,
	"postal_code" text,
	"address" text,
	"memo" text,
	"has_invoice_registration" boolean DEFAULT false NOT NULL,
	"invoice_registration_number" text,
	"invoice_effective_from" date,
	"is_suspended" boolean DEFAULT false NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	CONSTRAINT "partners_role_check" CHECK ("partners"."is_supplier" OR "partners"."is_customer" OR "partners"."is_system_company"),
	CONSTRAINT "partners_invoice_registration_check" CHECK (NOT "partners"."has_invoice_registration" OR ("partners"."invoice_registration_number" IS NOT NULL AND "partners"."invoice_registration_number" ~ '^T[0-9]{13}$' AND "partners"."invoice_effective_from" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "rounding_rules" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"target" "rounding_target" NOT NULL,
	"method" "rounding_method" NOT NULL,
	"effective_from" date NOT NULL,
	"memo" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	CONSTRAINT "rounding_rules_target_effective_from_key" UNIQUE("target","effective_from")
);
--> statement-breakpoint
CREATE TABLE "specs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"item_id" uuid NOT NULL,
	"name" text NOT NULL,
	"is_base" boolean DEFAULT false NOT NULL,
	"purchase_unit_price" integer NOT NULL,
	"sales_unit_price" integer NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"memo" text,
	"is_suspended" boolean DEFAULT false NOT NULL,
	"stock_low" numeric(18, 4),
	"stock_max" numeric(18, 4),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	CONSTRAINT "specs_item_id_name_key" UNIQUE("item_id","name"),
	CONSTRAINT "specs_stock_threshold_check" CHECK (("specs"."stock_low" IS NULL) = ("specs"."stock_max" IS NULL) AND ("specs"."stock_low" IS NULL OR "specs"."stock_low" <= "specs"."stock_max"))
);
--> statement-breakpoint
CREATE TABLE "surcharge_types" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"item_category_id" uuid NOT NULL,
	"name" text NOT NULL,
	"surcharge_unit_price" integer NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"memo" text,
	"is_suspended" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid
);
--> statement-breakpoint
CREATE TABLE "tax_categories" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"is_zero_rate" boolean DEFAULT false NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"is_suspended" boolean DEFAULT false NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	CONSTRAINT "tax_categories_name_key" UNIQUE("name")
);
--> statement-breakpoint
CREATE TABLE "unit_price_exceptions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"partner_id" uuid NOT NULL,
	"spec_id" uuid NOT NULL,
	"effective_from" date NOT NULL,
	"purchase_unit_price" integer NOT NULL,
	"sales_unit_price" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	CONSTRAINT "unit_price_exceptions_partner_id_spec_id_effective_from_key" UNIQUE("partner_id","spec_id","effective_from")
);
--> statement-breakpoint
CREATE TABLE "units" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"memo" text,
	"is_suspended" boolean DEFAULT false NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	CONSTRAINT "units_name_key" UNIQUE("name")
);
--> statement-breakpoint
CREATE TABLE "backup_history" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	"finished_at" timestamp with time zone,
	"status" "backup_status" NOT NULL,
	"file_name" text,
	"error_message" text,
	"schema_version" text NOT NULL,
	"created_by" uuid
);
--> statement-breakpoint
CREATE TABLE "edit_presences" (
	"target_type" "presence_target" NOT NULL,
	"target_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"last_heartbeat_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "edit_presences_pkey" PRIMARY KEY("target_type","target_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "number_sequences" (
	"scope" "number_scope" NOT NULL,
	"period" text NOT NULL,
	"last_value" integer NOT NULL,
	CONSTRAINT "number_sequences_pkey" PRIMARY KEY("scope","period"),
	CONSTRAINT "number_sequences_period_check" CHECK ("number_sequences"."period" ~ '^[0-9]{6}$')
);
--> statement-breakpoint
ALTER TABLE "auxiliary_quantity_types" ADD CONSTRAINT "auxiliary_quantity_types_item_category_id_fkey" FOREIGN KEY ("item_category_id") REFERENCES "public"."item_categories"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "auxiliary_quantity_types" ADD CONSTRAINT "auxiliary_quantity_types_unit_id_fkey" FOREIGN KEY ("unit_id") REFERENCES "public"."units"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "consumption_tax_rates" ADD CONSTRAINT "consumption_tax_rates_tax_category_id_fkey" FOREIGN KEY ("tax_category_id") REFERENCES "public"."tax_categories"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "item_categories" ADD CONSTRAINT "item_categories_default_tax_category_id_fkey" FOREIGN KEY ("default_tax_category_id") REFERENCES "public"."tax_categories"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "items" ADD CONSTRAINT "items_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "public"."item_categories"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "items" ADD CONSTRAINT "items_unit_id_fkey" FOREIGN KEY ("unit_id") REFERENCES "public"."units"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "specs" ADD CONSTRAINT "specs_item_id_fkey" FOREIGN KEY ("item_id") REFERENCES "public"."items"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "surcharge_types" ADD CONSTRAINT "surcharge_types_item_category_id_fkey" FOREIGN KEY ("item_category_id") REFERENCES "public"."item_categories"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "unit_price_exceptions" ADD CONSTRAINT "unit_price_exceptions_partner_id_fkey" FOREIGN KEY ("partner_id") REFERENCES "public"."partners"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "unit_price_exceptions" ADD CONSTRAINT "unit_price_exceptions_spec_id_fkey" FOREIGN KEY ("spec_id") REFERENCES "public"."specs"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "auxiliary_quantity_types_item_category_id_sort_order_idx" ON "auxiliary_quantity_types" USING btree ("item_category_id","sort_order");--> statement-breakpoint
CREATE INDEX "auxiliary_quantity_types_unit_id_idx" ON "auxiliary_quantity_types" USING btree ("unit_id");--> statement-breakpoint
CREATE INDEX "item_categories_default_tax_category_id_idx" ON "item_categories" USING btree ("default_tax_category_id");--> statement-breakpoint
CREATE INDEX "items_category_id_sort_order_idx" ON "items" USING btree ("category_id","sort_order");--> statement-breakpoint
CREATE INDEX "items_unit_id_idx" ON "items" USING btree ("unit_id");--> statement-breakpoint
CREATE UNIQUE INDEX "partners_is_system_company_key" ON "partners" USING btree ("is_system_company") WHERE "partners"."is_system_company";--> statement-breakpoint
CREATE INDEX "partners_name_idx" ON "partners" USING btree ("name");--> statement-breakpoint
CREATE UNIQUE INDEX "specs_item_id_is_base_key" ON "specs" USING btree ("item_id") WHERE "specs"."is_base";--> statement-breakpoint
CREATE INDEX "surcharge_types_item_category_id_sort_order_idx" ON "surcharge_types" USING btree ("item_category_id","sort_order");--> statement-breakpoint
CREATE INDEX "unit_price_exceptions_spec_id_idx" ON "unit_price_exceptions" USING btree ("spec_id");--> statement-breakpoint
CREATE INDEX "backup_history_started_at_idx" ON "backup_history" USING btree ("started_at");--> statement-breakpoint
CREATE INDEX "edit_presences_last_heartbeat_at_idx" ON "edit_presences" USING btree ("last_heartbeat_at");