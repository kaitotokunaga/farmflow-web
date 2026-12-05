# データモデルの作り直し 設計

| 項目 | 内容 |
|---|---|
| 日付 | 2026-12-05 |
| 状態 | 採用（ADR 009・010） |
| 前提 | ADR 006（中身はフルリプレース）・007（DB を正にする）・008（機能で縦に切る）。依頼者の決定（2026-12-05）: 一括切替・新しい Supabase プロジェクトへ入れ直す（旧の DB はダンプで持ち込む）・版の持ち方は案 A |
| 置き換えるもの | server の土台 設計（2026-12-05）の §3 制約・§5.3〜5.5、規約 P1・P2・F5・F6、AGENTS.md の DB の禁止事項 |
| 業務仕様の正 | `../FarmFlow/docs/requirements/`（SPEC-001〜010）、`../FarmFlow/docs/architecture/data-model.md`（旧の論理モデル） |
| 次 | ADR 009（スキーマを Web が持つ）・ADR 010（版の持ち方 A）→ 計画（スキーマ → 移行 SQL → 照合 → 切替リハーサル） |

## 1. 意図・ゴール／非ゴール／アンチゴール・制約

WinUI 版を止める日に、スキーマの持ち主を Web 版に移す。表は WinUI の作りを写さず、「今のスタック（Drizzle・Postgres・Workers）で 1 から作るなら」で作り直す。WinUI と一致させるのは画面と帳票に出る結果だけ（ADR 006）。

- ゴール
  - 新しい表（§4）と集計ビュー（§5）を、手で書く Drizzle のスキーマとマイグレーションで定義する。旧データは移行 SQL（INSERT … SELECT）で全件移す
  - 画面と帳票に出る結果（金額・税・端数・在庫・清算の結果・状態・請求書／支払明細書）が切替の前後で一致することを、移行の中の照合（§6.6）で示す
  - 保存の処理から MV の REFRESH をなくす。版の扱いを「今の状態＋追記するスナップショット」の 1 通りにする
- 非ゴール: 過去の版を見る画面。会計連携の追跡表（Q-066。後続）。画面とユースケースの作り（機能ごとの縦の計画で扱う）
- アンチゴール（動いても失敗）
  - 旧データの金額・在庫・状態が、1 円・1 単位でも変わる
  - 発行済みの請求／支払の印字内容が、後から伝票やマスタを変えたことで変わる（Q-062）
  - 入金・出金・充当・返金充当・繰越・相殺世代を UPDATE や DELETE で書き換えられる
  - 切替に失敗したときに、旧の状態へ戻せない
- 制約
  - 規模は伝票が数千件、利用者が数人（Q-001・Q-069）。MV をやめるのはこの規模が前提
  - 接続はサーバーからだけ。新しいプロジェクトには、移行のスクリプトと Hyperdrive が `postgres`（表の所有者）でつなぐ。旧のプロジェクトには、ダンプを取るときに読むだけでつなぎ、何も書かない。新しい表も `postgres` が持ち、ロールは増やさない。RLS は有効でポリシーなし（今と同じ）。anon／authenticated の権限は外す
  - 手元の DB（WinUI の docker）と結合テスト用の DB には `auth` スキーマが無い。`auth.users` への FK は張らない
  - ID は今の uuid をそのまま使う（移行で ID を保つ）

## 2. 検討した案（版の持ち方）

| 案 | 内容 | 判断 |
|---|---|---|
| A 今の状態＋追記スナップショット | 伝票は今の状態の表に置き、`version` で楽観ロックする。保存のたびに JSON の版の行を足す。請求／支払は締めた時点の印字内容を自分の版に凍結する | **採用**（依頼者） |
| B 論理行＋リビジョン行（今のまま） | 改訂のたびに明細ごと行をコピーし、`is_latest` で最新を探す | 不採用。読む処理が毎回 `is_latest` で絞る必要がある。明細の ID が版ごとに変わるので、印刷調整からの参照が切れる |
| C イベントソーシング | 変更のイベントを正とし、今の状態はそこから作る | 不採用。この規模には仕組みが重い。過去の版を見る画面も今は要らない |

## 3. 共通規則

### 3.1 型

| 対象 | 型 |
|---|---|
| 金額（円） | `integer`。ビューで合計するときは `bigint` で足してから `integer` に戻す（旧と同じ） |
| 数量 | `numeric(18,4)` |
| 明細・調整行の単価 | `numeric(18,4)`。旧は桁の指定が無い。移行の前に、小数第 5 位以下を持つ値が無いことを確かめる（§6.5） |
| マスタの単価・加算単価 | `integer`（税抜・円） |
| 税率 | `numeric(5,2)` |
| 印影の大きさ（mm） | `numeric(6,2)`（旧は double） |
| 暦日 | `date`。業務日（仕入日・入金日・充当日など）は必ずこれ |
| 時刻 | `timestamptz` |
| 文字 | `text`。長さは zod で検証する。書式があるもの（登録番号など）だけ CHECK を付ける |
| ID | `uuid`。既定は `gen_random_uuid()`。移行した行は旧の ID |

numeric は postgres.js が文字列で返すので、`core/` の十進値に変えて扱う（今の方針どおり）。

### 3.2 名前

- 表名と列名は snake_case で、表名は複数形。Drizzle の変数名は camelCase
- 制約と索引の名前は `<表>_<列>_<種類>`（種類は pkey／key／fkey／idx／check）。旧 EF の `PK_`／`IX_`／`FK_` で始まる名前とはぶつからない
- 旧の表は、新しいプロジェクトの `legacy` スキーマに旧の名前のまま置く（ダンプから戻す。§7）。新しい表は `public`

### 3.3 キー

- PK は uuid。明細などの子の表も uuid の PK を持ち、親の中の並びは `line_no`（1 始まり）で表す。`unique(親, line_no)`
- **明細の ID は保存をまたいでも変えない**。保存では ID で突き合わせて upsert し、画面で消された行は DELETE する。印刷調整（§4.4.2）はこの ID を指す
- 例外は次の表で、複合キーを PK にする: `number_sequences (scope, period)`、`edit_presences (target_type, target_id, user_id)`、`offset_generations (offset_id, generation)`

### 3.4 enum

Postgres の enum（Drizzle の `pgEnum`）にし、値は読める英小文字にする。旧の smallint との対応は §6.2。値を足すときは、マイグレーションで `ALTER TYPE … ADD VALUE` を流す。

### 3.5 時刻と操作した人（監査列）

| 列 | 内容 |
|---|---|
| `created_at`, `updated_at` | `timestamptz NOT NULL default now()`。`updated_at` はトリガー `set_audit()` が UPDATE のたびに入れる |
| `created_by`, `updated_by` | `uuid NULL`。Supabase Auth のユーザー ID。`runInTransaction` が `set_config('app.user_id', …, true)` で入れた値を `set_audit()` が読んで入れる。移行した行は NULL |
| 付けない表 | 追記だけの表は `created_*` だけを持つ。子の表（明細・付帯・調整行）は監査列を持たない（根の `updated_*` と版の行で足りる）。`edit_presences` と `number_sequences` は持たない |

マスタの旧データには作成時刻が無い（`partners` だけある）。無い表は移行した時刻を入れる。

### 3.6 FK と削除

- マスタへの参照は `ON DELETE RESTRICT`（マスタは利用停止にするだけで、消さない）
- 伝票の子（明細・付帯）は `ON DELETE CASCADE`。伝票そのものは消さず、取消は `voided_at` で表す
- 版の表と、清算の取引の表は `RESTRICT`（消させない）
- FK の列には索引を張る（Supabase advisor の「索引の無い FK」を残さない）

### 3.7 取消と追記だけの表

| 種類 | 表 | 決まり |
|---|---|---|
| 取消（伝票・請求／支払） | `purchase_documents`, `sales_documents`, `settlement_units` | `voided_at timestamptz NULL`。行は残す。一覧・在庫・集計は `voided_at IS NULL` の行だけを数える |
| 取消マーク（イベント） | `cash_entries`, `cash_allocations`, `cash_refund_allocations`, `offsets`, `carryovers` | `cancelled boolean`＋`cancelled_at`／`cancelled_by`。トリガー `guard_append_only()` で、`cancelled` を false から true にする UPDATE だけを通し、それ以外の UPDATE とすべての DELETE を拒む |
| 追記だけ | `*_versions`, `offset_generations` | 同じトリガーで UPDATE と DELETE をすべて拒む |

`cancelled` を boolean で残すのは、旧データに `cancelled_at` の無い取消があるため（時刻を作り出さない）。

### 3.8 楽観ロック

- 画面から編集する集約の根（伝票、請求／支払、棚卸、マスタの根）は `version integer NOT NULL default 1` を持つ
- 保存は `UPDATE … SET version = version + 1 WHERE id = $id AND version = $expected RETURNING version` で行う。0 行なら「先に保存されました。開き直してください」を返す（server の土台 §5.7 の conflict）
- 子（明細・付帯・規格・調整行・加算区分・付帯数量区分）は根の `version` で守る。並び替え（ドラッグ）の保存では version を見ない
- 計算で出る値だけを書き戻すとき（請求／支払の入金累計や状態。F-013）は、version を上げず、版の行も足さない

### 3.9 スナップショット（JSON）の形

| 原則 | 内容 |
|---|---|
| 版の表 | `<集約>_versions (id, <親>_id, version, change, snapshot jsonb, created_at, created_by)`。`unique(<親>_id, version)`。保存と同じトランザクションで 1 行足す |
| 中身 | その版の今の状態の行そのもの（キーは Drizzle の `$inferSelect` と同じ camelCase）。ヘッダの中に明細を、明細の中に付帯を入れ子にする。監査列は入れない |
| 値の書き方 | 金額は数値、数量・単価・税率は十進数の文字列、日付は `YYYY-MM-DD`、時刻は ISO 8601 |
| 形の版番号 | ルートに `format`（整数。初版は 1）。形を変えたら上げる。読む側は古い `format` も読めるようにする |
| 検証 | 形は機能の `rules/` に zod で 1 つだけ定義し、組み立てる関数も 1 つにする。移行 SQL で作った JSON も、この zod で全件検証する（§6.6） |
| 変えない | 書いた後は変えない（§3.7 のトリガー） |
| `change` | enum `version_change`: `created`／`updated`／`voided`／`reclosed`（所属する伝票が変わったための自動の締め直し）／`print_layout_updated` |

請求／支払の版は、履歴であると同時に**印字の正本**でもある（§4.4.1）。

## 4. テーブル一覧（新 34 表）

凡例: **監査**＝§3.5 の 4 列を持つ。**版**＝`version` 列を持つ。「旧」は移す元の表（`legacy` スキーマの表）。

### 4.1 マスタ（12）

全表が監査列を持つ。版を持つのは `partners`・`units`・`tax_categories`（税率の歴代を含む）・`item_categories`（加算区分・付帯数量区分を含む）・`items`（規格を含む）・`company_profile`。

| 表 | 主な列（型） | 制約・索引 | 旧 |
|---|---|---|---|
| `partners` | name, is_supplier, is_customer, is_system_company, phone, postal_code, address, memo, has_invoice_registration, invoice_registration_number, invoice_effective_from date, is_suspended | CHECK: 役割（仕入先・得意先・自社）のどれかが ON。CHECK: 登録ありなら番号と適用開始日がある。番号は `^T[0-9]{13}$`。自社は部分 unique（`WHERE is_system_company`）。idx(name) | partners（created_at はそのまま移す） |
| `units` | name, sort_order int, memo, is_suspended | unique(name) | units（memo は仕様の Could に合わせて新設） |
| `tax_categories` | name, is_zero_rate, sort_order, is_suspended | unique(name) | tax_categories |
| `consumption_tax_rates` | tax_category_id, rate_percent numeric(5,2), effective_from date | unique(tax_category_id, effective_from)。CHECK: 0 ≤ 税率 < 100 | consumption_tax_rates |
| `rounding_rules` | target rounding_target, method rounding_method, effective_from date, memo | unique(target, effective_from) | rounding_rules |
| `item_categories` | name, sort_order, default_tax_category_id, pricing_mode, tracks_inventory, split_inventory_by_supplier, requires_strict_inbound_quantity, allows_surcharge, allows_auxiliary_quantity, allows_own_harvest, allows_settlement_adjustment, uses_specs, print_spec_on_documents, memo, is_suspended | unique(name)。CHECK: 仕入先で分けるなら在庫管理が ON。CHECK: 入庫厳密なら在庫管理が ON かつ重量清算。CHECK: 調整項目なら標準方式で、他のオプションは OFF | item_categories（purchase_pricing_mode を pricing_mode に改名） |
| `surcharge_types` | item_category_id, name, surcharge_unit_price int, sort_order, memo, is_suspended | idx(item_category_id, sort_order) | surcharge_types |
| `auxiliary_quantity_types` | item_category_id, name, unit_id, sort_order, memo, is_suspended | idx(item_category_id, sort_order) | auxiliary_quantity_types |
| `items` | category_id, name, unit_id, sort_order, memo, is_suspended, **stock_low / stock_max** numeric(18,4) NULL | idx(category_id, sort_order)。CHECK: 閾値は両方 NULL か両方あり、かつ low ≤ max | items ＋ stock_thresholds（spec_id が NULL の行） |
| `specs` | item_id, name, is_base, purchase_unit_price int, sales_unit_price int, sort_order, memo, is_suspended, **stock_low / stock_max** | unique(item_id, name)。ベース規格は部分 unique（`WHERE is_base`）。閾値の CHECK は items と同じ | specs ＋ stock_thresholds（spec_id がある行） |
| `unit_price_exceptions` | partner_id, spec_id, effective_from date, purchase_unit_price int, sales_unit_price int | unique(partner_id, spec_id, effective_from)。idx(spec_id) | unit_price_exceptions |
| `company_profile` | organization_name, postal_code, address, phone, representative_name, 登録番号の 3 列, bank_name／bank_branch_name／bank_account_type／bank_account_number／bank_account_holder, round_seal_path, round_seal_size_mm, square_seal_path, square_seal_size_mm, logo_path（Storage のパス） | 1 行だけ（`singleton boolean PK default true CHECK (singleton)`。id は別に持つ） | company_profiles（seal_image_path を round_seal_path に、など改名） |

在庫の閾値は、品目または規格 1 件につき 1 組しかない。そのため別表をやめて品目と規格の列にした。部分 unique 2 本も要らなくなる。

### 4.2 仕入・収穫（4）

**`purchase_documents`**（監査・版）: 仕入・収穫の伝票の今の状態

| 列 | 型 | 制約・説明 |
|---|---|---|
| id | uuid PK | 旧の論理 ID |
| kind | purchase_kind | `purchase`／`harvest` |
| document_number | text | unique。`P-yyyyMM-nnn`／`H-yyyyMM-nnn` |
| purchase_date | date | 仕入日／収穫日 |
| delivery_date | date NULL | 納品日 |
| partner_id | uuid NULL FK partners | ヘッダの仕入先（旧 default_partner_id。NULL も旧のまま残す。§5 の集計は旧 MV と同じく NULL の伝票を除く） |
| rounding_method | rounding_method | 保存したときの端数処理（ヘッダに記録） |
| invoice_registration_confirmed | boolean | |
| memo, internal_memo | text NULL | |
| settlement_unit_id | uuid NULL FK settlement_units | 所属する支払。CHECK: 収穫なら NULL |
| voided_at | timestamptz NULL | 取消 |

- 索引: `(kind, purchase_date) WHERE voided_at IS NULL`／`(partner_id, purchase_date)`／`(settlement_unit_id)`／未算入用 `(partner_id) WHERE settlement_unit_id IS NULL AND voided_at IS NULL AND kind = 'purchase'`
- 旧: purchase_documents ＋ 最新のリビジョン。持たない列: `default_tax_category_id`（画面に出ない初期値なので、区分の既定から毎回出す）、`tax_excluded_total`（明細から集計する）

**`purchase_lines`**: 仕入の明細

| 列 | 型 | 制約・説明 |
|---|---|---|
| id | uuid PK | 保存をまたいで同じ ID |
| document_id | uuid FK CASCADE | |
| line_no | int | unique(document_id, line_no) |
| spec_id | uuid FK specs | idx |
| partner_id | uuid FK partners | 在庫キーの仕入先（旧 MV と同じく在庫はこの列で分ける）。idx(spec_id, partner_id) |
| gross_quantity | numeric(18,4) NULL | 総数量。CHECK ≠ 0 |
| inbound_quantity | numeric(18,4) | 入庫数量（在庫の正）。CHECK ≠ 0 |
| quantity | numeric(18,4) NULL | 清算数量。**NULL＝清算重量が未確定**（仕入の伝票で重量清算の区分の行だけ NULL になれる。use case で守る）。CHECK ≠ 0 は旧データが満たすときだけ（§6.5） |
| unit_price | numeric(18,4) | 収穫では原価単価 |
| unit_price_tax_mode | unit_price_tax_mode | |
| applied_unit_price_id | uuid NULL FK unit_price_exceptions | |
| tax_category_id | uuid FK | |
| line_amount | integer NULL | 数量×単価を端数処理した額。CHECK: `(quantity IS NULL) = (line_amount IS NULL)` |
| memo, internal_memo | text NULL | |

- 旧: 最新リビジョンの purchase_lines（ID はそのまま）。未確定は旧では `quantity = 0` で表していた。新では、旧の判定（`isLineWeightUnconfirmed`: 区分が重量清算かつ quantity = 0。伝票の状態は仕入区分＝仕入のときだけ）に当たる行だけを NULL にする。収穫と標準方式の行は値を変えない

**`purchase_line_auxiliaries`**: line_id（FK CASCADE）, auxiliary_quantity_type_id, name, unit_name（名称と単位のスナップショット）, quantity numeric(18,4)。`unique(line_id, auxiliary_quantity_type_id)`。旧: purchase_line_auxiliaries（name_snapshot を name に改名）。

**`purchase_document_versions`**: id, document_id（FK RESTRICT）, version, change, snapshot jsonb, created_at, created_by。`unique(document_id, version)`。旧: purchase_document_revisions の全件（id は旧のリビジョン ID、version は revision_number）。

### 4.3 販売（4）

**`sales_documents`**（監査・版）: id, document_number（unique。`S-`）, sales_date, customer_id（FK partners）, rounding_method, shipping_status, memo, internal_memo, settlement_unit_id（NULL。所属する請求）, voided_at。

- 索引: `(sales_date) WHERE voided_at IS NULL`／`(customer_id, sales_date)`／`(settlement_unit_id)`／未出荷用 `(sales_date) WHERE shipping_status = 'pending' AND voided_at IS NULL`／未算入用 `(customer_id) WHERE settlement_unit_id IS NULL AND voided_at IS NULL`
- 旧: sales_documents ＋ 最新のリビジョン。仕入と同じく `default_tax_category_id` と `tax_excluded_total` は持たない

**`sales_lines`**

| 列 | 型 | 制約・説明 |
|---|---|---|
| id, document_id, line_no, spec_id | | 仕入と同じ |
| source_partner_id | uuid NULL FK partners | 在庫キーの仕入先。idx(spec_id, source_partner_id) |
| quantity | numeric(18,4) | CHECK ≠ 0 |
| unit_price, unit_price_tax_mode, applied_unit_price_id, tax_category_id | | 仕入と同じ |
| surcharge_type_id | uuid NULL FK surcharge_types | 加算区分 |
| surcharge_name | text NULL | 加算区分の名称のスナップショット |
| surcharge_unit_price | integer NULL | CHECK: 加算の 3 列は全部 NULL か、区分と単価がそろってある |
| line_amount | integer | 数量×（単価＋加算単価）を端数処理した額 |
| memo, internal_memo | text NULL | |

- 旧: 最新リビジョンの sales_lines。`apply_surcharge` が false の行は加算の 3 列を NULL にする。`surcharge_amount` は持たない（`rules/` で毎回出す。WinUI も画面で計算し直していた）

**`sales_line_auxiliaries`**、**`sales_document_versions`**: 仕入と同じ形。

### 4.4 請求・支払と入出金（9）

**`settlement_units`**（監査・版）: 請求／支払の今の状態

| 列 | 型 | 制約・説明 |
|---|---|---|
| id | uuid PK | `unique(id, side)`（充当と繰越の複合 FK に使う） |
| side | settlement_side | `receivable`＝請求、`payable`＝支払 |
| unit_number | text | unique。`INV-`／`PAY-` |
| partner_id | uuid FK | |
| name | text | |
| issue_date | date | 発行日 |
| transfer_due_date | date NULL | CHECK: 請求なら NOT NULL かつ ≥ issue_date。支払なら NULL |
| seal_choice | seal_choice | |
| delivery_status | delivery_status | |
| memo, internal_memo | text NULL | |
| print_layout | jsonb NOT NULL | 印刷内容調整の今の値（§4.4.2） |
| documents_total, adjustments_total, tax_total, clearing_amount, offset_amount, carryover_amount, target_amount | integer | **締めた金額**。最新の版の値の写しで、締め直すたびに版と同じ値を書く（一覧と集計で使う） |
| allocated_total, difference | integer | **入出金の状態**。その都度計算して書き戻す（F-013。版は足さない） |
| cash_progress | cash_progress | 同上 |
| needs_settlement | boolean | 同上（旧 reconciliation_status） |
| has_been_fully_settled | boolean | 同上（「一度入金済になった」の記録） |
| voided_at | timestamptz NULL | |

- 索引: `(side, issue_date) WHERE voided_at IS NULL`／`(partner_id, side)`／未決済用 `(side) WHERE voided_at IS NULL AND (cash_progress <> 'paid' OR needs_settlement)`
- 旧: settlement_units ＋ 最新のリビジョン

**`settlement_adjustment_lines`**: 調整項目の今の状態。id, unit_id（FK CASCADE）, line_no, spec_id（NULL）, name（「品目：規格」のスナップショット）, quantity numeric(18,4)（CHECK ≠ 0）, measure_unit_id（NULL）, unit_name, unit_price numeric(18,4), unit_price_tax_mode, sign adjustment_sign, amount int, tax_category_id, memo。旧: 最新リビジョンの settlement_unit_lines（ID はそのまま。amount_excluding_tax を amount に改名）。

**`settlement_unit_versions`**（締めの凍結）: id, unit_id（FK RESTRICT）, version, change, snapshot jsonb, migrated boolean（旧データから作った版）, created_at, created_by。`unique(unit_id, version)`。保存・自動の締め直し・印刷調整の保存のたびに 1 行足す。旧: settlement_unit_revisions の全件（§6.4）。

#### 4.4.1 凍結スナップショットの中身（印字の正本）

決まり: **最新の版の snapshot は、WinUI がその請求／支払の最新リビジョンを今印字する内容と同じ**。中身は印刷の組み立て（legacy-port の `settlement-print-assembler`、新では features の `rules/` に書き直したもの）が出す帳票 DTO のうち、伝票と締めから決まる部分。

| キー | 中身 |
|---|---|
| `format` | 1 |
| `header` | 番号・side・取引先 ID・名称・発行日・振込期日・印鑑・交付ステータス・メモ・内部メモ |
| `amounts` | documentsTotal, adjustmentsTotal, taxTotal, clearingAmount, offsetAmount, carryoverAmount, targetAmount, amountUnconfirmed |
| `taxBuckets` | `[{ taxCategoryId, name, ratePercent, taxExcluded, taxAmount, taxIncluded }]`。帳票の税額の正本。マスタを変えても書き換えない |
| `documents` | 帳票の伝票行（番号・日付・金額・未確定・メモ） |
| `lines` | 帳票の明細行（外税／内税、日付・納品日・品目・規格表示・仕入先・数量・単位・単価・金額・備考。マージと規格表示を当てた後。組み立てが消えた明細を指すマージ行・規格表示行を落とすのもそのまま） |
| `adjustments` | 帳票の調整行 |
| `offsets` | `[{ offsetId, amount }]`。その版の相殺の内訳（旧データの版は空） |
| `printLayout` | 締めた時点の print_layout |

印刷は最新の版の snapshot に、その時点で計算する値を合わせて組み立てる。合わせるのは WinUI が印刷のたびに読む値と同じもの: 取引先マスタ（名称・住所・電話・登録番号）、組織情報、相殺・繰越・入金累計・差額。印字する表示名はマスタの今の値を使う（WinUI と同じ。決定済み）。過去の版は書き換えないので、後から伝票を変えても、その版の内容は変わらない（Q-062）。

#### 4.4.2 print_layout の形

`{ mergeGroups: [{ id, sortOrder, displayDate, displayItemId, displayPartnerId, memo, showSpec, members: [{ documentId, lineId, specId, sourcePartnerId }] }], lineSpecs: [{ documentId, lineId, showSpec }] }`

- 表にせず JSON にする理由: ダイアログの「完了」でまとめて保存し、読むのは印刷とダイアログだけ。明細への FK を張ると、伝票の明細を消す処理が印刷調整に縛られる
- 明細の ID は保存をまたいで変わらない（§3.3）。消された明細を指すメンバーは、次の締め直しのときに取り除く

**`cash_entries`**: 入金と出金（追記と取消マーク）

| 列 | 型 | 制約・説明 |
|---|---|---|
| id | uuid PK | `unique(id, side)` |
| side | settlement_side | `receivable`＝入金（得意先）、`payable`＝出金（仕入先） |
| partner_id | uuid FK | |
| entry_date | date | 実際にお金が動いた日 |
| amount | integer | 符号付き。正＝入金／出金、負＝返金／返還。CHECK ≠ 0 |
| memo | text NULL | |
| replaces_entry_id | uuid NULL FK cash_entries | 打ち間違いを直したときの元の TX |
| cancelled, cancelled_at, cancelled_by | | §3.7 |
| created_at, created_by | | 操作した瞬間（業務日には使わない） |

- 索引: `(partner_id, side, entry_date)`／`(created_at)`（ホームの「直近の操作」）
- 旧: settlement_entries の kind 0・1

**`cash_allocations`**: 充当。id, side, cash_entry_id, settlement_unit_id, amount int（CHECK > 0）, allocation_date date, cancelled／cancelled_at／cancelled_by, created_at, created_by。

- 複合 FK `(cash_entry_id, side) → cash_entries(id, side)` と `(settlement_unit_id, side) → settlement_units(id, side)`。入金は請求にだけ、出金は支払にだけ充当できることを DB で守る
- 索引: `(settlement_unit_id) WHERE NOT cancelled`／`(cash_entry_id) WHERE NOT cancelled`
- 旧: settlement_allocations（receivable_unit_id と payable_unit_id を 1 列＋side にまとめる）

**`cash_refund_allocations`**: 返金充当・返還充当。id, side, source_entry_id, refund_entry_id, amount（CHECK > 0）, 取消の 3 列, created_*。複合 FK を 2 本張って同じ side にそろえる。CHECK: source ≠ refund。索引は source と refund にそれぞれ `WHERE NOT cancelled` の部分索引。旧: settlement_refund_allocations。

**`offsets`**: 相殺（論理）。id, partner_id, receivable_unit_id, payable_unit_id, offset_date date, 取消の 3 列, created_*。索引: `(receivable_unit_id) WHERE NOT cancelled`／`(payable_unit_id) WHERE NOT cancelled`。金額は世代の表に持つ。旧: settlement_entries の kind 2。

**`offset_generations`**: PK `(offset_id, generation)`, amount int（CHECK ≥ 0）, created_at, created_by。今の額は世代番号がいちばん大きい行の額。`is_latest` は持たない（前の行を書き換えずに足すだけで済む）。旧: settlement_offset_generations。

**`carryovers`**: 繰越。id, partner_id, side, from_unit_id, to_unit_id, amount int（CHECK > 0）, carryover_date date, 取消の 3 列, created_*。CHECK: from ≠ to。複合 FK `(from_unit_id, side)` と `(to_unit_id, side)` で同じ側にそろえる。索引は from と to。旧: settlement_entries の kind 3。

### 4.5 在庫（2）

**`inventory_adjustments`**（監査・版）: id, spec_id, partner_id（NULL。仕入先で分ける区分のときだけ入る）, reason adjustment_reason, quantity_before／quantity_after／quantity_delta numeric(18,4)（CHECK: delta = after − before）, memo, occurred_at timestamptz。索引: `(spec_id, partner_id)`／`(occurred_at)`。修正と削除は仕様どおり（削除は行を消す。§9 Q1）。旧: inventory_adjustments。

**`inventory_adjustment_auxiliaries`**: adjustment_id（FK CASCADE）, auxiliary_quantity_type_id, name, unit_name, before／after／delta。`unique(adjustment_id, auxiliary_quantity_type_id)`。旧: inventory_adjustment_auxiliaries。

### 4.6 採番・同時編集・バックアップ（3）

| 表 | 主な列 | 制約 | 旧 |
|---|---|---|---|
| `number_sequences` | scope number_scope, period text, last_value int | PK(scope, period)。CHECK: period は `^[0-9]{6}$` | number_sequences（id 列はなくす）。last_value は「旧の last_value」と「その scope・period の既存の伝票番号／請求・支払番号の連番の最大」の大きい方 |
| `edit_presences` | target_type presence_target, target_id uuid, user_id uuid, last_heartbeat_at | PK(target_type, target_id, user_id)。idx(last_heartbeat_at) | 移さない（3 分で消える一時的なデータ） |
| `backup_history` | started_at, finished_at NULL, status backup_status, file_name NULL, error_message NULL, schema_version text, created_by | idx(started_at) | backup_history（machine_id はなくし、file_path は file_name に、schema_migration_id は schema_version に。§9 Q2） |

## 5. 集計（MV をやめてビューにする）

| ビュー | 計算する中身 | 元にする表 | 置き換える MV |
|---|---|---|---|
| `inventory_balances` | 規格×仕入先※ ごとの「Σ入庫数量 − Σ販売数量 ＋ Σ調整の差異」。※区分が仕入先で分けないときは NULL（収穫も同じ規則。旧 MV どおり。§9 Q3）。在庫管理 ON の区分だけを数える | purchase_lines（仕入先は明細の partner_id）と purchase_documents（取消を除く。収穫を含む）、sales_lines と sales_documents（source_partner_id）、inventory_adjustments、specs・items・item_categories | inventory_balances |
| `inventory_balance_auxiliaries` | 同じキー×付帯数量区分の残。0 の行は出さない。名称と単位は max を取る（旧と同じ） | 各明細の付帯、inventory_adjustment_auxiliaries | inventory_balance_auxiliaries |
| `offset_amounts` | 相殺ごとの今の額（世代番号がいちばん大きい行） | offsets, offset_generations | （新設） |
| `cash_entry_balances` | 入金／出金 1 件ごとの請求充当・返金充当と、正の TX の未充当 | cash_entries, cash_allocations, cash_refund_allocations | （新設。旧 MV の中にあった CTE を外に出した） |
| `partner_activity_summaries` | 取引先ごとの未入金・未出金、未算入（外税／内税）、未充当入金／出金、件数、請求総額／支払総額 | partners, settlement_units, 仕入・販売の伝票と明細, cash_entry_balances | mv_partner_activity_summaries |
| `document_daily_totals` | 暦日×（仕入＋収穫／販売）の件数、外税明細の合計、内税明細の合計 | 仕入・販売の伝票と明細 | mv_document_daily_totals |

画面の結果を旧と同じにするための注意:

- 支払総額から「金額が未確定の支払」を除く判定: 旧は「所属する仕入伝票の明細に、重量清算の区分で quantity = 0 の行があるか」で見ていた。新は「所属する仕入伝票の明細に quantity IS NULL の行があるか」で見る（移行で NULL にするのは旧の判定に当たる行だけなので、移行時点では同じ結果）
- 仕入の件数と未算入は、旧 MV と同じく仕入区分＝仕入で、ヘッダの仕入先（partner_id）がある伝票だけを数える
- 未充当の式は旧 MV と同じにする（未リンクの返金があるときは「符号付き合計 − 請求充当」。Q-068）
- 旧の `amount_total` は外税の明細だけの合計（旧 `tax_excluded_total`）だった。新でも同じ値を外税の列に出し、内税は別の列に分ける。画面がどちらの列を使うかは、機能の計画で WinUI に合わせる
- 利用停止中の取引先と自社の取引先は除く（旧と同じ）

MV をやめる理由: 旧が MV にしたのは、デスクトップから取引先ごとに N+1 の問い合わせを投げていたため（ADR-0008）。Web では 1 文で集計する。伝票が数千件（明細は数万行まで）なら、索引込みで数十 ms 以内に収まる見込み。保存のたびの REFRESH も、REFRESH の付け忘れで集計が古くなる危険も、なくなる。

見直す条件: 本番に近いデータで、ホームの集計 1 文が 200 ms を超えたら、その集計だけを MV（保存時に REFRESH）か要約の表に戻す。

## 6. 移行の対応表

### 6.1 旧の表ごとの移し先（旧は 40 表＋MV 4 つ）

| 旧（`legacy.`） | 移し先 | 変換 |
|---|---|---|
| partners | partners | 列はそのまま。監査列を足す |
| units, tax_categories, consumption_tax_rates, rounding_rules, item_categories, surcharge_types, auxiliary_quantity_types, unit_price_exceptions | 同じ名前 | enum を変える（§6.2）。created_at／updated_at は移行した時刻 |
| items, specs, stock_thresholds | items, specs | 閾値は、spec_id が NULL の行を items に、ある行を specs に入れる（low_quantity を stock_low に、max_quantity を stock_max に） |
| company_profiles | company_profile | 1 行にする（2 行以上あれば止める）。seal_* を round_seal_* に改名 |
| purchase_documents ＋ purchase_document_revisions（最新） | purchase_documents | §6.3 |
| purchase_lines, purchase_line_auxiliaries（最新リビジョンの行） | 同じ名前 | document_id は論理 ID。line_no は sort_order + 1。旧の未確定の判定（§4.2）に当たる行だけ quantity と line_amount を NULL にする |
| purchase_document_revisions（全件）とその子 | purchase_document_versions | §6.3 |
| sales_documents, sales_document_revisions, sales_lines, sales_line_auxiliaries | sales_* | 仕入と同じ。apply_surcharge が false の行は加算の 3 列を NULL にする |
| settlement_units ＋ settlement_unit_revisions（最新） | settlement_units | §6.4 |
| settlement_unit_lines（最新リビジョンの行） | settlement_adjustment_lines | ID はそのまま |
| settlement_unit_revisions（全件）, settlement_unit_document_refs, settlement_unit_tax_buckets, settlement_unit_lines, settlement_unit_offset_refs | settlement_unit_versions | §6.4 |
| settlement_print_merge_groups, settlement_print_merge_members, settlement_print_line_specs | 最新リビジョンの分は settlement_units.print_layout。全リビジョンの分は各版の snapshot.printLayout | |
| settlement_entries（kind 0・1） | cash_entries | kind を side に。primary_partner_id を partner_id に。is_cancelled を cancelled に |
| settlement_entries（kind 2） | offsets | entry_date を offset_date に。receivable_unit_id と payable_unit_id はそのまま |
| settlement_entries（kind 3） | carryovers | carryover_from_unit_id／carryover_to_unit_id を from_unit_id／to_unit_id に。side は元の請求／支払の side |
| settlement_allocations | cash_allocations | 単位の列 2 本を settlement_unit_id ＋ side に。allocation_date が `-infinity` なら入金日にする（Q-068）。created_at が `-infinity` なら入金 TX の created_at にする |
| settlement_refund_allocations | cash_refund_allocations | side は元の TX の side |
| settlement_offset_generations | offset_generations | is_latest はなくす。created_at は相殺の created_at（旧には時刻が無い） |
| inventory_adjustments, inventory_adjustment_auxiliaries | 同じ名前 | reason を enum に。created_at は occurred_at |
| number_sequences | number_sequences | id はなくす。scope を enum に。last_value は §4.6 のとおり既存の番号の最大と比べて大きい方にする |
| backup_history | backup_history | machine_id はなくす。file_path は最後の要素だけを file_name に |
| edit_presences | 移さない | |
| edit_logs | 捨てる | アプリが一度も書いていない（Q-033） |
| `__EFMigrationsHistory` | 捨てる | 移さない |
| MV 4 つ | 照合にだけ使う | ダンプから `legacy` スキーマに戻し、照合の前に REFRESH する。§5 のビューに置き換える |

`app_environment`・`debug_fixture_*`・`settlement_unit_carryover_refs` は今の DB に無い（`drizzle-kit pull` の結果に出てこない。繰越参照は WinUI でも作らなかった。G-03）。もしあれば、改名だけして移さない。

### 6.2 enum の対応（範囲外の値があれば移行を止める。CASE の ELSE で例外を投げる）

| 旧の列 | 旧の値 → 新の値 |
|---|---|
| purchase_documents.kind → purchase_kind | 0 purchase, 1 harvest |
| rounding_rules.target → rounding_target | 0 payable, 1 receivable |
| rounding_rules.method・伝票の rounding_method → rounding_method | 0 floor, 1 ceiling, 2 round_half_up |
| item_categories.purchase_pricing_mode → pricing_mode | 0 standard, 1 weight_settlement |
| 明細と調整行の unit_price_tax_mode | 0 exclusive, 1 inclusive |
| sales shipping_status | 0 pending, 1 shipped |
| settlement_units.kind → settlement_side | 0 receivable, 1 payable |
| delivery_status | 0 undelivered, 1 delivered, 2 needs_redelivery |
| cash_progress | 0 unpaid, 1 partial, 2 paid |
| reconciliation_status → needs_settlement（boolean） | 0 false, 1 true |
| seal_choice | 0 round, 1 square, 2 none |
| settlement_unit_lines.sign → adjustment_sign | 0 add, 1 subtract |
| settlement_entries.kind | 0 → cash_entries（receivable）, 1 → cash_entries（payable）, 2 → offsets, 3 → carryovers |
| inventory_adjustments.reason → adjustment_reason | 0 stocktake, 1 discard, 2 weight_change, 3 other |
| backup_history.status → backup_status | 0 succeeded, 1 failed |
| number_sequences.scope → number_scope | 'P' purchase, 'H' harvest, 'S' sales, 'INV' invoice, 'PAY' payment |
| edit_presences.target_type → presence_target（新しく使うだけ） | purchase, sales, settlement_unit, company, partner, item_category, item, unit, tax_category, tax_rate, rounding |

### 6.3 伝票（仕入・販売）

| 規則 | 内容 |
|---|---|
| 今の状態 | 論理行の ID・番号・created_at と、`is_latest` のリビジョンのヘッダの列。version は最新の revision_number。最新のリビジョンが `is_void` なら、voided_at にそのリビジョンの created_at を入れる。updated_at は最新のリビジョンの created_at |
| 所属 | settlement_unit_id は旧の current_settlement_unit_id |
| 明細 | 最新のリビジョンの明細と付帯（ID はそのまま） |
| 仕入先 | ヘッダの partner_id は旧 default_partner_id をそのまま（NULL も）。明細の partner_id もそのまま |
| 版 | リビジョン 1 件を versions の 1 行にする。id は旧のリビジョン ID、version は revision_number。change は、revision_number が 1 なら created、is_void なら voided、それ以外は updated。snapshot は、そのリビジョンのヘッダ・明細・付帯から §3.9 の形で組む。created_at はリビジョンの created_at |

### 6.4 請求／支払

| 規則 | 内容 |
|---|---|
| 今の状態 | 論理行と最新のリビジョン。金額の列と状態の列は、最新のリビジョンの値をそのまま入れる（計算し直さない）。has_been_fully_settled は論理行から取る。version は revision_number |
| 調整行と印刷調整 | 最新のリビジョンの lines を settlement_adjustment_lines に、print_* を print_layout に入れる |
| 版の凍結（最新） | **SQL ではなく TypeScript の移行スクリプト**で作る。`legacy` スキーマの表から legacy-port の入力（store 相当）を組み、`settlement-print-assembler` をそのまま通した結果を §4.4.1 の形にする。リビジョン ID が NULL の参照、今のデータに無い明細を指すマージ行・規格表示行の扱いも、組み立ての処理がするとおりにする（prune をそのまま使う）。migrated = true |
| 版の凍結（古い版） | 同じ組み立てで入力がそろう版はそれで作る。そろわない版は header・amounts・taxBuckets（旧の列と tax_buckets）だけの snapshot にし、migrated = true で区別する |
| legacy-port | 移行スクリプトが使うので、切替が済むまで消さない（台帳の「移し終えたら消す」より後） |

### 6.5 移行の前に確かめること（読むだけ。満たさなければ止めて依頼者に聞く）

| 確かめること | 理由 |
|---|---|
| default_partner_id が NULL の仕入伝票の件数（報告だけ） | 集計で除かれる伝票を依頼者が知っておくため（旧も同じく除く） |
| 単価に、小数第 5 位以下を持つ値が無い | `numeric(18,4)` に入れるため |
| 印影の大きさが `numeric(6,2)` に収まる | |
| 未確定の判定に当たらない quantity = 0 の行（収穫・標準方式）の件数 | 値は変えないので、数量 ≠ 0 の CHECK を付けられるかの判断に使う |
| number_sequences の last_value が、既存の番号の連番の最大より小さい scope・period | 新しい採番が既存の番号とぶつからないように |
| 新しい CHECK（取引先の役割・登録番号・区分のフラグ・振込期日・閾値・数量 ≠ 0・加算の 3 列）を旧データが満たす | 満たさない行があれば、直すか CHECK を見送るかを決める |
| どの論理行にも `is_latest` がちょうど 1 件ある | |
| 相殺の TX に receivable と payable の両方の単位があり、世代が 1 件以上ある | |
| 相殺ごとに `is_latest` の世代がちょうど 1 件で、それが世代番号の最大 | 新は世代番号の最大を今の額にする（§5 `offset_amounts`） |
| 最新リビジョンの請求／支払が参照する伝票（settlement_unit_document_refs）と、伝票の current_settlement_unit_id が食い違わない | 新は伝票の settlement_unit_id で所属を引く（§5 の未確定の判定） |
| 組織情報が 1 行以下 | |
| 1 つの伝票が、請求／支払の高々 1 つに属し、属する先の側が正しい（仕入なら支払、販売なら請求） | |
| 印刷マージのメンバーと規格表示のうち、今のデータに無い明細を指すものの件数（報告だけ） | 組み立ての prune と同じ規則で外す（§6.4） |
| 充当日と作成時刻が `-infinity` の行の件数 | Q-068 の補い方の対象 |

### 6.6 移行の後に確かめること

すべて移行と同じトランザクションの中で流す（スナップショットの作成と zod の検証も同じトランザクション。§7）。1 つでもずれたら例外を投げ、移行全体を戻す。

| 照合 | 方法 |
|---|---|
| 行数 | 表ごとに旧と新の件数が同じ（伝票は論理行の数、明細は最新リビジョンの明細の数、版はリビジョンの数、入出金・相殺・繰越は entries の kind ごと、充当・返金充当・世代・棚卸・マスタ） |
| 取引先ごとの金額 | `legacy.mv_partner_activity_summaries` を REFRESH し、`partner_activity_summaries` と全列が一致する |
| 請求／支払ごとの金額 | 金額の 7 列と状態の列が、旧の最新リビジョンと一致する。最新の版で、税バケットの税額の合計が tax_total と、表示用税込の合計が clearing_amount と一致する |
| 版ごとの金額 | 各版の taxBuckets が旧の tax_buckets と行ごとに一致する |
| 伝票ごとの金額 | 明細の金額の合計（外税・内税それぞれ）が、最新のリビジョンと一致する |
| 在庫 | `legacy.inventory_balances` と付帯の MV を REFRESH し、規格×仕入先（×付帯区分）ごとに一致する |
| 日ごとの実績 | `legacy.mv_document_daily_totals` と一致する |
| スナップショット | 全部を zod で検証する。全部の請求／支払について、新の印刷（最新の版の snapshot ＋その時点の値）で作った帳票 DTO が、legacy-port の組み立てに旧データを入れた DTO と一致する |
| 採番 | 全 scope・period で last_value ≥ 既存の番号の連番の最大 |

## 7. 切り替えの手順

新しい Supabase プロジェクトを作り、そこへ入れ直す。旧のプロジェクトには何も書かない（依頼者の決定 2026-12-05）。旧のデータは pg_dump で持ち込む（JSON や 2 つの DB をつなぐ方法は使わない）。

道具は 3 つに分ける:

- **マイグレーション**（`drizzle/`。`db:migrate`）: 新しいスキーマだけ（enum・表・ビュー・トリガー・RLS・anon／authenticated の権限の取り消し）。旧のことは知らない。空の DB でそのまま通る
- **種まき**（Q-039。固定 GUID、`ON CONFLICT DO NOTHING`）: 新規の導入とテストでは単独で流す。切替では移行のトランザクションの最後に流す（旧に同じ GUID の行があれば、旧の値が残る）
- **移行スクリプト**（TypeScript。切替のときだけ使う）: `legacy` スキーマから `public` へ、**1 トランザクション**で INSERT … SELECT（§6）→ 請求／支払のスナップショット（§6.4）→ 種まき → 採番の合わせ込み（§4.6）→ 照合（§6.6。ずれたら例外）→ COMMIT。どこかで失敗したら全部戻り、新しい表は空のまま残る。これは必須

旧を `legacy` スキーマに入れる手順（計画でコマンドに落とす）: 旧のプロジェクトから `public` スキーマだけを `pg_dump`（所有者と権限は含めない）→ 新しいプロジェクトの作業用のスキーマに戻してから `legacy` に名前を変える。そのあと `db:migrate` で `public` に新しいスキーマを作る。手順は手元で、旧の DB（WinUI の docker）を使って同じように通す。

- 移行スクリプトは **Postgres に直接つなぐ**（Hyperdrive や Supavisor のトランザクションプールを通さない）。トランザクションの中で `SET LOCAL statement_timeout = 0`
- Auth のユーザーは新しいプロジェクトで作り直す（WinUI は Auth を使っていないので、移すものは無い）
- Storage の会社の画像（WinUI の `CompanyAssetWarmup` などが使う）は、旧のバケットから新しいバケットへ同じパスでコピーする

| 段 | やること | 戻し方 |
|---|---|---|
| 0 リハーサル | 本番のダンプで、新しいプロジェクト（またはその代わりの手元の DB）に 3〜5 を通し、時間を測る。新しいスキーマで E2E を通す。何度でもやり直せる | — |
| 1 準備 | 依頼者が新しい Supabase プロジェクトを作る。Auth のユーザーを作る | 新しいプロジェクトを消す |
| 2 止める | お客さまが全 PC で WinUI を閉じてアンインストールする（運用の手順。依頼者が確認済み） | WinUI を入れ直す |
| 3 ダンプ | 旧のプロジェクトから pg_dump を取り、依頼者の手元にも残す。新しいプロジェクトの `public` に戻し、`cutover prepare` で `legacy` にしてから `cutover migrate` で新しいスキーマを作る | — |
| 4 移行 | 移行スクリプトを直接の接続で流す。Storage の画像をコピーする | 自動で戻る。直してから流し直す |
| 5 確かめる | 依頼者が Hyperdrive・`NEXT_PUBLIC_SUPABASE_URL`・publishable key などを新しいプロジェクトに向けて、Web 版をデプロイし、読むだけの確認をする（一覧・在庫・ホーム・帳票のプレビューを数件） | 新しいプロジェクトを捨て、WinUI を入れ直す（旧のプロジェクトは手つかず） |
| 6 引き返せない点 | 利用者が Web 版で業務の書き込みを最初にした時点 | これより後に戻すなら、Web で書いた分を旧へ手で入れ直すしかない |
| 7 片付け | 旧のプロジェクトは、§9 Q4 の期間が過ぎるまで残す（書き込みはしない）。新しいプロジェクトの `legacy` スキーマは、確かめ終えたら依頼者の確認のうえで消す（旧のプロジェクトが控えになる） | — |

## 8. 土台への影響

| 場所 | 今 | これから |
|---|---|---|
| `platform/db/schema.ts`・`relations.ts` | `drizzle-kit pull` の生成物 | 手で書くスキーマを正にする。マイグレーションは `drizzle-kit generate` で `drizzle/` に作る。`pnpm db:pull` と `scripts/db-pull-clean.mjs` をやめ、`db:generate`・`db:migrate` を置く。`drizzle.config.ts` も合わせて変える |
| `platform/tx/revision.ts` | 論理行を FOR UPDATE で取り、`is_latest` を切り替え、次の番号を返す | `version.ts` にする。`bumpVersion(tx, root, id, expected)` は UPDATE … WHERE version = … RETURNING で上げ、0 行なら conflict を投げる。`appendVersion(tx, kind, id, version, change, snapshot)` は版の行を足す。新規は version 1 で INSERT し、版 1 を足す |
| 請求／支払の締め | リビジョンの行と子をコピーする | `features/settlements/server` に `closeSettlementUnit`（金額の列の書き戻し＋凍結した版の行）を置く。所属伝票の保存からはこれを呼ぶ。入出金の状態の書き戻し（F-013）は別の関数にする |
| `platform/tx/run-in-transaction.ts` | `markRefresh` と MV の REFRESH、伝票番号の一意違反でのやり直し | `markRefresh` と `MaterializedView` 型を消す。やり直しも消す: 切替後に書くのは Web 版だけで、採番は 1 文の upsert なので並行してもぶつからない。last_value は移行で既存の番号の最大以上にしてある（§4.6）。ぶつかる原因だった WinUI の「読んでから足す」採番はもう無い。代わりに `set_config('app.user_id', …)` を入れる（ctx に userId を渡す） |
| `platform/tx/number-sequence.ts` | id 列があり、scope は文字列 | id を外し、scope を enum にする。`NUMBER_UNIQUE_CONSTRAINTS` を消す |
| `platform/presence` | machine_id にユーザー ID を文字列で入れる | user_id（uuid）と target_type（enum）にする |
| `REVISION_UNIQUE_CONSTRAINTS`・`pg-errors` | 旧の索引の名前 | 版の `unique(親, version)` の名前にする。楽観ロックは `bumpVersion` で先に分かるので、一意違反は念のための網として扱う |
| `features/masters`（区分の一覧） | 旧のスキーマ | 新しいスキーマに合わせて直す（お手本） |
| 結合テスト | 手元の DB（WinUI の docker、EF 適用済み） | 空の Postgres に `db:migrate` と種まきをしてから流す。切替のリハーサル用に、WinUI の docker のダンプを `legacy` に戻した DB で移行スクリプトを通すテストを 1 本置く |
| `legacy-port/` | 機能を作るたびに消していく | 印刷の組み立てとその入力は、移行スクリプトが使うので切替が済むまで残す |
| 規約 `platform.md` | P1 は pull、P2 はマイグレーションを作らない | P1: スキーマは `schema.ts` が正。変更は generate したマイグレーションで入れ、生成された SQL を読んでからコミットする。適用済みのマイグレーションは直さない。P2: 本番への適用は依頼者が手元から行う |
| 規約 `features.md` | F5 は markRefresh、F6 は beginRevision | F5 から markRefresh を消す。F6 は `bumpVersion` ＋ `appendVersion`、請求／支払は `closeSettlementUnit`。スナップショットの形は `rules/` に zod で 1 つだけ定義する |
| AGENTS.md・ADR 004（data-guard） | 共有 DB のスキーマを変えない。Drizzle のマイグレーションを作らない | Web がスキーマを持つので、マイグレーションは作ってよい。本番（新しいプロジェクト）への適用と `legacy` スキーマの削除は、依頼者の確認のうえで行う。旧のプロジェクトには書かない。data-guard の hook もこれに合わせる |
| ADR | — | 009 スキーマを Web が持つ（新しいプロジェクトへの一括切替）。010 版の持ち方 A（今の状態＋追記するスナップショット、請求／支払の凍結） |
| server の土台の設計 | §3（WinUI と同じ表を読み書きする）・§5.3〜5.5 | この設計で置き換える。§5.4 の F-013（計算だけの書き戻しでは版を足さない）は残る |

## 9. 依頼者が決めたこと（2026-12-05）

- 印字する表示名（品目・規格・単位・取引先の名称と住所・組織情報）は、マスタの今の値を使う。WinUI の印刷も、印刷するときに取引先マスタを読む（legacy-port `settlement-print-assembler` の `partner?.address` など）。だから WinUI と同じになる
- Q1 棚卸の修正と削除: 仕様どおりにする。修正は上書きし、削除は行を消す。履歴は残さない（WinUI と同じ。Q-062 の対象外で、在庫の結果も変わらない）
- Q2 バックアップ（SPEC-008）: 業務データの JSON をブラウザにダウンロードさせ、`backup_history` に記録する。Supabase のバックアップには任せない
- Q3 収穫の在庫キー: 旧 MV（今の動き）に合わせる。収穫も区分のフラグに従い、分けない区分では仕入先を NULL にする。harvest.md と食い違うので、WinUI 側の未決に Q-072 として載せた（harvest.md を直すかはそちらで決める）
- Q4 旧のデータ: 旧の Supabase プロジェクトを切替から 3 か月残し、その後で消す（消すときは依頼者が確認する）。新しいプロジェクトの `legacy` スキーマは、確かめ終えたら消してよい
- 切り替えの方法: 新しい Supabase プロジェクトを作って入れ直す。旧のデータは pg_dump で持ち込む（§7）
