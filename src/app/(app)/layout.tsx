// 責務: ログイン後の画面に共通の枠（shadcn dashboard-01 のサイドバーとヘッダ）。未ログインはログイン画面へ（A4）
import type { CSSProperties } from "react";

import { AppSidebar } from "@/components/app-sidebar";
import { LeaveGuardProvider } from "@/components/form/leave-guard";
import { SiteHeader } from "@/components/site-header";
import { SidebarInset, SidebarProvider } from "@/components/ui/sidebar";
import { countOpenPurchaseDrafts, listPurchaseCategories } from "@/features/purchases";
import { countOpenOrders } from "@/features/sales";
import { requireUser } from "@/platform/auth/require-user";

import { signOut } from "./actions";
import { buildNavItems } from "./nav-items";

export default async function AppLayout({ children }: LayoutProps<"/">) {
  const { email } = await requireUser();
  const [categories, openDrafts, openOrders] = await Promise.all([
    listPurchaseCategories(),
    countOpenPurchaseDrafts(),
    countOpenOrders(),
  ]);
  const navItems = buildNavItems(categories, openDrafts, openOrders);
  return (
    <LeaveGuardProvider>
      <SidebarProvider
        style={
          {
            "--sidebar-width": "calc(var(--spacing) * 72)",
            "--header-height": "calc(var(--spacing) * 12)",
          } as CSSProperties
        }
      >
        <AppSidebar variant="inset" items={navItems} email={email} signOut={signOut} />
        <SidebarInset>
          <SiteHeader items={navItems} />
          <div className="@container/main flex flex-1 flex-col gap-4 p-4 md:gap-6 md:p-6">{children}</div>
        </SidebarInset>
      </SidebarProvider>
    </LeaveGuardProvider>
  );
}
