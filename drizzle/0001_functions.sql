-- ロールが無い手元の Postgres でも REVOKE できるよう、Supabase のロールが無ければ作る
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
END
$$;
--> statement-breakpoint
-- 監査列を入れる。操作した人は runInTransaction が set_config('app.user_id', …, true) で渡す。移行で明示した created_by は残す
CREATE FUNCTION set_audit() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  uid uuid := nullif(current_setting('app.user_id', true), '')::uuid;
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.created_by := coalesce(NEW.created_by, uid);
  ELSE
    NEW.updated_at := now();
    NEW.updated_by := uid;
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
-- 追記だけの表の守り（設計 §3.7）。cancelled 列がある表は false→true の取消だけ通す。無い表は UPDATE も DELETE も拒む
CREATE FUNCTION guard_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  skip text[] := ARRAY['cancelled', 'cancelled_at', 'cancelled_by'];
BEGIN
  IF TG_OP = 'UPDATE'
     AND to_jsonb(OLD) ? 'cancelled'
     AND NOT OLD.cancelled AND NEW.cancelled
     AND (to_jsonb(NEW) - skip) = (to_jsonb(OLD) - skip) THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION '% on % is not allowed (append-only)', TG_OP, TG_TABLE_NAME USING ERRCODE = 'integrity_constraint_violation';
END
$$;
--> statement-breakpoint
-- 監査列を持つ全表にトリガー
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['partners','units','tax_categories','consumption_tax_rates','rounding_rules','item_categories','surcharge_types','auxiliary_quantity_types','items','specs','unit_price_exceptions','company_profile']
  LOOP
    EXECUTE format('CREATE TRIGGER set_audit BEFORE INSERT OR UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION set_audit()', t);
  END LOOP;
END
$$;
--> statement-breakpoint
-- updated_* を持たない表（backup_history）用。INSERT で created_by だけ入れる
CREATE FUNCTION set_created_by() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.created_by := coalesce(NEW.created_by, nullif(current_setting('app.user_id', true), '')::uuid);
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER set_created_by BEFORE INSERT ON backup_history FOR EACH ROW EXECUTE FUNCTION set_created_by();
--> statement-breakpoint
-- Supabase の API（anon・authenticated）からは何も触らせない。アクセスはサーバーの接続だけ（今の全表と今後の表）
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
--> statement-breakpoint
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM anon, authenticated;
--> statement-breakpoint
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM anon, authenticated;
--> statement-breakpoint
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON FUNCTIONS FROM anon, authenticated;
