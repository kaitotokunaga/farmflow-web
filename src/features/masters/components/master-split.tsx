// 責務: 設定のマスタ画面の 2 列の枠（一覧＋新規／詳細）。WinUI 版の設定の 2・3 列目にあたる
import type { ReactNode } from "react";

export function MasterSplit({ list, children }: { list: ReactNode; children: ReactNode }) {
  return (
    <div className="flex flex-1 flex-col gap-4 md:flex-row md:gap-6">
      <section className="flex w-full shrink-0 flex-col gap-2 md:w-72">{list}</section>
      <section className="min-w-0 flex-1">{children}</section>
    </div>
  );
}
