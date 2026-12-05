"use client";

// 責務: ログイン後の左サイドバー（shadcn dashboard-01）。メニューと利用者は呼び出し側（app の layout）が渡す
import * as React from "react";
import Link from "next/link";
import { SproutIcon } from "lucide-react";

import { NavMain, type NavItem } from "@/components/nav-main";
import { NavUser } from "@/components/nav-user";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from "@/components/ui/sidebar";

export function AppSidebar({
  items,
  email,
  signOut,
  ...props
}: React.ComponentProps<typeof Sidebar> & {
  items: readonly NavItem[];
  email: string;
  signOut: () => Promise<void>;
}) {
  return (
    <Sidebar collapsible="offcanvas" {...props}>
      <SidebarHeader>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton className="data-[slot=sidebar-menu-button]:p-1.5!" render={<Link href="/" />}>
              <SproutIcon className="size-5!" />
              <span className="text-base font-semibold">FarmFlow</span>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarHeader>
      <SidebarContent>
        <NavMain items={items} />
      </SidebarContent>
      <SidebarFooter>
        <NavUser email={email} signOut={signOut} />
      </SidebarFooter>
    </Sidebar>
  );
}
