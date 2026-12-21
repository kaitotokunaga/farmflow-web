"use client";

// 責務: 直しかけのまま画面を離れる前の確認（F-050）。枠の中のリンクのクリックを capture で止めて確認を出し、タブを閉じる・読み直すは beforeunload で止める
import { useRouter } from "next/navigation";
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";

import { ConfirmDialog } from "./confirm-dialog";
import { shouldGuardClick } from "./leave-guard-click";

/** 直しかけのフォームの印。空なら止めない */
const DirtyForms = createContext<Set<symbol> | null>(null);

export function LeaveGuardProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const [dirty] = useState(() => new Set<symbol>());
  const [target, setTarget] = useState<string | null>(null);

  useEffect(() => {
    function onClick(e: MouseEvent) {
      if (dirty.size === 0 || e.defaultPrevented) return;
      const a = e.target instanceof Element ? e.target.closest("a[href]") : null;
      if (!(a instanceof HTMLAnchorElement)) return;
      const dest = shouldGuardClick(
        e,
        { href: a.href, target: a.target, download: a.hasAttribute("download") },
        location.href,
      );
      if (dest === null) return;
      e.preventDefault();
      e.stopPropagation();
      setTarget(dest);
    }
    function onBeforeUnload(e: BeforeUnloadEvent) {
      if (dirty.size > 0) e.preventDefault();
    }
    document.addEventListener("click", onClick, true);
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => {
      document.removeEventListener("click", onClick, true);
      window.removeEventListener("beforeunload", onBeforeUnload);
    };
  }, [dirty]);

  return (
    <DirtyForms.Provider value={dirty}>
      {children}
      <ConfirmDialog
        open={target !== null}
        title="離脱の確認"
        fact="入力内容は保存されません。"
        prompt="この画面を離れますか？"
        confirmLabel="離れる"
        cancelLabel="編集を続ける"
        onConfirm={() => {
          dirty.clear();
          setTarget(null);
          router.push(target!);
        }}
        onCancel={() => setTarget(null)}
      />
    </DirtyForms.Provider>
  );
}

/** フォームが直しかけを知らせる。dirty が真の間だけ、離れる前に確認を出す */
export function useLeaveGuard(dirty: boolean): void {
  const forms = useContext(DirtyForms);
  useEffect(() => {
    if (!dirty || !forms) return;
    const mark = Symbol();
    forms.add(mark);
    return () => {
      forms.delete(mark);
    };
  }, [dirty, forms]);
}
