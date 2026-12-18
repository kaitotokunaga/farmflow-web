// 責務: 帳票のページ（請求書・支払明細書）の包み。(app) の枠（サイドバー）の外で、下見の背景と紙の大きさ（@page）を持つ。ログインの確かめは各ページの 1 行目

// 紙は A4、余白は 48 DIP。globals.css に置くと全画面の印刷に効くので、帳票のページだけに差し込む（文字列は定数だけ）
const PAGE_CSS = "@page { size: A4; margin: 12.7mm }";

export default function PrintLayout({ children }: LayoutProps<"/">) {
  return (
    <div className="block flex-1 bg-muted print:bg-transparent">
      <style>{PAGE_CSS}</style>
      {children}
    </div>
  );
}
