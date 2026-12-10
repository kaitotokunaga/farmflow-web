-- 0007 の新しい表に RLS と権限（0006 と同じ。監査列の無い表なのでトリガーは付けない）
ALTER TABLE sales_line_allocations ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON sales_line_allocations FROM anon, authenticated;
