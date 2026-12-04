// 責務: ホーム（やること）。中身は P2 設計 §5.2 の計画で作る
import { requireUser } from "@/app/_auth/require-user";

export default async function HomePage() {
  await requireUser();
  return <h1 className="text-xl font-bold">ホーム</h1>;
}
