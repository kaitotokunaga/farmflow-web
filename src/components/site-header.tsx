"use client";

// 責務: 画面の上のヘッダ（shadcn dashboard-01）。サイドバーの開閉と、今の画面の名前
import { usePathname } from "next/navigation";

import { activeLabel, type NavItem } from "@/components/nav-main";
import { Separator } from "@/components/ui/separator";
import { SidebarTrigger } from "@/components/ui/sidebar";

export function SiteHeader({ items }: { items: readonly NavItem[] }) {
  const pathname = usePathname();
  const title = activeLabel(items, pathname);
  return (
    <header className="flex h-(--header-height) shrink-0 items-center gap-2 border-b transition-[width,height] ease-linear group-has-data-[collapsible=icon]/sidebar-wrapper:h-(--header-height)">
      <div className="flex w-full items-center gap-1 px-4 lg:gap-2 lg:px-6">
        <SidebarTrigger className="-ml-1" />
        <Separator orientation="vertical" className="mx-2 h-4 data-vertical:self-auto" />
        <h1 className="text-base font-medium">{title}</h1>
      </div>
    </header>
  );
}
