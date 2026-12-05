# 011 shadcn の生成物は責務コメントと import 経路の規約から外す

状態: 採用（2026-12-05）。F-009 を閉じる

## 背景

`shadcn add` が置くファイルは、責務コメント（G1）が無く、`cn` を `src/lib/utils.ts` を通さずに import するなど、規約と合わない。dashboard-01 を入れて生成物が増えた（`src/components/` 直下・`src/hooks/`）。

## 検討した案

- A 生成物は G1 と import 経路の対象外とする（採用。依頼者が推奨どおりを選んだ）: shadcn の追加・更新をそのまま使える。規約に例外が 1 つ増える
- B 生成のたびに責務コメントと import を直す: 規約どおりだが、更新のたびに手直しが要る

## 決定

- 生成物: `src/components/ui/**`、`src/lib/utils.ts`、`src/hooks/**`、dashboard-01 の見本のまま置いた部品（`src/components/` 直下の `data-table`・`chart-area-interactive`・`section-cards`・`nav-documents`・`nav-secondary`）
- 生成物には G1（責務コメント）と `cn` の import 経路の規約を当てない
- lint（層の境界・React の規則）と整形は生成物にも当てる。通らないところは最小限に直す（例: `use-mobile.ts` を `useSyncExternalStore` に）
- 生成物を元に手で書いた部品（`app-sidebar`・`nav-main`・`nav-user`・`site-header`）は自分のコードとして規約をすべて当てる

## 結果

- `docs/conventions/README.md` の G1 に例外を書く
