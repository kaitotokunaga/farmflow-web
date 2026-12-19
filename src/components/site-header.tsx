"use client";

// 責務: 画面の上のヘッダ（shadcn dashboard-01）。サイドバーの開閉と、今の画面の名前と、どこからでも開ける［＋仕入］（クイック仕入）と［＋受注］
import Link from "next/link";
import { usePathname } from "next/navigation";
import { PlusIcon } from "lucide-react";

import { activeLabel, type NavItem } from "@/components/nav-main";
import { Button } from "@/components/ui/button";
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
        <h1 className="truncate text-base font-medium">{title}</h1>
        <div className="ml-auto flex shrink-0 gap-2">
          <Button size="sm" aria-label="＋仕入" render={<Link href="/purchases/quick" />}>
            <PlusIcon />
            仕入
          </Button>
          <Button size="sm" aria-label="＋受注" render={<Link href="/orders/new" />}>
            <PlusIcon />
            受注
          </Button>
        </div>
      </div>
    </header>
  );
}
