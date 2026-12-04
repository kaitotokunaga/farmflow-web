// 責務: ログイン後の画面で想定外の失敗が起きたときの表示（DB に繋がらないなど）。スタックは出さない
"use client";

import { Button } from "@/components/ui/button";

// retry はサーバーからデータを取り直す（reset は取り直さないので、DB が戻っても回復しない）
export default function AppError({ retry }: { error: Error & { digest?: string }; retry: () => void }) {
  return (
    <div role="alert" className="flex flex-col items-start gap-4">
      <p>データを読み込めませんでした。時間をおいて再読み込みしてください。</p>
      <Button type="button" onClick={retry}>
        再読み込み
      </Button>
    </div>
  );
}
