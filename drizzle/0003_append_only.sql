-- guard_append_only の修正。cancelled 列が無い表（版・世代）では OLD.cancelled が「列が無い」エラーになり、拒む理由が読めない。jsonb 経由で見る
CREATE OR REPLACE FUNCTION guard_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  skip text[] := ARRAY['cancelled', 'cancelled_at', 'cancelled_by'];
BEGIN
  IF TG_OP = 'UPDATE'
     AND to_jsonb(OLD) ? 'cancelled'
     AND NOT (to_jsonb(OLD)->>'cancelled')::boolean AND (to_jsonb(NEW)->>'cancelled')::boolean
     AND (to_jsonb(NEW) - skip) = (to_jsonb(OLD) - skip) THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION '% on % is not allowed (append-only)', TG_OP, TG_TABLE_NAME USING ERRCODE = 'integrity_constraint_violation';
END
$$;
--> statement-breakpoint
-- 取引の表のトリガーと権限（設計 §3.5・§3.7）。関数は 0001 で作ってある
-- 監査列（updated_*）を持つ根
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['purchase_documents','sales_documents','settlement_units','inventory_adjustments']
  LOOP
    EXECUTE format('CREATE TRIGGER set_audit BEFORE INSERT OR UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION set_audit()', t);
  END LOOP;
END
$$;
--> statement-breakpoint
-- created_by だけを持つ追記の表
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['purchase_document_versions','sales_document_versions','settlement_unit_versions','cash_entries','cash_allocations','cash_refund_allocations','offsets','offset_generations','carryovers']
  LOOP
    EXECUTE format('CREATE TRIGGER set_created_by BEFORE INSERT ON %I FOR EACH ROW EXECUTE FUNCTION set_created_by()', t);
  END LOOP;
END
$$;
--> statement-breakpoint
-- 取消マークの表（false → true の取消だけ通す）と、版・世代の表（UPDATE も DELETE も拒む）
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['cash_entries','cash_allocations','cash_refund_allocations','offsets','carryovers','purchase_document_versions','sales_document_versions','settlement_unit_versions','offset_generations']
  LOOP
    EXECUTE format('CREATE TRIGGER guard_append_only BEFORE UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION guard_append_only()', t);
  END LOOP;
END
$$;
--> statement-breakpoint
-- 新しい表にも RLS を有効にして、anon・authenticated の権限を外す（ALTER DEFAULT PRIVILEGES は RLS を有効にしない）
DO $$
DECLARE t text;
BEGIN
  FOR t IN SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename NOT LIKE '\_\_drizzle%'
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON %I FROM anon, authenticated', t);
  END LOOP;
END
$$;
