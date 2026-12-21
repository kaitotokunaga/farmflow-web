// 責務: 業務データ一式のダンプ（.dump）を流して返す。POST だけ（履歴を書くので先読み・他サイトの GET で動かさない。設計 §4「入口」）
import { startDump } from "@/features/backup";
import { findUser } from "@/platform/auth/require-user";

export async function POST() {
  // ログイン画面へ送ると HTML が .dump として保存されうるので、送らずに 401（proxy の 307 との二重の守り）
  const user = await findUser();
  if (!user) return new Response(null, { status: 401 });

  const { fileName, historyId, body } = startDump({ userId: user.userId, now: new Date() });
  return new Response(body, {
    headers: {
      // 画面が保存を始めたら、この id で履歴を成功にする（actions.ts）
      "X-Backup-Id": historyId,
      "Content-Type": "application/json; charset=utf-8",
      "Content-Disposition": `attachment; filename="${fileName}"`,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
