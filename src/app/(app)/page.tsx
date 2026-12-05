// 責務: ホーム（やること）。中身はダッシュボードの機能で WinUI 版の項目で埋める（見本のデータは出さない）
import { requireUser } from "@/platform/auth/require-user";

export default async function HomePage() {
  await requireUser();
  return <p className="text-sm text-muted-foreground">ホームの中身は、ダッシュボードの機能で作ります。</p>;
}
