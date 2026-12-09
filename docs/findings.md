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

### F-007 CI で結合テスト・E2E を回すためのスキーマの入れ方
- 状態: 未検討
- 起票: 2026-12-04
- 今: CI（`.github/workflows/ci.yml`）は format:check・lint・typecheck・unit だけ。結合テストと E2E は手元の `node scripts/verify.mjs`・`pnpm test:e2e` でだけ回る
- ずれ: 目標形（`docs/harness/target.md` P2）は「CI は verify と同じ検査」。CI の Postgres に WinUI 版の EF スキーマを入れる手段が無い（Web の CI に .NET を入れない。設計書 §6）
- 案: A WinUI 側で `dotnet ef migrations script --idempotent` の SQL を出し、Web リポジトリに置いて CI で流す（.NET 不要 / スキーマが変わるたびに出し直す）、B 開発用 Supabase から `pg_dump --schema-only`（取り込みが簡単 / 共有 DB に読み取りで触る）、C CI には載せず手元の verify だけで担保（手間なし / push 前に流し忘れると気づけない）
- 決めるのに要ること: WinUI 側のスキーマ変更がどれくらいの頻度で起きるか。E2E 用の Supabase Auth を CI から使ってよいか

### F-008 eslint-config-prettier が入れられない
- 状態: 未検討
- 起票: 2026-12-04
- 今: ESLint（`eslint-config-next`）と Prettier を併用しているが、`eslint-config-prettier/flat` を入れていない
- ずれ: ADR 001 と調査（`docs/harness/research/2026-12-03-nextjs-cloudflare-stack.md`）は ESLint + Prettier に `eslint-config-prettier/flat` を足す形。インストール時に nvm が「マルウェア（OpenSSF、NVM4602）」として止めた（2025 年に同パッケージの一部の版が乗っ取られた件の記録と思われる。未確認）
- 案: A 入れないまま（`eslint-config-next` に整形と衝突するルールはほぼ無い / 衝突が出たら気づくまで遅れる）、B 安全と確認できた版を固定して入れる（標準の形 / nvm の判定を外す手続きと版の確認が要る）
- 決めるのに要ること: nvm の判定が版に対してか名前に対してか。今の lint で整形と衝突が出るか

### F-012 数値入力の末尾符号の細かな差
- 状態: 未検討
- 起票: 2026-12-04
- 今: `tryParseDecimalInput` は `"12.-"`・`"5 -"` を受けない
- ずれ: WinUI 版（.NET `decimal.TryParse`、`NumberStyles.Number`）は `-12`・`-5` として受ける
- 案: A 合わせる（正規表現を広げる）、B このまま（打つ人はいない）
- 決めるのに要ること: 実際の入力でこの形が出るか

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

### F-026 テストのファイルにも責務コメント（G1）を書くか
- 状態: 未検討
- 起票: 2026-12-07
- 今: G1 はソースの冒頭の責務コメント。テストには付けたものと付けないものが混ざる（`purchase-list.test.ts`・`company-input.test.ts` などに無い）
- ずれ: 規約に決まりが無く、レビューのたびに指摘が出る（出現 2 回）
- 案: A テストは対象と同じ名前なので要らないと G1 に書く（手間なし） / B テストにも 1 行書く（既存のテストに足す手間）
- 決めるのに要ること: 依頼者の好み

### F-027 画面の部品が server の行の型を使えない
- 状態: 未検討
- 起票: 2026-12-07
- 今: 機能の `components` は `server`（server-only）を import できず、一覧の行の型を手で写している（`components/purchase-list.tsx` の `DocumentRow`・`LineRow`）
- ずれ: 型が二重になり、server を変えても画面の型が追いつかない（出現 2 回）
- 案: A 行の型を `rules` に置き、server と画面の両方が使う（型だけ。手間小） / B `import type` に限って components → server を lint で許す（手間小。境界が緩む）
- 決めるのに要ること: 境界の決まり（ADR 008）をどこまで緩めるか

### F-028 ID の検査の書き方が 2 通り
- 状態: 未検討
- 起票: 2026-12-07
- 今: masters は `MasterId`、purchases は rules の中で `z.guid()`。purchases の rules は client からも使うので masters を読めない
- ずれ: 同じ検査が 2 通りに書かれる（出現 2 回）
- 案: A `MasterId` を `core` へ移して両方が使う（手間小） / B 今のまま
- 決めるのに要ること: なし（A なら機械的に直せる）

### F-030 下書きの仕入先・規格が後から停止されたときの仕上げ
- 状態: 仮決定
- 起票: 2026-12-09
- 今: 下書き（伝票 4）は保存のときの仕入先・品目・規格を持つ。後から停止されると、仕上げ（`savePurchase` の `draftId`）は新規の仕入と同じ検査で notFound になる（`save-purchase.ts`）
- ずれ: 伝票 1 は「新規の仕入では停止したものを選べない」。下書きを仕上げるのは新規の仕入
- 案: **B（仮に採った）** 仕上げは今選べる値だけ。区分が停止されていたら、仕上げ・クイックの続きは下書きの一覧へ戻し「この下書きの区分は停止されています。削除するか、区分を戻してください。」と出す（2026-12-09 最終レビューで足した）。仕上げの画面・クイックの続きでは停止した値を空にして「停止された〇〇です。選び直してください。」と出す（伝票 1 の決まりを広げない / 選び直しが要る）、A 下書きの値は保存済みと同じ扱いで選べるまま残す（そのまま仕上がる / 新規の仕入に停止した仕入先・規格が入る）
- 決めるのに要ること: 停止した仕入先・規格の仕入を後から作ってよいか（依頼者）

### F-031 利用者の表示名の出どころが無い
- 状態: 仮決定
- 起票: 2026-12-09
- 今: 下書きの一覧の「作った人」（伝票 4）は、自分の下書きにメールアドレス、ほかの人には「ほかの利用者」と出す（`src/app/(app)/purchases/drafts/page.tsx` の `shortcut:`）。利用者の名前の表も profile も無く、presence も uuid だけ
- ずれ: 設計 §4.3 は「作った人」を名前で出す前提
- 案: **C（仮に採った）** 今の形のまま（作り足さない / 複数人で使うと誰か分からない）、A `profiles` の表（user_id・表示名）を作り、設定で名前を入れる（はっきり出る / 表と画面が要る）、B Supabase Auth の user_metadata の名前を service_role で読む（表が要らない / Auth の管理画面で入れる）
- 決めるのに要ること: 何人で使うか、名前をどこで入れるか（依頼者）

### F-032 仕入日の空の下書きを後日仕上げたときの単価
- 状態: 未検討
- 起票: 2026-12-09
- 今: 仕入日を空で保存した下書きは、単価を下書きを保存した日の単価表で引く。仕上げると仕入日は仕上げた日（今日）になり、単価は引き直さない（`quick-purchase-form.tsx`・`purchase-form.tsx`）
- ずれ: 間に単価の改定（ADR 013）があると、仕入日の単価表とずれる。仕入日を変えても単価を引き直さないのは WinUI と同じ規則
- 案: A 今のまま（WinUI と同じ規則 / 改定をまたぐとずれる）、B 仕上げの画面を開いたとき、下書きに仕入日が無ければ今日で単価を引き直す（ずれない / 下書きで手で入れた単価が消える）
- 決めるのに要ること: 下書きを何日寝かせるか、改定の頻度（依頼者）

### F-033 伝票 5（仕入先ごとの流れ）の設計と計画の承認
- 状態: 仮決定
- 起票: 2026-12-09
- 今: `docs/superpowers/specs/2026-12-09-supplier-flow-design.md` を推奨案で書き、承認を待たずに計画・実装へ進めた（依頼者「推奨で進めて」）
- ずれ: 設計・計画は依頼者の承認を経るのが流れ
- 案: **A（仮に採った）** 1 明細だけ直す `settlePurchaseLine`（中で伝票 1 の保存を通す）。入口はサイドバーと仕入一覧の未確定の行。対象は重量清算かつ生産者分割 ON。B 画面が伝票まるごとを送る（明細を落とす危険）、C 明細を直接 UPDATE（版・金額の検査を写す）
- 決めるのに要ること: 設計書を読んで、入口・対象の区分・この画面で確定済みも直せるか（支払前）を確かめる（依頼者）

## 出現の記録

レビュー・hook の差し戻し・人の手直しで「規約に無いが揃っていない」指摘が出たら 1 行足す。同じ指摘が既にあれば回数を増やす。**2 回目になったら昇格させる**（機械の検査・hook・規約。決めが要るなら「未決定の指摘」へ）。

| 指摘 | 回数 | 最後に出た日 | 出た場所 | 昇格 |
|---|---|---|---|---|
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
| E2E のスクリーンショットの置き場が揃っていない（purchases.spec は環境変数、他は `test-results/` 直書き） | 1 | 2026-12-06 | 仕入の入力の harness-reviewer | |
| 画面の中で規則の判断をしている（仕入先を変えたときの税率の入れ直し `resetTaxes` が purchase-form.tsx にあり単体テストが無い） | 1 | 2026-12-06 | 仕入の入力の harness-reviewer | |
| 画面の部品が server の戻り値の型を import できず、行の型を手で二重に書いている（仕入一覧の `DocumentRow`・`LineRow` と server の `PurchaseDocumentRow`・`PurchaseLineRow`。収穫の `Row`・`HarvestFormValues`。伝票 1 の一覧の `Row`。下書きの `QuickFormData`・`DraftListRow`） | 4 | 2026-12-09 | 仕入の入力・仕入一覧・収穫・下書きの harness-reviewer | `import type` を許す（ADR 015） |
| 金額・数量の集計を server の SQL で書いている（仕入一覧の合計の `sum`、収穫の品目×規格の `sum(quantity)`）。設計は許すが、F7「server で金額の計算を書かない」の例外が規約に無い | 2 | 2026-12-07 | 仕入一覧・収穫の harness-reviewer | F7 を書き換え（ADR 015） |
| 規則が表示の文字列を返す（`summaryText`・`lineCaption`・`specQuantityText`・`harvestLineTitle`。既存の `totalLines` と同じ流儀。server の `listPurchaseDrafts` も文言を組む）。C5 の例外の範囲が規約に無い | 3 | 2026-12-09 | 仕入一覧・収穫・下書きの harness-reviewer | C5 を書き換え（ADR 015） |
| 「規格を使う区分は裏の規格を出さない」の条件 `isBase <> usesSpecs` が 4 か所に写されている（harvest-forms・save-harvest・purchase-forms・purchase-drafts） | 2 | 2026-12-09 | 収穫・下書きの harness-reviewer | 共通の式に（ADR 015） |
| 収穫のフォーム（harvest-form.tsx）と `validate()` が仕入のフォームの写しに近い。部品を共有するか決まっていない | 1 | 2026-12-07 | 収穫の harness-reviewer | |
| 版を持たず物理削除する作業メモの表（`purchase_drafts`）が F6（版の規約）の対象外であることが規約に無い | 1 | 2026-12-09 | 下書きの harness-reviewer | |
| 「開けるか」の判断（仕上げ済み・区分の停止で一覧へ戻す）が app のページに 2 か所書かれている | 1 | 2026-12-09 | 下書きの harness-reviewer | |
| E2E の `waitForResponse` が在席の通知（同じ URL への POST）でも解け、保存を待たずに進む（purchases.spec・item-categories.spec。units.spec の利用停止も 1 回落ちた） | 2 | 2026-12-09 | ADR 015 の実装と harness-reviewer | 昇格待ち（E2E の保存の待ち方を決めるか） |
| 「取り返しのつかない操作」（確認の約 3 秒の待ち）の範囲。番号の付け直しは「元に戻せない」と出すが待たない | 1 | 2026-12-09 | ADR 015 の harness-reviewer | |
| app のページが `todayJst(new Date())` を呼ぶ（harvests・仕入先ごとの流れ）。A2「core は表示の整形だけ」に収まるか曖昧 | 1 | 2026-12-09 | 仕入先ごとの流れの harness-reviewer | |
| 同じ小さな変換（`decOrNull`）が server の 3 ファイルに写されていた（最終の直しで 1 つに） | 1 | 2026-12-09 | 仕入先ごとの流れの harness-reviewer | 解消 |

## クローズ済み

| 番号 | 題 | 決定 |
|---|---|---|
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
| F-029 | 一覧の日付の表示形式 | WinUI と同じ yyyy/MM/dd（[ADR 014](decisions/014-winui-parity-display-and-harvest-rounding.md)） |
