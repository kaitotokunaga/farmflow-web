// 責務: 帳票のページ（請求書・支払明細書）の包み。(app) の枠（サイドバー）の外で、下見の背景だけを持つ。ログインの確かめは各ページの 1 行目
export default function PrintLayout({ children }: LayoutProps<"/">) {
  return <div className="block flex-1 bg-muted print:bg-transparent">{children}</div>;
}
