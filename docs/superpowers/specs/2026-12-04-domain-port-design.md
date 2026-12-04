# domain の移植 設計書

- 日付: 2026-12-04
- 状態: 承認済み（2026-12-04）
- 上位の設計: `2026-12-03-farmflow-web-architecture-design.md`（§5.2 レイヤ、§8 テスト方針）
- 規約: `docs/conventions/domain.md`（D1〜D5）、`docs/conventions/server.md`（S1〜S5）

## 1. 意図

WinUI 版 `../FarmFlow/FarmFlow.Domain` の業務ロジック（金額・税・端数・単価・在庫・清算・通知・採番規則・帳票 DTO）を `src/domain/` に移す。**業務ロジックは変えず、Web アプリ（Cloudflare Workers 上の Next.js）に合う形にする**（依頼者 2026-12-04）。

正しさの基準は「WinUI 版と同じ入力で同じ結果」。WinUI 版 `FarmFlow.Domain.Tests` を同じ入力・同じ期待値で移植し、それが通ることで示す。

## 2. ゴール／非ゴール／アンチゴール

**ゴール**
- 後続の画面（マスタ → 仕入／収穫 → 在庫 → 販売 → 請求／支払 → ダッシュボード → 印刷）が呼ぶ計算と業務ルールが `src/domain/` に揃い、移植したテストが通る
- 金額・数量の表し方と、store に頼る処理の置き方が決まり、お手本と ADR になる

**非ゴール（この作業ではやらない）**
- UseCases（6 ファイル）の移植。server 層の担当で、各画面の段階で書く
- DB からの読み込み・DB への書き戻し（WinUI 版 `EfAppDataStore` 相当）。各画面の段階で server に書く
- 印刷の HTML／テキスト（WinUI 版 `FarmFlow.Printing` の `SettlementPrintHtml`・`SettlementPrintText`）。印刷の段階（設計書 §5.6）で扱う。帳票 DTO の組み立て（`SettlementPrintAssembler`）は domain に入れる
- 画面

**アンチゴール（動いても失敗）**
- 金額・税・在庫・清算の結果が WinUI 版と 1 円・1 単位でもずれる
- 移植の都合で業務ルールを変える（式の順序・端数の回数・既定値を含む）
- 浮動小数で金額・数量を計算する

## 3. 制約（WinUI 版の調査結果）

- 金額・マスタの規定単価は DB・C# とも**円の整数**（`integer` / `int`）。小数を持つのは数量 `numeric(18,4)`、税率 `numeric(5,2)`、**明細の単価**（仕入・販売・請求／支払の調整。DB は桁指定なしの `numeric`、C# は `decimal`。用語集と Q-017 で「正負・小数可」）
- 小数が出る計算は 3 種類で、どれも「1 回掛けるか割って、すぐ円に丸める」:
  1. 数量 × 単価 → 丸め（`DocumentAmountService`）
  2. 税込換算と税額の逆算。÷(100+税率) は割り切れない（`SettlementTaxService.ComputeBucketAmounts`）
  3. 金額 ÷ 数量 で単価の逆算（`SettlementPrintMergeService.UnitPriceFromTotals`）
- 丸めは `MoneyRounding.Round` の 3 方式（Floor／Ceiling／Round の AwayFromZero）。負の値は Floor が −∞ 方向、Ceiling が +∞ 方向（C# と同じ）
- postgres.js は `numeric` を文字列で返す
- Services 23 ファイルのうち 12 ファイルが `IAppDataStore` を引数に取る。最大の `SettlementBalanceService`（テスト 49 件）は store への呼び出しが 90 か所あり、`Find…`／`Query…` で読み `Upsert…` で書き戻す
- WinUI 版のメモリ上の store `InMemoryAppDataStore`（`FarmFlow.Infrastructure/Mock/MockDataStore.cs`、1,296 行）は Upsert のときに業務ルールを動かす（例: `UpsertSettlementUnit` は振込期日の正規化、採番が要るかの判定と採番、清算の再計算の連鎖）。本番の `EfAppDataStore` はこれを継承し、採番（`NextSettlementUnitNumber`）や保存を DB 向けに上書きしている
- domain の一部が `DateTime.Today` を直接読む（`DashboardPeriodRules`・`NotificationCenterService`・`SettlementAutoCreateService`・`SettlementPrintAssembler`・`SettlementTaxService`、store の Upsert）
- テストの数: `[Fact]` 305、`[Theory]` 8（`InlineData` 44 行）。上位設計書 §8 の「187 件」は古い。移植対象の件数は計画で数え、§8 を直す

## 4. 検討したアプローチ

### 4.1 金額・数量の表し方

| 案 | 内容 | 長所 | 短所 |
|---|---|---|---|
| A. decimal.js | C# の decimal に近いライブラリで計算 | 式をほぼそのまま写せる | 依存が増える。数量がオブジェクトになり合計・比較もメソッド。精度の初期値 20 桁を C# の 28 桁に合わせる設定が要る |
| B. 固定の倍率の整数で持つ | 円は整数、数量は 1 万倍、税率は 100 倍の整数 | 依存なし | 明細の単価は桁の上限がないため、倍率を固定すると細かい単価を受け付けなくなり、業務ルールが変わる。不採用 |
| **B′. 値と桁数の組で持つ（採用）** | `bigint` の整数と小数点以下の桁数の組（例: 12.345 → 12345 と 3 桁）。足し算・掛け算は誤差なし、割り算は円に丸めるときだけ整数どうしで行う | 依存なし。数量・税率・単価を 1 つの形で扱える。DB の文字列と誤差なく相互変換できる | 文字列との変換・四則の一部・比較・丸めを自前で書く（数十行とテスト）。見た目が C# から少し離れる |

**採用: B′**（依頼者 2026-12-04）。最初は B を採用したが、レビューで明細の単価に小数の桁の上限がないと分かり、B′ に切り替えた。小数が出る計算は 3 種類だけで、依存を足して数量・単価を扱う全箇所をオブジェクトにするほどではない。

### 4.2 store に頼る処理の置き方

| 案 | 内容 | 長所 | 短所 |
|---|---|---|---|
| X. 全件をメモリに載せる | WinUI 版と同じく一式を読み、domain に渡す | そのまま写せる | リクエストごとに一式を読むのは Workers に向かない |
| Y. 計算だけ domain、読み書きは server に書き直す | domain は純粋関数だけ | D1 を緩めずに済む | 清算の作り直しになり、業務ロジックが変わるおそれ。清算のテストの多くが結合テストになる |
| **W. 必要な範囲だけメモリに載せる（採用）** | domain にメモリ上の store（Upsert 時の業務ルール込み）を移植。server はユースケースごとに必要な範囲だけ DB から読んで渡し、domain が変えた行を 1 トランザクションで書き戻す | ロジックとテストをそのまま写せる。読む量はユースケースの範囲に限られる | D1 を緩める。範囲の決め方を画面ごとに server で書く |

**採用: W**（「業務ロジックは変えず Web に最適化」の依頼者方針 2026-12-04 を受けた提案者の判断）。

## 5. 決定事項

### 5.1 数の表し方（案 B′）

- 円（金額・マスタの規定単価・付加単価）: `number`（整数）。DB の `integer` と同じ範囲
- 小数を持つ値（数量・税率・明細の単価）: 「`bigint` の整数と小数点以下の桁数」の組で持つ十進の値（以下、十進値）
  - 足し算・引き算・掛け算は誤差なく計算する（掛け算は整数どうしを掛け、桁数を足す）
  - 比較は桁数を揃えてから整数で比べる
  - 割り算は値を作らない。「分子と分母」のまま丸めの関数に渡し、円の整数にするときだけ割る（例: 税額 = 税込 × 税率 ÷ (100+税率) を、分子・分母の整数として丸める）
  - 円の整数と十進値の混ぜ算（例: 数量 × 円の単価）は、円を桁数 0 の十進値として扱う
- 丸めは「分子・分母」を受けて 3 方式で円の整数を返す関数 1 つに集める（`MoneyRounding` の移植先）。正確な有理数の丸めになる
  - C# の decimal は 28〜29 桁で、割り算の結果をそこで丸める。結果の差は、商が整数から 10^-26 以内のときだけ生じ得る。実務の値では起きないとみなし、移植したテストで確かめる
- 文字列との変換（DB の `numeric` の文字列 ↔ 十進値、入力の解析、表示の書式）は浮動小数を経由しない。DB に書くときは、WinUI 版と同じ桁の文字列にする（数量は `numeric(18,4)` に収まる値）
- 十進値は専用の型にし、`number` と混ぜて `+`・`*`・比較をすると型エラーになるようにする（`number` のまま小数を計算する誤りを防ぐため。規約 D5 にも書く）
- 十進値の型と演算は domain に置く。C# に対応する型がないので、ファイル冒頭のコメントに「Web 版のみ（C# の decimal の代わり）」と書く
- 規約 D5 の「扱い方はお手本で決める」を、この節の内容とお手本ファイルで埋める

### 5.2 store（案 W）

- domain に以下を移す（D3 の 1 対 1 で名前を追えるようにする）
  - `IAppDataStore` の口のうち、domain の Services が実際に呼ぶメソッド
  - `InMemoryAppDataStore` の、domain の Services とテストが頼る振る舞い（Upsert 時の正規化・採番判定・再計算の連鎖を含む）
- domain の store は、Upsert された行を記録する。server はそれを見て DB に書き戻す
- 採番: WinUI 版は本番で `number_sequences` から採番する（`EfAppDataStore.NextSettlementUnitNumber` の上書き）。domain の store は採番を外から差し替えられる形にし、テストでは WinUI 版メモリ版と同じ採番、本番では server が `number_sequences` を使う。具体的な受け渡し（server が先に番号を確保するか、書き戻し時に振るか）は請求／支払の段階で決める（その時点で `EfAppDataStore` の採番の順序と結果が変わらないことを確かめる）
- どの範囲を読み込むか（例: 1 取引先の請求・支払・入出金・消込）は、画面ごとに server で決める
- **正は本番の振る舞い（`EfAppDataStore`）**（提案者の判断）。`EfAppDataStore` がメモリ版を上書きしている箇所のうち業務ルールにあたるもの（`UpsertSettlementUnit` で FK に紐づく伝票を `DocumentIds` に足すかの判定と再計算の順序、`UpsertPurchase`／`UpsertSales` でカスケードを止めて保存してから再計算する流れ、`Remove*` が物理削除ではなく void になること）は、domain の store に取り込む。DB からしか分からない入力（FK に紐づく伝票の ID など）は、server が読み込み時に store へ渡す。メモリ版と EF 版で振る舞いが違う箇所は、計画で一覧にして、どちらを写したかを記録する。本番と同じ結果になることは、server の結合テスト（S4 のゴールデン）で確かめる
- **読み込んでいない範囲は例外にする**（提案者の判断）。store は、何を読み込んだか（どの表を全件、どの表を範囲つきで）を持つ。読み込んでいない表や範囲への `Find…`／`Query…` は、null や空の結果を返さず例外を投げる。範囲が足りないと黙って結果が減り、金額がずれるため
- **集計の読み込みは server が MATVIEW／SQL から渡す**（提案者の判断）。`GetInventoryBalances`・`QueryPartnerActivitySummaries`・`QueryDocumentDailyTotals` など、本番の EF 版が MATVIEW や SQL で読んでいるものは、Web 版でも server が同じ MATVIEW・SQL から読む。domain の store では、メモリ上の行からの集計を移植しない（口だけ持ち、値は server が渡す）。この集計を確かめる WinUI 版のテストは、server の結合テストとして移す
- **新しい行の ID は引数で受け取った生成器で作る**（提案者の判断）。WinUI 版の `Guid.NewGuid()`（約 20 か所）は、今日の日付と同じく、引数で受け取った ID 生成器を呼ぶ形にする。server は `crypto.randomUUID` を渡し、テストは決まった ID を返す生成器を渡す

### 5.3 規約 D1 の改訂

- 旧: 純粋関数のみ。DB・ネットワーク・日時の取得・乱数を使わない
- 新: I/O（DB・ネットワーク・ファイル）をしない。日時の取得・乱数を使わない（ID も引数の生成器で作る）。**引数で渡されたメモリ上のデータ（store とその行）を書き換えるのはよい**（WinUI 版が書き換えている箇所に限る）
- 今日の日付: WinUI 版が `DateTime.Today` を読む箇所は、引数（`today`）で受ける。server は日本時間の今日を渡す（Workers の時計は UTC なので、server 側で日本時間に直す）
- この改訂と 5.1・5.2 を ADR 003 に残し、`docs/conventions/domain.md` を直す

### 5.4 型の写し方

- エンティティ・モデル: TypeScript の型と素のオブジェクト。C# でプロパティを書き換えている箇所は、そのまま書き換える
- Guid: `string`
- `DateOnly`: `"YYYY-MM-DD"` の文字列（文字列のまま大小比較できる。Drizzle の `date` を文字列で受ける）
- `DateTime`（作成日時など）: 引数で受け取る値として扱い、domain 内で現在時刻を作らない。型は計画で決める
- 列挙: C# の値（DB に保存される `smallint`）と一致させる
- 書式（`N0`・`D3` など）: `Intl.NumberFormat("ja-JP")` などで同じ文字列にする。テストで期待値を固定する

### 5.5 範囲と順序

対象: `Enums`・`Entities`・`Models`・`Formatting`・`Services`（23）・定数（`WellKnownTaxCategories`・`SystemPartners`・`PresenceTargets`）・5.2 の store。

対象外のテスト: UseCases のテスト（`*UseCaseTests`）、`SettlementPrintHtmlTests`・`SettlementPrintTextTests`。それぞれ担当する段階で移植する。

順序（提案者の判断。計画で細かく決める）:
1. 数の扱いと `MoneyRounding`（お手本にする）
2. store に頼らない Services と Formatting
3. store の移植と、store に頼る Services。清算（`SettlementBalanceService`）は最後

## 6. builder に任せること

- ファイル名・フォルダの細部（D3 に沿うこと）
- 十進値の型の細部（関数の名前など。`number` と混ぜられないことは決定済み）
- テストのデータの組み立て方（WinUI 版 `TestCatalog` の写し方）
- `DateTime` の型
- 移植するテストの数え直しと、上位設計書 §8 の件数の修正
