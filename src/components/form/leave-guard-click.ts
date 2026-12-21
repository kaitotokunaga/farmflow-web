// 責務: 直しかけのときに止めるリンクのクリックかを決める（F-050）。止めるなら行き先のパス＋クエリ、止めないなら null

type ClickLike = { button: number; metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; altKey: boolean };
type AnchorLike = { href: string; target: string; download: boolean };

export function shouldGuardClick(e: ClickLike, a: AnchorLike, current: string): string | null {
  // 修飾キーつき・新しいタブ・保存は今の画面が残るので止めない
  if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return null;
  if ((a.target !== "" && a.target !== "_self") || a.download) return null;
  const here = new URL(current);
  const to = new URL(a.href, here);
  if (to.origin !== here.origin) return null;
  const dest = to.pathname + to.search;
  // # だけ違う移動は画面を離れない
  return dest === here.pathname + here.search ? null : dest;
}
