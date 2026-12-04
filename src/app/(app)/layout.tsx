// 責務: ログイン後の画面に共通の枠（ヘッダ・ナビ・ログアウト）。未ログインはログイン画面へ（A4）
import Link from "next/link";

import { requireUser } from "@/app/_auth/require-user";
import { Button } from "@/components/ui/button";

import { signOut } from "./actions";
import { NAV_ITEMS } from "./nav-items";

export default async function AppLayout({ children }: LayoutProps<"/">) {
  await requireUser();
  return (
    <>
      <header className="flex items-center gap-6 border-b px-6 py-3">
        <span className="font-bold">FarmFlow</span>
        <nav className="flex flex-1 gap-4">
          {NAV_ITEMS.map((item) => (
            <Link key={item.href} href={item.href} className="text-sm hover:underline">
              {item.label}
            </Link>
          ))}
        </nav>
        <form action={signOut}>
          <Button type="submit" variant="outline" size="sm">
            ログアウト
          </Button>
        </form>
      </header>
      <main className="flex-1 p-6">{children}</main>
    </>
  );
}
