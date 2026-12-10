# 018 CI で結合テストを回す・テストに責務コメントは要らない・小さな見送り

状態: 採用（2026-12-10）。F-007・F-008・F-012・F-026 を閉じる

## 決定（依頼者 2026-12-10、提案者の推奨）

- **F-007**: CI に Postgres 17 を立て、`pnpm test:integration` を回す（globalSetup が `drizzle/` を migrate して種をまく）。E2E は Supabase Auth が要るので手元だけ
  - 退けた案: CI に載せず手元の verify だけ（流し忘れに気づけない）
- **F-008**: `eslint-config-prettier` は入れない。lint と整形の衝突が出たら考え直す
- **F-012**: 数値の入力の末尾の符号（`"12.-"`）は受けないまま。打つ人がいないうえ、入力エラーになるだけで違う値は残らない
- **F-026**: テストのファイルには責務コメント（G1）を要らないとする。対象と同じ名前で分かる

## 結果

- `.github/workflows/ci.yml` に Postgres の service と結合テストを足した
- `docs/conventions/README.md` の G1 にテストを除くと書いた
