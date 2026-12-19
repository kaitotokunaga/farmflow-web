"use client";

// 責務: サイドバーのメニュー（shadcn dashboard-01）。今の画面の項目を選択中にする。子を持つ項目（設定）は子を並べる
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  BanknoteIcon,
  ClipboardListIcon,
  HandCoinsIcon,
  HouseIcon,
  Settings2Icon,
  ShoppingCartIcon,
  UsersIcon,
  WarehouseIcon,
  type LucideIcon,
} from "lucide-react";

import {
  SidebarGroup,
  SidebarGroupContent,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSub,
  SidebarMenuSubButton,
  SidebarMenuSubItem,
} from "@/components/ui/sidebar";

export type NavIcon = "home" | "purchase" | "orders" | "sales" | "inventory" | "money" | "partners" | "settings";
export type NavChild = { href: string; label: string; /** 件数（下書きの未完了など）。0 は出さない */ count?: number };
export type NavItem = {
  href?: string;
  label: string;
  icon: NavIcon;
  children?: NavChild[];
  /** 件数（開いている受注など）。0 は出さない */
  count?: number;
};

// アイコンはクライアント側で引く（Server Component からコンポーネントを props で渡せないため）
const ICONS: Record<NavIcon, LucideIcon> = {
  home: HouseIcon,
  purchase: ShoppingCartIcon,
  orders: ClipboardListIcon,
  sales: HandCoinsIcon,
  inventory: WarehouseIcon,
  money: BanknoteIcon,
  partners: UsersIcon,
  settings: Settings2Icon,
};

/** 今のパスに合う項目か。ホームは完全一致、ほかは配下も含める */
export function isActive(href: string, pathname: string): boolean {
  return href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(`${href}/`);
}

/** 今の画面の名前（子が合えば子の名前） */
export function activeLabel(items: readonly NavItem[], pathname: string): string {
  for (const item of items) {
    const child = item.children?.find((c) => isActive(c.href, pathname));
    if (child) return child.label;
    if (item.href && isActive(item.href, pathname)) return item.label;
  }
  return "";
}

export function NavMain({ items }: { items: readonly NavItem[] }) {
  const pathname = usePathname();
  return (
    <SidebarGroup>
      <SidebarGroupContent>
        <SidebarMenu>
          {items.map((item) => {
            const Icon = ICONS[item.icon];
            const content = (
              <>
                <Icon />
                <span>{item.label}</span>
                {!!item.count && (
                  <span className="ml-auto text-xs text-muted-foreground tabular-nums">{item.count}</span>
                )}
              </>
            );
            return (
              <SidebarMenuItem key={item.label}>
                {item.href ? (
                  <SidebarMenuButton
                    tooltip={item.label}
                    isActive={isActive(item.href, pathname)}
                    render={<Link href={item.href} />}
                  >
                    {content}
                  </SidebarMenuButton>
                ) : (
                  <SidebarMenuButton tooltip={item.label}>{content}</SidebarMenuButton>
                )}
                {item.children && (
                  <SidebarMenuSub>
                    {item.children.map((child) => (
                      <SidebarMenuSubItem key={child.href}>
                        <SidebarMenuSubButton
                          isActive={isActive(child.href, pathname)}
                          render={<Link href={child.href} />}
                        >
                          <span>{child.label}</span>
                          {!!child.count && (
                            <span className="ml-auto text-xs text-muted-foreground tabular-nums">{child.count}</span>
                          )}
                        </SidebarMenuSubButton>
                      </SidebarMenuSubItem>
                    ))}
                  </SidebarMenuSub>
                )}
              </SidebarMenuItem>
            );
          })}
        </SidebarMenu>
      </SidebarGroupContent>
    </SidebarGroup>
  );
}
