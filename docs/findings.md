# 指摘台帳（未決定の指摘）

ベストプラクティスや規約と今の作りがずれている、という指摘のうち、**まだ依頼者が決めていないもの**を置く。決定権者は依頼者 1 人。エージェントの判断で変えず、ここに載せて依頼者に聞く。

業務仕様の未決はここではなく `../FarmFlow/docs/requirements/open-questions.md` に置く（ADR 001）。

## 流れ

1. **載せる**：気づいた人（エージェントを含む）が下の書式で足す。番号は `F-` ＋最大番号＋1（欠番を再利用しない）。状態は「未検討」
2. **話す**：依頼者と話し始めたら「検討中」にし、論点と案を書き足す
3. **決める**：`/harness:findings` で 1 件ずつ方針を決める（またはスキップ）。決めたら状態を「決定」にし、決めた方針を書き足す。規約・方針を変える決定（今後の書き方や作りを縛るもの）は ADR にも書く。不具合の直しには ADR を書かない
4. **直して閉じる**：決めた方針で直し、項目を「クローズ済み」の表に移す（ADR があればリンク）。すぐ直さない規約の違反は `docs/conventions/README.md` の「移行中」に載せる

- エージェントは、ここにある指摘の方針を自分で決めて実装しない。関係する作業では今の作りに合わせ、台帳の番号を伝える
- レビューで出たが、その場で直さないと決めた指摘（後回しの細かい指摘など）も、忘れないようにここに載せる
- **仮決定**：`/harness:run` の自走中に、止まらずに推奨案で進めたもの。「案」に、採った案・なぜその案か・他の案を書く。`/harness:run` が止まったときに 1 つずつ本決定する（採用 → ADR、変える → 直すタスク）

## 書式

### F-NNN 題
- 状態: 未検討 / 検討中 / 仮決定 / 決定
- 起票: YYYY-MM-DD
- 今: 今の作り（ファイルや例）
- ずれ: ベストプラクティス・規約と、どうずれているか（出典があれば）
- 案: A …（良い点 / 手間）、B …
- 決めるのに要ること: 確かめること・聞くこと

## 未決定の指摘

### F-017 本番に近いデータでの切替のリハーサル
- 状態: 後回し（最終段階。Supabase への接続とデータ移行は、手元の docker で DB とアプリが動くのを確かめた後。依頼者 2026-12-05）
- 起票: 2026-12-05
- 今: 手元の WinUI の DB は種まきの分しか無く（取引先・伝票・請求／支払が 0 件）、手元のリハーサル（docs/runbooks/cutover.md）は流れが通ることしか示していない。明細・版・清算・充当の移し替えと照合は、代表データ（src/migration/fixtures/legacy-sample.ts）の結合テストだけで確かめた
- ずれ: 設計 §7 段 0 は「本番のダンプで 3〜5 を通し、時間を測る」
- 案: A 依頼者が本番のダンプを手元に取り、手元の docker で手順書のとおり流す（本番に書かない / ダンプの扱いに注意）、B 新しいプロジェクトで段 0 として流す
- 最終レビューの推奨: B。`prepareLegacy` は本物の Supabase（`public` の所有者が `pg_database_owner`、既定の権限とイベントトリガーがある）で流したことが無く、手元の docker では確かめられない
- Supabase のリハーサルで確かめること: 作り直した `public` は Supabase の既定の権限（`service_role` など）を持たず、所有者は接続したユーザーになる。アプリが `postgres` で Hyperdrive 経由なら問題ないが、Storage やサーバーの処理が `service_role` でテーブルを読む・書くなら権限を足す必要がある。最初に `service_role` を使うときに直す
- 決めるのに要ること: ダンプをどこで扱うか。止まったとき（移す前の確認の blocking・照合のずれ）の結果を見て、下の F-018 を決める

### F-018 リハーサルで止まりうる旧データの扱い
- 状態: 後回し（最終段階。Supabase への接続とデータ移行は、手元の docker で DB とアプリが動くのを確かめた後。依頼者 2026-12-05）
- 起票: 2026-12-05
- 今: 次のどれかが本番のデータにあれば、移行は止まる（データは書き換えない）
  - 重量清算でない明細の数量 0（収穫・標準方式）。新しい表は数量 ≠ 0 の CHECK を持つ（移す前の確認 `zero_quantity_not_unconfirmed`）
  - 税バケットが無い最新の請求／支払で、計算し直した税額が旧の列と違う（照合で止まる）
  - 世代の無い相殺（`offset_units_generations`）。WinUI は世代が無いと TX の金額を 1 世代目として扱っていた
- 案: 件数を見てから、1 件ずつ（直す / CHECK を見送る / 旧の値を正にする）を決める
- 決めるのに要ること: F-017 の結果

### F-019 移行で作る値のうち、旧に無いもの
- 状態: 後回し（最終段階。Supabase への接続とデータ移行は、手元の docker で DB とアプリが動くのを確かめた後。依頼者 2026-12-05）
- 起票: 2026-12-05
- 今: (a) 伝票の古い版の snapshot の `settlementUnitId` は、今の所属を入れる（旧のリビジョンは所属を持たない）。(b) 移したバックアップの履歴の `schema_version` は、旧に値が無ければ空文字。(c) 調整項目の区分の「規格を印字」は OFF にそろえる（WinUI も OFF として動く。件数は移す前の確認の info に出る）
- ずれ: 画面に出る結果は変わらない。過去の版を見る画面ができたときに (a) が見える
- 案: A このまま、B (a) を NULL にする
- 決めるのに要ること: 過去の版を見る画面を作るか

### F-020 スナップショットの照合が、新の印刷の経路と比べていない
- 状態: 後回し（最終段階。Supabase への接続とデータ移行は、手元の docker で DB とアプリが動くのを確かめた後。依頼者 2026-12-05）
- 起票: 2026-12-05
- 今: 移行の照合（src/migration/postcheck.ts）は、最新の版の明細を legacy-port の組み立ての結果と比べる。設計 §6.6 は「新の印刷（snapshot ＋その時点の値）で作った帳票と比べる」だが、新の印刷の経路はまだ無い。伝票（仕入・販売）の版の snapshot も、機能の `rules/` に zod の形が無いので検証していない
- ずれ: 新の印刷が snapshot を正しく読むかは、切替の前に確かめられていない
- 案: 請求・支払と仕入・販売の機能の計画で、snapshot の zod と印刷を作るときに、照合に新の印刷を足す（切替より前に）
- 決めるのに要ること: なし（計画の順番だけ）

### F-039 一覧の部品が仕入と販売で重なっている
- 状態: 決定
- 起票: 2026-12-11
- 今: 期間のワンタッチ（当月・先月・先々月の `PRESETS`）が 4 つの絞り込み欄（仕入一覧・収穫一覧・仕入先ごとの流れ・販売一覧）に同じ形である。一覧の表の部品（空の表示・2 行のセル・編集のリンクと class）と、一覧の server の補助（`PAGE_SIZE`・`offset`・`ListPage` 型・明細の有無の条件）と rules の既定・URL への書き出し・絞り込み中の判定も、仕入と販売で別々に書いている。純粋な条件の読み取りは `src/core/list-query.ts` にまとめた（販売 2）
- ずれ: 直すときに片方だけ直して食い違う。請求・支払の一覧（3 つ目・4 つ目）を作るとさらに増える
- 案: A 今のまま、B 期間のワンタッチと表の部品を `src/components/`（form・枠）へ、型と補助を `core` へ出す、C 請求・支払の一覧を作るときに B をする
- 決定: 案 C。請求・支払の一覧を作るときに B をする（2026-12-11）


### F-053 切替: 未確定の明細の印刷が総重量だけ
- 状態: 後回し（切替のリハーサルで件数を数えてから決める。依頼者 2026-12-21）
- 起票: 2026-12-14
- 今: 清算重量が未確定の明細は、版の印刷の行に総重量だけを出す（入庫数量の欄を持たない）
- ずれ: 旧データに入庫数量と総重量が違う明細があると、切替後の印刷が WinUI と違う
- 案: 切替のリハーサル（`docs/runbooks/cutover.md`）で、未確定の明細のうち入庫数量 ≠ 総重量のものを数え、あれば扱いを決める
- 決めるのに要ること: リハーサルの結果

### F-071 状態（ステータス）を見分ける色を、どの状態にどう当てるか
- 状態: 未検討
- 起票: 2026-12-22
- 今: 画面は白黒が基本で、状態（未決済・一部入金・決済済、交付済・再交付必要、在庫の不足、紐づけの「合っている」など）はバッジの形・文字・アイコンで見分ける。色のトークンは `amount`・`notice` と図の `--flow-*` だけ
- ずれ: 依頼者（2026-12-22）「白黒だけじゃなくていい。ステータス系は色が複数ないと UX が悪い」。規約 A5 は状態の色を許す形に直したが、どの状態にどの色かは決めていない（[ADR 032](decisions/032-decisions-2026-12-22.md)）。[ADR 019](decisions/019-sales-1-shortage-color-and-void-race.md) は「合っている」を緑にせず白黒のままと決めている
- 案: A 状態の種類を洗い出し、良い・注意・要対応・済みなどの少数の色のトークンを決めて、バッジに順に当てる（設計が要る。ライトとダークでコントラストを確かめる。色だけに頼らずアイコンと文字は残す）、B 今のまま（気になる画面が出たら個別に決める）
- 決めるのに要ること: どの画面の状態から始めるか。色の数

### F-072 2026-12-22 の 4 件の実装で残した細かい指摘と、確かめていないこと
- 状態: 未検討
- 起票: 2026-12-22
- 今: 離脱の確認・ホームの図・バックアップの成功・受注をまとめるの実装（[ADR 029](decisions/029-home.md)〜[032](decisions/032-decisions-2026-12-22.md)）で、レビューが挙げたが直さなかったものと、確かめられなかったものが下のとおりある
- ずれ: どれも動きの誤りではないが、テストの穴と未確認が残る
- 案: A 気になるものだけ選んで直す・確かめる、B 今のまま
- 決めるのに要ること: どれを直すか


- 離脱の確認: ［離れる］の後に移動が失敗すると、そのフォームは見張られない／保存は通ったが画面が残る間（過入金の知らせ）の追加の編集は見張られない／`#` つきの別ページへ移ると `#` が落ちる（今そのリンクは無い）
- id の小文字化（1d36706）の残り: `Id` を通っても、検査の結果（`.data`）でなく元の値を使う所が app のページを中心に約 20 か所ある。DB に渡すだけなら害は無い。JS で比べているのは 4 か所で、大文字の URL だと 404 か表示のずれになる（`partners/[id]/page.tsx:35` は入出金のダイアログが開かない／`purchases/[categoryId]/page.tsx:18`・`purchases/[categoryId]/new/page.tsx:32,35` は 404／`settings/prices/page.tsx:16` は区分のセレクトが空に見える）。`settlements/rules/settlement-input.ts:133` の `partnerId` は `z.string()` のままで、`save-settlement-unit.ts:183,189,215` が元の値を DB の値と比べる（大文字だと取引先を変えた扱いになり、止まる側に倒れる）。どれもデータは壊れない。直すなら `.data` を使うか、params の検査を共通にする
- ホームの図（66bb2b3）: 小さな負でも縦軸は刻み 1 つ分下に広がる（最小 -5 万円・最大 30 万円で下端 -20 万円、目盛り 4 本）／端のラベル「-5 万円」が 0 の破線にかかる（読めるが 390px で窮屈）／0 の線は先月の破線や今月の線と重なると見分けにくい
- `/sales/new` のページに、件数の上限の検査が規則（`salesFromOrdersState`）と二重に残る
- 2026-12-22 の実装者の手元で、unit の全体が 1 回だけ 1 件落ちた（どのテストかは記録が無い。流し直すと通り、その後は再発していない）
- ホームの図: `FlowRow` は手書きの型（rules は Drizzle を import できない）／流れの `section` に `aria-labelledby` が無い／`e2e/home.spec.ts` は JST の 0 時をまたぐと落ちる
- テストの穴: 手で書いた URL の道（混在で 404・51 件・済みと停止の優先）／`/sales/new?order=…` を開いて何も変えずに離れる／削除の直後に離れる／「まとめられるのは 50 件までです。」の文言／スマホの幅でサイドバー（Sheet）から離れたときの確認の重なり
- 確かめていない: `e2e/leave-guard.spec.ts` の「保存の後は出ない」は、保存の後に読み直してからサイドバーを押す形になった。`saved` の旗を外したら落ちるかは試していない（保存の後にフォームが作り直されるなら、旗が無くても通る）／図の月の前半（端のラベルが点の右）と、仕入も販売も 0 の状態は画面で見ていない／ダークの目盛りの文字のコントラストは測っていない／スクリーンリーダーでの読み上げ／Chromium 以外の `beforeunload`／受注の一覧（幅 390px）でチェックを付けた箱が薄い灰色に見える（`test-results/orders-board-390-selected.png`。色が変わる途中を撮っただけか、付いた状態が見分けにくいのかは確かめていない）

## 出現の記録

レビュー・hook の差し戻し・人の手直しで「規約に無いが揃っていない」指摘が出たら 1 行足す。同じ指摘が既にあれば回数を増やす。**2 回目になったら昇格させる**（機械の検査・hook・規約。決めが要るなら「未決定の指摘」へ）。

| 指摘 | 回数 | 最後に出た日 | 出た場所 | 昇格 |
|---|---|---|---|---|
| F-007 | CI で結合テスト・E2E を回すためのスキーマの入れ方 | CI に Postgres を立てて結合テストを回す。E2E は手元だけ（[ADR 018](decisions/018-ci-integration-and-small-conventions.md)） |
| F-008 | eslint-config-prettier が入れられない | 入れない。衝突が出たら考え直す（[ADR 018](decisions/018-ci-integration-and-small-conventions.md)） |
| F-012 | 数値入力の末尾符号の細かな差 | 今のまま（[ADR 018](decisions/018-ci-integration-and-small-conventions.md)） |
| F-026 | テストのファイルにも責務コメント（G1）を書くか | 要らないと G1 に書く（[ADR 018](decisions/018-ci-integration-and-small-conventions.md)） |
| テスト専用ヘルパーの置き場が決まっていない（`src/server/test-db.ts` が本番のツリーにある） | 1 | 2026-12-04 | P1 の harness-reviewer | src/testing/（土台の計画） |
| E2E のログイン手順の重複（`e2e/log-in.ts` に出して解消） | 1 | 2026-12-04 | P1 の harness-reviewer | |
| 「行が見つからない」の誤りが `BusinessError("rule_violation", …)` で、単位・税率区分・区分で文言が揺れている（`NotFoundError` か共通のヘルパーが無い） | 2 | 2026-12-06 | マスタ 3 の harness-reviewer・区切りの見直し | platform/errors の notFound（F-023・ADR 012） |
| 数値の欄（文字列→数値）の変換と誤りの文言の決まりが規約に無い（加算単価の空欄が 0 になっていたのを直した） | 2 | 2026-12-06 | マスタ 3 の harness-reviewer・区切りの見直し | core/number-field と規約 F14（F-024・ADR 012） |
| マスタの詳細フォームの誤りの持ち方（`{message, name}` と `{message, fields}`）と `Field` を使うかが画面ごとに揺れている | 2 | 2026-12-06 | マスタ 5 の harness-reviewer・区切りの見直し | toFormErrors・FormMessage と規約 F13（F-025・ADR 012） |
| 表の形の画面（単価表）の誤りの持ち方が `FormErrors` でなく、文字列とセルごとの Record（F13 はフォームだけが対象） | 1 | 2026-12-06 | 単価の改定の harness-reviewer | |
| 版つきの削除で、`bumpVersion` を使う所と一覧から版を手で比べる所がある（`price-revisions.ts`） | 1 | 2026-12-06 | 単価の改定の harness-reviewer | |
| テストの冒頭の責務コメント（G1）がテストにも要るか規約に無い（company-input・invoice-registration・partner-input の test に無い。purchase-list.test にも無い） | 3 | 2026-12-09 | 単価の改定・仕入一覧の harness-reviewer・仕入先ごとの流れ | F-026 |
| `src/migration` が機能の定数を import できず、値を SQL に写している（当初の日付・メモ。照合は memo = '当初' で探す） | 1 | 2026-12-06 | 単価の改定の harness-reviewer | |
| 選択の欄の作りが揃っていない（素の `<select>` と `SELECT_CLASS` の写しが 5 ファイル、高さが Input と 1px 違い、フォーカスと誤りの色が無い） | 1 | 2026-12-06 | 仕入の入力の harness-reviewer | `NativeSelect` と規約 A5（UI は依頼者が任せた） |
| 色の直書き（`bg-blue-50 dark:bg-blue-950` など） | 1 | 2026-12-06 | 仕入の入力の harness-reviewer | トークン `amount`・`notice` と規約 A5 |
| ID の検査が 2 通り（masters は `MasterId`、purchases は rules の中の `z.guid()`。purchases の rules は client から使うので masters を読めない。仕入一覧の `parseListFilter` も `z.guid()`） | 3 | 2026-12-07 | 仕入の入力・仕入一覧・収穫の harness-reviewer | core の ID（ADR 015） |
| core の日付の型が混ざる（`core/unit-price.ts` は `string`、`core/money-rounding.ts` は `DateOnly`） | 1 | 2026-12-06 | 仕入の入力の harness-reviewer | |
| 日付の計算が app に出ている（仕入の一覧の月送り `shift`。A2 は app の整形だけ） | 1 | 2026-12-06 | 仕入の入力の harness-reviewer | 解消（仕入一覧で `periodPreset` を rules に） |
| server の行の組み立てで `!` の非 null 断定が並ぶ（ビューが kind ごとに非 null を保証する列。根拠のコメントで受けた） | 1 | 2026-12-12 | 在庫 1 の harness-reviewer | |
| E2E がスクリーンショットを `test-results` に撮る習慣（`*_SHOT_DIR`）が A6 に無い（inventory・harvests で同じ形） | 1 | 2026-12-12 | 在庫 1 の harness-reviewer | |
| 機能の `index.ts` が server-only の関数と client の部品を一緒に出している（F11 の `server.ts` に分けていない。inventory） | 1 | 2026-12-12 | 在庫 2 の harness-reviewer | |
| E2E のスクリーンショットの置き場が揃っていない（purchases.spec は環境変数、他は `test-results/` 直書き） | 1 | 2026-12-06 | 仕入の入力の harness-reviewer | |
| 画面の中で規則の判断をしている（仕入先を変えたときの税率の入れ直し `resetTaxes` が purchase-form.tsx にあり単体テストが無い） | 1 | 2026-12-06 | 仕入の入力の harness-reviewer | |
| 画面の部品が server の戻り値の型を import できず、行の型を手で二重に書いている（仕入一覧の `DocumentRow`・`LineRow` と server の `PurchaseDocumentRow`・`PurchaseLineRow`。収穫の `Row`・`HarvestFormValues`。伝票 1 の一覧の `Row`。下書きの `QuickFormData`・`DraftListRow`） | 4 | 2026-12-09 | 仕入の入力・仕入一覧・収穫・下書きの harness-reviewer | `import type` を許す（ADR 015） |
| 金額・数量の集計を server の SQL で書いている（仕入一覧の合計の `sum`、収穫の品目×規格の `sum(quantity)`）。設計は許すが、F7「server で金額の計算を書かない」の例外が規約に無い | 2 | 2026-12-07 | 仕入一覧・収穫の harness-reviewer | F7 を書き換え（ADR 015） |
| 規則が表示の文字列を返す（`summaryText`・`lineCaption`・`specQuantityText`・`harvestLineTitle`。既存の `totalLines` と同じ流儀。server の `listPurchaseDrafts` も文言を組む）。C5 の例外の範囲が規約に無い | 3 | 2026-12-09 | 仕入一覧・収穫・下書きの harness-reviewer | C5 を書き換え（ADR 015） |
| 「規格を使う区分は裏の規格を出さない」の条件 `isBase <> usesSpecs` が 4 か所に写されている（harvest-forms・save-harvest・purchase-forms・purchase-drafts） | 2 | 2026-12-09 | 収穫・下書きの harness-reviewer | 共通の式に（ADR 015） |
| 収穫のフォーム（harvest-form.tsx）と `validate()` が仕入のフォームの写しに近い。部品を共有するか決まっていない | 1 | 2026-12-07 | 収穫の harness-reviewer | |
| 版を持たず物理削除する作業メモの表（`purchase_drafts`）が F6（版の規約）の対象外であることが規約に無い | 1 | 2026-12-09 | 下書きの harness-reviewer | |
| 「開けるか」の判断（仕上げ済み・区分の停止で一覧へ戻す）が app のページに 3 か所書かれている（3 つ目は `/sales/new` の受注をまとめる道） | 2 | 2026-12-22 | 下書きの harness-reviewer・2026-12-22 の全体レビュー | 2 回目。`/sales/new` の判断は規則の関数 `salesFromOrdersState` へ出した（7facebd）。下書きの 2 か所は残る |
| E2E の `waitForResponse` が在席の通知（同じ URL への POST）でも解け、保存を待たずに進む（purchases.spec・item-categories.spec。units.spec の利用停止も 1 回落ちた） | 2 | 2026-12-09 | ADR 015 の実装と harness-reviewer | F-040 で規約に（解消） |
| 「取り返しのつかない操作」（確認の約 3 秒の待ち）の範囲。番号の付け直しは「元に戻せない」と出すが待たない | 1 | 2026-12-09 | ADR 015 の harness-reviewer | |
| app のページが `todayJst(new Date())` を呼ぶ（harvests・仕入先ごとの流れ・販売・請求／支払・設定・締め待ち・settlement-actions など src/app で 22 か所。2026-12-22 にホームの図で `page.tsx` に 1 か所。清算 3a で client の部品 2 つ（`cash-entry-dialog.tsx`・`apply-balance-dialog.tsx`）にも）。A2「core は表示の整形だけ」に収まるか曖昧 | 25 | 2026-12-22 | 清算 2・清算 3a の最終の harness-reviewer・ホームの図 | 台帳に載せて依頼者に聞く（今の置き場を決める） |
| 同じ小さな変換（`decOrNull`）が server の 3 ファイルに写されていた（最終の直しで 1 つに） | 1 | 2026-12-09 | 仕入先ごとの流れの harness-reviewer | 解消 |
| server で非 null 断定（`!`）を使う場面の決めが無い（zod の refine が型を絞らない。`split-purchase-line.ts`・`settle-purchase-line.ts`） | 1 | 2026-12-10 | 振り分けの harness-reviewer | |
| 伝票を入力に組み直す共有の関数 `readLineEditInput` が `settle-purchase-line.ts` にあり、振り分けがそのファイルを import する。共有の置き場の決めが無い | 1 | 2026-12-10 | 振り分けの harness-reviewer | |
| 画面部品のファイル分けの目安が無い（`supplier-flow.tsx` が約 380 行） | 1 | 2026-12-10 | 振り分けの harness-reviewer | |
| E2E の `getByLabel` が部分一致で別の要素（一覧の行のリンクの aria-label・「単価税区分」）にも当たり、strict mode で落ちる（sales.spec） | 1 | 2026-12-11 | 販売 1 の E2E | |
| テスト名に「Review Focus N」を入れる（振る舞いの名前 C3 と揺れる。fix-purchase-line・save-sales・views・copy の int.test） | 1 | 2026-12-11 | 販売 3 の harness-reviewer | |
| 版だけ進める更新が 3 通り（company-profile.ts の直書き・共通の bumpVersion・振り分け。振り分けは bumpVersion に寄せた） | 1 | 2026-12-11 | 販売 3 の harness-reviewer | |
| `fixLineAction`・`unfixLineAction` が収穫と仕入先ごとの流れの actions に同じ形で 2 つ | 1 | 2026-12-11 | 販売 3 の harness-reviewer | 3 つ目で共通化 |
| テスト名に C# のテスト名を添える（`Auto_create_…: 振る舞い`、`Receipt_over_target_is_absorbed_on_save` など。台帳の移し先の追跡には役立つが C3 に無い。F-056 (6)） | 2 | 2026-12-15 | 清算 1・清算 3a の最終の harness-reviewer | F-056 (6) で決める |
| 「 円」つきの金額文字列の関数 `yen` が 3 か所（`core/overpay.ts`・`settlements/rules/cash.ts`・`rules/settlement-text.ts`）、直書きが `cash-card.tsx`・`settlement-list.ts` | 1 | 2026-12-15 | 清算 3a の最終の harness-reviewer | 3b の Task 1 で `src/core` に寄せる候補 |
| スマホで画面いっぱいのダイアログの class が 2 通り（`FULL_SCREEN_ON_MOBILE` と `document-picker-dialog.tsx` の直書き） | 1 | 2026-12-15 | 清算 3a の最終の harness-reviewer | |
| 詳細の部品 3 つ（`purchase-form`・`sales-form`・`settlement-form`）が同じ「外側＋知らせの state＋`key`＋`OverpayNotice`」を 3 回書いている（`then` の必須／省略可も揺れる） | 1 | 2026-12-15 | 清算 3a の最終の harness-reviewer | |
| `*.concurrency.int.test.ts` が `withRollback` を使わない（同時の操作はロールバックの 1 接続で書けない）例外が F10 に無い（4 例: `allocation-fix`・`auto-create-settlement-units`・`cash`・`settlement-unit`） | 1 | 2026-12-15 | 清算 3a の最終の harness-reviewer | |
| 入出金のダイアログの誤りをトーストで出す（F13 の `FormErrors`・`FormMessage` の例外が規約に無い。3 例: `cash-entry-dialog`・`cash-edit-dialog`・`refund-dialog`。ADR 024 の 7 で決めた出し方） | 2 | 2026-12-16 | 清算 3a・3b の最終レビュー | 候補（F13 に例外を書くか、依頼者に聞く） |
| 入出金の金額の欄が `numberFromField` でなく `cashAmountFromField`（F14 の例外が規約に無い。同じ 3 例。WinUI の欄の受け方に合わせた偶数丸め） | 2 | 2026-12-16 | 清算 3a・3b の最終レビュー | 候補（F14 に例外を書くか、依頼者に聞く） |
| E2E が画面の切り替わりを待たずに次の要素を引く（`createPartner` が新旧のフォームのチェックボックスを 2 つ拾う／端数処理のテストがホームの「やること」の行を押す）。2 か所とも待ちを 1 行足して直した | 2 | 2026-12-18 | 印刷 A の E2E（controller の実行） | 規約 app.md A6 に「移った先の URL か、要素が 1 つになるのを待ってから引く」を足す候補 |
| 開閉・メニュー項目で shadcn の `Button` でなく素の `<button>` を使う（A5 は素の select しか禁じていない。F-056 (4)） | 1 | 2026-12-14 | `delivery-badge-menu.tsx`・`settlement-summary.tsx` | — |
| 側（receivable／payable）ごとの表の対応を server のファイルごとに持つ（`SIDES` と `side === "receivable" ? … : …` が混ざる。F-056 (5)） | 1 | 2026-12-14 | `save-settlement-unit.ts` | — |
| ビューの列を変えるマイグレーションは、依存するビューの DROP／CREATE を手で足す（drizzle-kit が出さない） | 2 | 2026-12-22 | `drizzle/0010`・`drizzle/0013` | 2 回目。昇格を決める（`platform.md` に手順を足すか） |
| 画面の枠（`(app)/layout`）に置く client の見張り部品の置き場が規約に無い（`components/form/leave-guard.tsx`。入力の部品より枠に近い） | 1 | 2026-12-22 | 離脱の確認の harness-reviewer | |
| 「保存済み」の旗（保存・削除が通った後に離脱の確認を出さない）が 4 つのフォームに同じ形で重複している | 1 | 2026-12-22 | 離脱の確認の harness-reviewer | |
| 押せないボタンの理由を出さない（上限超えなどで disabled にするだけ。受注の一覧は文言を足して直した） | 1 | 2026-12-22 | 受注をまとめるの harness-reviewer | |
| 規則の入力の配列に `readonly` が無い（C7。`home/rules/flow.ts` は直した） | 1 | 2026-12-22 | ホームの図の harness-reviewer | |
| 入力の id（`Id` は大文字も通す）を JS の `.sort()` で並べてロックする（`save-sales.ts`・`save-settlement-unit.ts` など。大文字と小文字が混ざると重複の検査をすり抜ける） | 1 | 2026-12-22 | 受注をまとめるの harness-reviewer・全体レビュー | `Id` を小文字にそろえた（ADR 032） |

## クローズ済み

| 番号 | 題 | 決定 |
|---|---|---|
| F-051 | 清算 3（入出金）への申し送り | 清算 3a で対応（`guardCashActivity` は相殺・繰越だけで止める。要精算の確認は有効な入出金で出す。状態だけの書き戻しが version を上げないテストは `cash-state.int.test.ts`）。`guardCashActivity` を消すのは清算 4（[ADR 024](decisions/024-settlements-cash.md) の申し送り） |
| F-057 | 清算 2 の設計（締め待ち・請求／支払の自動作成） | 設計のとおり。聞いた 7 点は推奨のとおり（[ADR 023](decisions/023-settlements-pending.md)） |
| F-059 | 清算 3 の設計（入出金・充当・取引先） | 設計のとおり。聞いた 11 点は推奨のとおり（[ADR 024](decisions/024-settlements-cash.md)。決めたことの全部は設計 §10） |
| F-047 | 清算 1 の設計（請求／支払の締め・一覧・詳細・伝票の改訂での締め直し） | 設計のとおり。4 段階で作る（[ADR 022](decisions/022-settlements-close.md)） |
| F-049 | 請求／支払の詳細のサマリの金額の符号 | 案 A: WinUI のコードどおり符号つき（[ADR 022](decisions/022-settlements-close.md)） |
| F-001 | Next.js を Workers に載せる方式（OpenNext / vinext） | OpenNext のまま（[ADR 001](decisions/001-harness-introduction.md)） |
| F-002 | ビルドとデプロイの経路 | alba-works-site と同じく手元から OpenNext でデプロイ（ADR 001） |
| F-003 | 作業ブランチ | main で作業。push 先は保護しない（ADR 001） |
| F-004 | コミットメッセージの形 | 決まりなし（ADR 001） |
| F-005 | 未決事項の置き場所 | 業務仕様は WinUI 版 open-questions、技術・ハーネスはここ（ADR 001） |
| F-006 | `drizzle-kit pull` の出力 | `schema.ts`・`relations.ts` だけ残す。対象スキーマを業務テーブルに絞る（ADR 001） |
| F-010 | 層またぎの相対 import が lint をすり抜ける | 相対パスでも機能の外へ出られないよう lint で禁じる（[ADR 008](decisions/008-feature-first-structure.md)・[サーバー土台の設計書](superpowers/specs/2026-12-05-server-foundation-design.md) §5.1） |
| F-011 | getDb() をリクエスト内で共有するか | 案 A: `getDb()` を React の `cache()` で 1 リクエスト 1 接続に（同設計書 §5.3） |
| F-013 | 再計算だけで変わった清算単位を書き戻すか | 同じトランザクションで書き戻す。リビジョンは増やさない（[ADR 006](decisions/006-replace-by-best-practice.md)） |
| F-014 | C# の署名に合わせた使わない引数の lint 警告 | 使わない引数は消す。位置の都合の引数だけ `_`。警告 0（ADR 006） |
| F-015 | 入出金の内訳の改行コード | domain は行の配列を返し、画面が並べる（ADR 006） |
| F-016 | 清算の世代の一意索引の競合と、採番の併用期間中の衝突 | 解消。新しいスキーマで採番は Web だけ、競合は `bumpVersion` の conflict と `VERSION_UNIQUE_CONSTRAINTS`（[ADR 009](decisions/009-web-owns-schema.md)） |
| F-009 | shadcn の生成物を規約の対象にするか | 案 A: 生成物は G1 と import 経路の対象外。lint と整形は当てる（[ADR 011](decisions/011-shadcn-generated-files.md)） |
| F-021 | E2E が開発用 DB にデータを残す | 案 B: E2E の後に `E2E` の印で消す（`e2e/global-teardown.ts`。[ADR 012](decisions/012-masters-review-alignment.md)） |
| F-023 | 「行が見つからない」の誤りが画面ごとに揺れる | 案 A: `platform/errors` の `notFound`（ADR 012） |
| F-024 | 数値の欄の変換の決まりが無い | 案 A: `core/number-field` の `numberFromField` と規約 F14（ADR 012） |
| F-025 | フォームの誤りの持ち方が画面ごとに揺れる | 案 A: `FormErrors`・`toFormErrors`・`FormMessage` と規約 F13（ADR 012） |
| F-022 | 規格の基本単価を期間つきで登録する（マトリクス） | 改定（日付）で持ち、例外単価をやめる（[ADR 013](decisions/013-spec-price-revisions.md)） |
| F-027 | 画面の部品が server の行の型を使えない | 案 B: `import type` だけ許す（[ADR 015](decisions/015-conventions-by-best-practice.md)） |
| F-028 | ID の検査の書き方が 2 通り | 案 A: core の ID（ADR 015） |
| F-032 | 仕入日の空の下書きを後日仕上げたときの単価 | 案 A: 単価表の値を仮に入れて人が直す。引き直さない（[ADR 016](decisions/016-purchase-unit-price-from-table.md)） |
| F-030 | 下書きの仕入先・規格が後から停止されたときの仕上げ | 案 B: 今選べる値だけ。停止した値は空にして選び直し（[ADR 017](decisions/017-draft-and-supplier-flow-provisional.md)） |
| F-031 | 利用者の表示名の出どころが無い | 案 C: 自分はメール、ほかは「ほかの利用者」のまま（ADR 017） |
| F-033 | 伝票 5（仕入先ごとの流れ）の設計と計画の承認 | 案 A: 設計と計画を承認（ADR 017） |
| F-029 | 一覧の日付の表示形式 | WinUI と同じ yyyy/MM/dd（[ADR 014](decisions/014-winui-parity-display-and-harvest-rounding.md)） |
| F-036 | 販売の在庫不足の警告を明細ごとに見るか、伝票の合計で見るか | 案 A: 明細ごと（WinUI と同じ。明細の中は在庫ごとに足す）（[ADR 019](decisions/019-sales-1-shortage-color-and-void-race.md)） |
| F-037 | 「合っている」を示す色（緑）が規約に無い | 案 A: 黒字とチェックのまま（ADR 019） |
| F-038 | 仕入の取消と販売の紐づけの競合 | 案 B: 販売 3 で仕入の行をロックする（ADR 019） |
| F-035 | 厳密でない区分で入庫重量が総重量と違う明細の振り分け | 入庫重量をなくす。在庫は総重量で数え、確定（`fixed_at`）で 0（[ADR 020](decisions/020-purchase-fix-and-inbound-removal.md)） |
| F-034 | 仕入明細の振り分けの設計と計画の承認 | 明細で振り分ける。付帯数量と紐づけも分ける（[ADR 020](decisions/020-purchase-fix-and-inbound-removal.md)） |
| F-041 | 在庫が区分の今の清算の仕方で数えられる | 案 B: 明細のある区分は金額計算方式を変えられない（[ADR 020](decisions/020-purchase-fix-and-inbound-removal.md)） |
| F-043 | 在庫の内訳「仕入先なし」から開いた変化ログが、その行に絞れない | 案 A: 今のまま（WinUI 版のログにも「仕入先なし」の絞り込みは無い。2026-12-12） |
| F-044 | 在庫 2 の設計（棚卸・閾値・まとめて棚卸・最終棚卸日） | 設計のとおり。WinUI に無い 4 点を入れる（[ADR 021](decisions/021-inventory-stocktake.md)） |
| F-040 | E2E の保存の待ち方が決まっていない | 案 B: 保存はトースト・URL・画面の値で待つ（規約 app.md A6）。`waitForResponse` の保存待ちを置き換えた |
| F-042 | 在庫の変化ログで、付帯を付ける「最初の紐づけ」を値で見分けている | 案 B: ビューに `allocation_id` と `sort_order` を足して選ぶ（aa4bf5b。マイグレーション 0013）。残り: `sales_line_allocations` の `sort_order` に一意の決まりが無く、同じ並び順が 2 つあると付帯の付く行は決まらない（二重には付かない） |
| F-045 | 棚卸後を空のまま［記録］したときの扱い | 案 A: 今のまま（空はいつも誤り）（[ADR 025](decisions/025-small-decisions-2026-12.md)） |
| F-046 | 閾値の入力の誤りの出し方が WinUI と違う | 案 A: 止める。文言に桁を足した（3101515。ADR 025） |
| F-048 | 清算 1 で依頼者に聞くこと | サマリは残す・支払に入った明細は確定できないまま・調整行の税率の表示は発行日の率（67dcd09。ADR 025）。(4) は印刷 A で片付いた |
| F-052 | 清算 4（繰越）への申し送り: 一覧の金額と詳細の対象額から適用済みの繰越を引く | 清算 4 で直っている（`settlement-list.ts` の `cashCarryover`・`settlement-summary.tsx`） |
| F-054 | 一覧の期間で片方の端だけ動かしたときの入れ替え | 案 B: `parsePeriod` を WinUI どおり入れ替えに（7051632。ADR 025） |
| F-055 | 請求／支払の保存は、既に入っている伝票の取引先を確かめ直さない | 案 B: 取引先を変える保存のときだけ確かめる（c23c436。ADR 025）。残り: 検査の順が変わり、両方が当てはまる入力では出る文言が前と違う（どちらも止まる） |
| F-056 | 清算 1 の規約の候補 | (1)(3)(6)(7) を規約に書いた（cd4b8b0。app.md A1・core.md C3・features.md F1・F11）。(2) は `harness:gc` に任せる。(4)(5)(8) は出現の記録 |
| F-058 | 切替: 明細が 0 行の未算入の販売が無いことを確かめる | 案 A: 切替のチェックに件数を足した（639f3f6。`sales_unsettled_no_lines`。`info` で知らせるだけ） |
| F-060 | 手元の `pnpm dev` が DB の接続を閉じずに溜める | 案 A: dev では接続を 1 つ使い回す（63bea4d）。残り: `pnpm dev` で溜まらなくなったかは動かして確かめていない。本番で接続が片付くかは Supabase につなぐ段階で確かめる |
| F-061 | 清算 3b（取引先）の計画・実装の仮決定と依頼者に聞くこと | 仮決定 1〜54 を本決定。返金の行は正の額へ直せない（b1682d1。[ADR 026](decisions/026-settlements-partner-b.md)。申し送りとテストの残りも ADR に） |
| F-062 | 負荷が高いと、同時実行の結合テストが 5 秒の時間切れで落ちる | unit → 結合の順に流す。E2E は全体 30 分・1 本 60 秒（44aaea9・d2bac9c。ADR 025）。機械の負荷による揺れは残る |
| F-063 | 清算 4（相殺・繰越・精算）の設計の仮決定と依頼者に聞くこと | 今の作りのまま本決定（[ADR 027](decisions/027-settlements-offset.md)）。open-questions に載せる候補は F-069 の 6 |
| F-065 | 印刷 A（請求書・支払明細書の帳票）の設計の仮決定と依頼者に聞くこと | 今の作りのまま本決定。宛名は「様」（[ADR 028](decisions/028-print.md)） |
| F-066 | 印刷 B（印刷内容調整の画面）の設計の仮決定と依頼者に聞くこと | 請求だけ。調整を変えた交付済の請求は再交付必要（4024d48。ADR 028） |
| F-050 | 詳細の画面に編集中の離脱の確認が無い | 案 B: 変更があるときだけ確認を出す（23e0799・29c06c2。[ADR 032](decisions/032-decisions-2026-12-22.md)） |
| F-064 | ホーム（やること）の設計の仮決定と依頼者に聞くこと | 今の作りのまま本決定。数字の表の代わりに「今月の流れ」の図（d1647dd。[ADR 029](decisions/029-home.md)） |
| F-067 | バックアップ（ローカルダンプ）の設計の仮決定と依頼者に聞くこと | 今の作りのまま本決定。「成功」は手元に保存できてから（86800a9。[ADR 030](decisions/030-backup.md)） |
| F-068 | 受注（販売の下書き）と受注ボードの設計の仮決定と依頼者に聞くこと | 今の作りのまま本決定。複数の受注を 1 件の販売にまとめる（1484a2e。[ADR 031](decisions/031-sales-orders.md)） |
| F-069 | 2026-12-22 の 4 件の実装で決めたこと・残したこと | 設計 4 本と実装を承認。直しは 1d36706（id）・7facebd（停止の得意先）・66bb2b3（縦軸）。仕入の見出しは今のまま・状態の色は使ってよい・停止の得意先はまとめない・縦軸は負にも広げる・id は小文字・open-questions には書かない・図の額は目安（ADR 029〜032）。残りは F-071・F-072 |
| F-070 | 仕入・販売の一覧で期間が逆のとき、Web は入れ替え、WinUI は 0 件 | 案 A: 今のまま入れ替える（ADR 032） |
