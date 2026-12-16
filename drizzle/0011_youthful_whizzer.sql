DROP VIEW "public"."offset_amounts";--> statement-breakpoint
ALTER TABLE "offset_generations" ADD COLUMN "offset_date" date NOT NULL;--> statement-breakpoint
ALTER TABLE "offset_generations" ADD COLUMN "memo" text;--> statement-breakpoint
CREATE UNIQUE INDEX "carryovers_live_from_key" ON "carryovers" USING btree ("from_unit_id") WHERE NOT "carryovers"."cancelled";--> statement-breakpoint
CREATE UNIQUE INDEX "offsets_live_pair_key" ON "offsets" USING btree ("receivable_unit_id","payable_unit_id") WHERE NOT "offsets"."cancelled";--> statement-breakpoint
CREATE VIEW "public"."offset_amounts" WITH (security_invoker = true) AS (
SELECT DISTINCT ON (offset_id) offset_id, generation, amount, memo, offset_date
FROM offset_generations
ORDER BY offset_id, generation DESC);