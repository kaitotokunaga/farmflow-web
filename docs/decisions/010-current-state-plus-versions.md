# 010 版の持ち方は今の状態＋追記するスナップショット

状態: 採用（2026-12-05）。設計 `docs/superpowers/specs/2026-12-05-data-model-redesign-design.md` §2・§3.7〜3.9

## 背景

旧は改訂のたびに明細ごと行をコピーし、`is_latest` で最新を探していた。新しいスキーマで版の持ち方を選び直す（依頼者が案 A を選んだ）。

## 検討した案

- A 今の状態＋追記スナップショット（採用）: 伝票は今の状態の表に置き、`version` で楽観ロックする。保存のたびに JSON の版の行を足す。請求／支払は締めた時点の印字内容を自分の版に凍結する
- B 論理行＋リビジョン行（今のまま）: 読む処理が毎回 `is_latest` で絞る必要がある。明細の ID が版ごとに変わり、印刷調整からの参照が切れる
- C イベントソーシング: この規模には仕組みが重い。過去の版を見る画面も今は要らない

## 決定

- 取消（§3.7）: 伝票・請求／支払は `voided_at`。入出金などのイベントは `cancelled` ＋ `cancelled_at`／`cancelled_by`。取消マークは false から true への UPDATE だけを通し、版の表は UPDATE・DELETE をすべて拒む（トリガー `guard_append_only()`）
- 楽観ロック（§3.8）: 集約の根は `version` を持ち、`UPDATE … WHERE version = $expected` で上げる。0 行なら conflict。計算で出る値だけの書き戻し（F-013）は version を上げず版も足さない
- スナップショット（§3.9）: `<集約>_versions (…, version, change, snapshot jsonb, …)`、`unique(親, version)`。中身はその版の今の状態を入れ子にしたもので、ルートに `format` を持つ。保存と同じトランザクションで 1 行足す
