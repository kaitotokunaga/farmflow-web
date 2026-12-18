"use client";

// 責務: 帳票の下見の上の帯（［印刷］［閉じる］。印刷には出ない）と、ページ番号の差し込み。
//       紙の高さが 1 ページの内寸を超えるときだけ、各ページの下の中央に「{現ページ} / {総ページ数}」を出す（印刷 A 設計 §6.3・仮決定 5。Chromium 系だけが対応）
import { useEffect, useState } from "react";

import { Button } from "@/components/ui/button";

/** A4 の内寸の高さ 297 − 12.7 × 2 = 271.6mm を CSS の px（1/96 in）で */
const INNER_HEIGHT_PX = (271.6 * 96) / 25.4;
// 大きさは XAML の SettlementPrintPage（10 DIP = 7.5pt）でなく計画のとおり 10pt。下の余白の箱の下寄せ（XAML は下から 12 DIP）
const PAGE_NUMBER_CSS =
  '@page { @bottom-center { content: counter(page) " / " counter(pages); font-size: 10pt; vertical-align: bottom; padding-bottom: 3.18mm } }';

// URL を直接開いたタブでは window.close() が黙って無視されるので、戻れるなら戻る
const closeTab = () => (window.history.length > 1 ? window.history.back() : window.close());

export function PrintToolbar() {
  const [paged, setPaged] = useState<boolean | null>(null);
  useEffect(() => {
    let live = true;
    // 日本語のフォントが読み込まれてから測る（読み込み前は行の高さが違う）
    void document.fonts.ready.then(() => {
      const body = document.getElementById("print-sheet-body");
      if (live) setPaged(body !== null && body.getBoundingClientRect().height > INNER_HEIGHT_PX);
    });
    return () => {
      live = false;
    };
  }, []);

  return (
    <>
      <div
        role="toolbar"
        aria-label="帳票の操作"
        data-measured={paged !== null ? "" : undefined}
        className="sticky top-0 z-10 flex justify-end gap-2 border-b bg-background p-2 print:hidden"
      >
        <Button type="button" onClick={() => window.print()}>
          印刷
        </Button>
        <Button type="button" variant="outline" onClick={closeTab}>
          閉じる
        </Button>
      </div>
      {paged && <style data-page-number="">{PAGE_NUMBER_CSS}</style>}
    </>
  );
}
