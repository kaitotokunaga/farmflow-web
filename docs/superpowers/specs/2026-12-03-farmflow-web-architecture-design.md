# FarmFlow Web 化 アーキテクチャ設計

| 項目 | 内容 |
|---|---|
| 日付 | 2026-12-03 |
| 状態 | 承認（2026-12-03） |
| 対象 | `farm-flow-web`（新規）。移植元は `../FarmFlow`（WinUI 3 / .NET） |
| 範囲 | アーキテクチャと方針のみ。実装・環境整備は対象外（後述「進め方」） |

## 1. 意図と背景

WinUI 3 デスクトップ版 FarmFlow（さつまいも・苗・資材の 仕入→在庫→販売、売掛買掛の消し込み、請求書・支払明細書、ダッシュボード）を Web アプリに作り直す。

理由（依頼者の言葉から）:

1. **AI 駆動開発との親和性**。情報量の多い技術（Next.js / TypeScript / Drizzle）なら AI が正しく書ける
2. **場所を選ばず使える**。インストール不要、PC 以外からも開ける
3. **WinUI の開発・学習コスト解消**。ドキュメント不足で開発が直感的でなく、保守時にコードが読みにくい
4. **UI/UX の向上**（最大の目的）。上記 3 による「作りにくさ・直しにくさ」が UI 改善の足かせになっている

業務仕様（SPEC-001〜010、用語集、ADR）は WinUI 版で固まっており、**業務ルールは変えずに器を替える**のが今回の主旨。

## 2. ゴール／非ゴール／アンチゴール

**ゴール**
- WinUI 版の Must 機能（マスタ・仕入・収穫・在庫・販売・請求／支払・入金／出金／相殺・取引先一覧・ダッシュボード／通知・請求書／支払明細書印刷・ローカルダンプ）を Web で提供する
- 金額・税・端数・在庫・清算の計算結果が WinUI 版と一致する
- コードが読んで追える構成（業務ロジックが一か所、画面は薄い）
- 顧客が WinUI 版と Web 版を **同じ DB で約 1 か月併用** できる

**非ゴール**
- 業務仕様の変更（SPEC の再定義）。画面単位の UI 再設計は本書では決めない（各画面の着手時に別途詰める）
- オフライン動作、サインアップ、権限ロール、会計ソフト本格連携、ダンプからのアプリ内復元（WinUI 版と同じく Won't）
- WinUI 版の新機能追加（併用期間は保守のみ想定）

**アンチゴール（動いても失敗とみなすもの）**
- 併用期間中に Web 版の書き込みで WinUI 版が壊れる／WinUI 版が読めないデータができる
- 計算結果が WinUI 版とずれる（請求額・在庫数の不一致）
- 依頼者の確認なしに共有 DB のスキーマ・権限・RLS を変える
- 業務ロジックが SQL・画面・サーバー処理に散らばり、WinUI 版と同じく追えなくなる
- Cloudflare の従量課金が業務規模に見合わず膨らむ

## 3. 制約

| 制約 | 内容 |
|---|---|
| DB | 既存 Supabase Postgres を共有。**スキーマの正は併用期間中 WinUI 版の EF Core マイグレーション**。DB 定義の変更は影響を示して依頼者に確認してから |
| 開発接続先 | 依頼者の開発用 Supabase アカウント。顧客の本番 Supabase ではない |
| 併用期間 | 約 1 か月。期間中は両アプリが同じテーブル・リビジョン規則・採番・MATVIEW を使う |
| スタック（依頼者決定） | Next.js、Cloudflare（有料プラン）、Supabase（DB・Storage・Auth）、Drizzle ORM |
| コスト | Cloudflare は有料だが **コストを抑える実装**を優先 |
| 規模 | 少人数の業務利用。伝票は数千件程度が目安（WinUI 版 Q-069） |
| 環境整備 | 実装開始時は依頼者作成の「AI 駆動開発用セットアップスキル」で環境を整える（後日共有） |

## 4. 検討したアプローチ

| 案 | 内容 | 長所 | 短所 |
|---|---|---|---|
| **A. サーバーからのみ DB（採用）** | Next.js を OpenNext で Workers に載せ、Server Actions／Route Handler が Drizzle + Hyperdrive で Postgres に接続。Supabase Auth はログイン・セッションのみ | DB 無変更で併用可能。伝票保存を 1 トランザクションで確定（WinUI 版と同型）。ロジックが TS の一か所に集まる | 全リクエストが Workers を通り CPU 課金。少人数利用なら有料プランの基本枠内の見込み |
| B. ブラウザから Supabase 直結 | supabase-js + RLS ポリシー + 保存は Postgres 関数（RPC） | Workers 負荷最小で最安 | 共有 DB に RLS ポリシー・関数の追加が必要。ロジックが SQL と TS に分裂し保守性の目的に反する。Drizzle がほぼ不要に |
| C. 混在（読取は直結、書込はサーバー） | — | — | 経路が二重。RLS も結局必要。不採用 |

**採用: A**（依頼者承認 2026-12-03）。「コードを追える」と「DB 無変更で併用」を両立するのは A のみ。B との料金差はこの規模では月額にほぼ出ない見込み。

## 5. 決定事項

### 5.1 全体構成

```mermaid
flowchart LR
  Browser[ブラウザ] -->|HTTPS| Worker[Cloudflare Workers<br/>Next.js via OpenNext]
  Worker -->|Auth: セッション検証| SAuth[Supabase Auth]
  Worker -->|Drizzle / postgres| HD[Hyperdrive]
  HD --> PG[(Supabase Postgres<br/>WinUI 版と共有)]
  Worker -->|画像取得| SStore[Supabase Storage]
  WinUI[WinUI 版<br/>併用 1 か月] -->|EF Core| PG
```

### 5.2 レイヤ（WinUI 版 ADR-0003 の考え方を踏襲）

| 層 | 置き場（例） | 責務 | 依存してよいもの |
|---|---|---|---|
| domain | `src/domain/` | 金額・税・端数・単価解決・在庫式・清算・通知条件・採番規則・帳票 DTO 組み立て。**純粋関数のみ、I/O なし** | なし |
| server（ユースケース＋データアクセス） | `src/server/` | 伝票保存などのユースケース（トランザクション、リビジョン規則、MATVIEW Refresh、採番消費）。Drizzle クエリ | domain, db |
| db | `src/db/` | Drizzle スキーマ（既存 DB から生成）・接続 | なし |
| app（画面） | `src/app/` | App Router のページ・Server Actions（入力検証→ユースケース呼び出しのみ）・UI 部品 | server, domain（表示用の整形のみ） |

- 画面から Drizzle を直接呼ばない。書き込みは必ず server のユースケースを通す
- 業務ロジックは domain に寄せ、WinUI 版 `FarmFlow.Domain` と 1 対 1 で対応が追えるファイル分けにする
- 入力検証はサーバー境界（Server Action）で必ず行う（スキーマ検証ライブラリは builder の判断）

### 5.3 DB アクセス

- Drizzle スキーマは **既存 DB から `drizzle-kit pull`（introspect）で生成**し、手で整えたものをコミットする
- **併用期間中 Drizzle のマイグレーションは作らない・流さない**。スキーマの正は EF。WinUI 側でスキーマが変わったら pull し直す
- 接続ロールは WinUI 版と同じ所有者 `postgres`（現行は anon / authenticated に権限なし・RLS ON・ポリシーなし。サーバー接続なら変更不要）。接続文字列は Workers のシークレット／Hyperdrive 設定にのみ置く
- 伝票保存は **1 トランザクション**。リビジョン規則（論理行＋Rev、`is_latest` 切替、void は新 Rev、子は新 Rev に作り直し）、採番（`number_sequences`）、保存後の MATVIEW Refresh（`AggregationRefresh` と同じ対象・条件）は WinUI 版 `EfAppDataStore` の挙動に合わせる
- 最後書き込み優先（version 列なし）は WinUI 版と同じ
- **Hyperdrive のクエリキャッシュは無効化**する（保存直後の再読込で古い値を返さないため）。プーリングだけ使う

### 5.4 認証

- Supabase Auth（メール＋パスワード）。**サインアップ画面なし**。アカウントは依頼者が Supabase Dashboard で作成して配布
- 未ログインはすべてログイン画面へ。Server Action／Route Handler でもセッションを検証する（画面ガードだけに頼らない）
- 権限ロールは持たない（ログイン済み＝全操作可）。WinUI 版と同じ
- 認証で使うのは Supabase Auth の `auth` スキーマのみ。業務テーブルへのアクセスは引き続きサーバーの DB 接続経由で、Supabase の `authenticated` ロールに業務テーブル権限は与えない
- 導入パスワード・接続設定画面・アプリからのマイグレーション適用（SPEC-011）は **Web 版では持たない**。接続先は環境変数、スキーマ適用は併用期間中 EF 側

### 5.5 作業中警告（ADR-0005 の置き換え）

- 端末識別を **マシン ID → ユーザー ID** に変える
- 併用期間中は DB を変えないため、`edit_presences.machine_id`（varchar 128）に **Web 版は Supabase Auth のユーザー ID（uuid 文字列）を入れる**。WinUI 版のマシン ID と値が衝突しないので、WinUI と Web 間でも相互に警告が出る
- TTL 3 分・ハートビート・EndEdit でクリアは ADR-0005 のまま。ブラウザはタブを閉じたら EndEdit を送る（届かなくても TTL で消える）
- 同じユーザーが別タブ／別端末で開いても警告は出ない（ユーザー単位にした結果。依頼者了承済みの趣旨）
- Supabase Realtime は使わない（ポリシー追加が要るため。テーブル＋ハートビートで足りる）

### 5.6 印刷（請求書・支払明細書）

- 帳票は **HTML + 印刷用 CSS（`@page` で A4）の専用ページ**として作り、ブラウザの印刷ダイアログ（PDF 保存含む）で出す
- 金額の正は WinUI 版と同じく対象 Rev の保存済み Snapshot（SPEC-007）。domain の帳票 DTO 組み立てを移植して使う
- 組織ロゴ・丸印・角印は Supabase Storage の既存パスを使い、サーバーで署名付き URL を発行して表示する（バケットは WinUI 版と共有）
- ロゴ・印鑑のアップロード（設定）も WinUI 版と同じくスコープ内。WinUI 版は anon キーで Storage に触っているが、Web 版は **サーバーだけが持つ `service_role` キー**で読み書きする。Storage のポリシーは変えない（**提案者の判断**。WinUI 版 ADR-0007 の「service_role をアプリに載せない」は配布物に鍵を入れない趣旨で、Workers のシークレットはブラウザに出ないため抵触しない）
- 作業中警告は「誰が」を表示しない（ADR-0005）ので、併用中に WinUI 側でユーザー ID が見えることはない
- Q-052 のレイアウト規則は CSS で再現する

### 5.7 ローカルダンプ（SPEC-008）

- 設定から実行。サーバーが業務テーブルを JSON スナップショット（WinUI 版と同じ形式・形式版メタ）にして **ブラウザのダウンロード**として返す。ストリーミングで返し Workers のメモリ上限に当てない
- 「不完全ファイルを残さない」はブラウザ側ダウンロードの性質に委ねる（途中失敗はダウンロード失敗として見える）
- 実行履歴は既存 `backup_history` に書く（保存先列にはファイル名を記録）

### 5.8 UI 基盤（builder 側の決定として記録）

- Tailwind CSS + shadcn/ui を採用する案（**提案者の判断**。AI が扱いやすく、部品のコードが手元に残り読める）。依頼者の別意向があれば差し替え
- WinUI 版 non-functional.md の UI 共通規則（数値入力、検索付きコンボ、処理中オーバーレイ、警告ダイアログの約 3 秒無効化）は **振る舞いの要件として引き継ぐ**。見た目は Web 向けに作り直してよい
- 画面ごとの UX 改善は、各画面の実装着手時に依頼者と詰める（本書の範囲外）

### 5.9 コスト方針（Cloudflare）

- 全ページ動的（ログイン必須）なので ISR・R2 インクリメンタルキャッシュ・Durable Objects・Queues は使わない
- 静的資産は Workers Static Assets から配信（Worker 起動なし）
- Middleware はセッション Cookie の確認だけにして軽く保つ
- 一覧は期間指定クエリ・MATVIEW 読みで、Worker 上の大きな集計処理を避ける（ADR-0008 の考え方を踏襲）
- ハートビート間隔は TTL（3 分）に対して十分長く取り、リクエスト数を抑える
- Supabase Storage の画像はブラウザキャッシュを効かせる

## 6. 併用期間（約 1 か月）のルール

- Web 版はスキーマを変えない。変更が必要になったら影響を示して依頼者に確認し、**EF マイグレーションとして WinUI 側で入れる**（両アプリが壊れない形のみ）
- Web 版と WinUI 版で同じ伝票を保存した結果（リビジョン・Snapshot・採番・MATVIEW）が一致することを確かめる。方法は **WinUI 版で保存した結果を DB から取り出して期待値（ゴールデン）として Web リポジトリに置き、Web 版の結合テストで突き合わせる**。Web の CI に .NET は入れない（**提案者の判断**）
- WinUI 版は保守のみ（新機能は Web 版だけに入れない／入れるならスキーマ非依存のものに限る）

## 7. 併用終了後に必要な作業（顧客の意向確認後）

顧客が「WinUI 版を使わない」と確認できたら、次を行う。それまでは着手しない。

1. スキーマの正を Drizzle に移す（現 DB を基準にした初期マイグレーションをベースラインとして登録）
2. `__EFMigrationsHistory` と WinUI 専用の運用物（`app_environment`、`debug_fixture_*` の要否判断）を整理
3. `edit_presences.machine_id` を `user_id`（uuid、`auth.users` 参照）へ改名・型変更
4. DB 接続を `postgres` 所有者から Web 用の専用ロールへ切り替えることを検討
5. WinUI 版の配布停止・顧客 PC からのアンインストール案内
6. 本書と WinUI 版 ADR の状態更新（ADR-0005／0007／SPEC-011 を廃止・置き換え）

## 8. テスト方針

- domain: WinUI 版 `FarmFlow.Domain.Tests`（349 件 = Fact 305 + InlineData 44 行。domain 計画 1 が 81、計画 2 が 199、server UseCases が 14、印刷が 55。[台帳](../plans/2026-12-04-domain-port-test-ledger.md)）を移植し、同じ入力で同じ結果になることを確かめる（計算の一致がアンチゴール回避の要）
- server: 実 Postgres に対する結合テスト。WinUI 版 Infrastructure 結合テスト（S1〜S24 など）のシナリオを移植。DB は WinUI リポジトリの `docker/`（ローカル Supabase 互換）を流用できる
- 画面: 主要フローの E2E（Playwright）。詳細は環境整備スキルに合わせる

## 9. 進め方

1. 本書の承認
2. 依頼者のセットアップスキルが共有されたら、それに沿ってリポジトリ・環境を整備（**必須の前提**。テストランナー・CI・lint の規約はスキルに従うため、実装計画はスキル共有後に書く）
3. 実装計画（優先順: 認証・骨格 → domain 移植＋テスト → マスタ → 仕入／収穫 → 在庫 → 販売 → 請求／支払 → ダッシュボード → 印刷 → ダンプ。最終順は計画時に決める）

## 10. builder に任せること

- Next.js / OpenNext / Drizzle / postgres ドライバ等のバージョン選定
- フォルダ細部・命名、入力検証ライブラリ、状態管理、テストランナー
- Hyperdrive の接続先（直接接続か Supavisor セッションプーラーか）。どちらでもキャッシュ無効は必須
- ハートビート間隔の具体値（TTL 3 分未満で十分な余裕を持つこと）
