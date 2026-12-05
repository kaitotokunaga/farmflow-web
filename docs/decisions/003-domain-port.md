# 003 domain の移植（数の表し方・store の置き方）

- 状態: 採用（2026-12。設計書 `docs/superpowers/specs/2026-12-04-domain-port-design.md` の承認による）。規約 D3（C# と 1 対 1）と store の置き方（案 W）は ADR 007 で置き換え

## 背景

WinUI 版 `FarmFlow.Domain` の業務ロジックを `src/domain/` に移す。「業務ロジックは変えず、Web アプリ（Workers 上の Next.js）に合う形にする」（依頼者 2026-12-04）。正しさの基準は「WinUI 版と同じ入力で同じ結果」。

次の 2 点が C# のままでは写せない。

- C# の `decimal` に当たる型が JavaScript にない。金額は円の整数だが、数量（`numeric(18,4)`）・税率（`numeric(5,2)`）・明細の単価（桁指定なしの `numeric`）は小数を持つ
- domain の Services 23 ファイルのうち 12 ファイルが `IAppDataStore` を引数に取り、メモリ上の store（`InMemoryAppDataStore`）が Upsert 時に業務ルールを動かす。さらに `DateTime.Today`・`Guid.NewGuid()` を直接読む

## 決定

### 数の表し方（B′）

- 円（金額・規定単価・付加単価）は `number`（整数）
- 小数を持つ値（数量・税率・明細の単価）は `Decimal`（`bigint` の整数と小数点以下の桁数の組。`src/domain/decimal.ts`）。足し算・引き算・掛け算は誤差なし、比較は桁を揃えて整数で行う
- 割り算は値を作らず、分子・分母のまま丸めの関数（`MoneyRounding` の移植先）に渡して円の整数にする
- 文字列との変換は浮動小数を経由しない。`Decimal` は `number` と `+`・`*` で混ぜると型エラーになる

### store の置き方（W）

- domain に `IAppDataStore` の口と `InMemoryAppDataStore` の振る舞いを移し、server はユースケースごとに必要な範囲だけ DB から読んで渡す。domain が変えた行（Upsert の記録）を server が 1 トランザクションで書き戻す
- 正は本番の振る舞い（`EfAppDataStore`）。メモリ版と EF 版で違う箇所は計画で一覧にし、どちらを写したかを記録する
- 読み込んでいない表・範囲への `Find…`／`Query…` は、null や空ではなく例外を投げる
- 集計（`GetInventoryBalances` など、EF 版が MATVIEW／SQL で読むもの）は server が同じ MATVIEW・SQL から読んで渡す。domain の store ではメモリ上の行から集計しない
- 新しい行の ID は引数で受け取る生成器（`NewId`）で作る。今日の日付は引数（`today`）で受ける。どちらも `src/domain/primitives.ts` の型を使う

### 規約 D1 の改訂

- 旧: 純粋関数のみ。DB・ネットワーク・日時の取得・乱数を使わない
- 新: I/O（DB・ネットワーク・ファイル）をしない。日時の取得・乱数を使わない（ID も引数の生成器で作る）。引数で渡されたメモリ上のデータ（store とその行）を書き換えるのはよい（WinUI 版が書き換えている箇所に限る）

## 理由

- A（decimal.js）は依存が増え、精度の初期値 20 桁を C# の 28 桁に合わせる設定が要る。B（固定倍率の整数）は明細の単価に桁の上限がないため、細かい単価を受け付けなくなり業務ルールが変わる。B′ は依存なしで数量・税率・単価を 1 つの形で扱え、DB の文字列と誤差なく相互変換できる。小数が出る計算は「1 回掛けるか割って、すぐ円に丸める」3 種類だけ
- X（全件をメモリに載せる）はリクエストごとに一式を読むので Workers に向かない。Y（計算だけ domain、読み書きは server で書き直す）は清算の作り直しになり、業務ロジックが変わるおそれがある。W はロジックとテストをそのまま写せる
- 正を `EfAppDataStore` にするのは、本番が実際に動かしている結果と一致させるため。範囲外を例外にするのは、範囲不足が黙って金額のずれになるのを防ぐため
- C# の decimal は 28〜29 桁で割り算の結果を丸める。有理数のまま丸めると、商が整数から 10^-26 以内のときだけ結果が異なり得る。実務の値では起きないとみなし、移植したテストで確かめる

## 影響

- 提案者の判断で決めた 4 点（EF 版を正とする、範囲外は例外、集計は server が渡す、ID は生成器）は、依頼者がこの設計書を承認したことで確定した
- `tsconfig.json` の `target` を `ES2020` にした（`bigint` リテラルのため）
- 規約 `docs/conventions/domain.md` の D1 を書き換えた。D5 のお手本は `src/domain/services/money-rounding.ts`（十進値の型は `src/domain/decimal.ts`）
- store に頼る処理の画面ごとの読み込み範囲は server で決める。採番の受け渡しは請求／支払の段階で決める
- store の決めごと（メモリ版と EF 版の違いと、どちらを写したか）は計画 2 の表にまとめた: [`docs/superpowers/plans/2026-12-04-domain-port-2-store.md`](../superpowers/plans/2026-12-04-domain-port-2-store.md)「store の決めごと」
- Presence・`GetDashboard`・`GetNotifications`・`QueryDocumentDailyTotals` は domain に移さない（server が DB から組み立てる）。domain に移したのは、それらが使う計算（`DashboardCashService`・`NotificationCenterService`・`PartnerActivityService` など）
