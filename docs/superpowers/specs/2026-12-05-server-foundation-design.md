# server の土台と、機能で縦に切る構成への移し替え 設計

> §3・§5.3〜5.5 はデータモデルの設計（`2026-12-05-data-model-redesign-design.md`）で置き換え。

| 項目 | 内容 |
|---|---|
| 日付 | 2026-12-05 |
| 前提 | ADR 006（中身はフルリプレース）・007（DB を正にする）・008（機能で縦に切る） |
| 次 | この土台の計画 → 機能ごとの縦の計画（マスタ → 仕入・収穫 → 在庫 → 販売 → 請求・支払 → ダッシュボード → 印刷 → ダンプ） |

## 1. 意図

機能を 1 本ずつ縦に作る前に、全機能が使う土台を「今の技術スタックで 1 から作るなら何が最善か」で作る。あわせて、これまで WinUI 版の作りを写した部分（層の切り方・C# を写した domain・規約・移植の手順）を ADR 008 の形に移し替える。

## 2. ゴール／非ゴール／アンチゴール

- ゴール: 機能の縦の計画が、トランザクション・リビジョン・採番・MV の更新・作業中警告・エラーの返し方・結合テストを自分で考えずに使える。フォルダ・lint・規約・エージェントの手順が ADR 008 の形になっている
- 非ゴール: 業務機能そのもの（マスタ以降の画面とユースケース）。PWA・戻る操作の封じ方（ADR 005。画面の土台で別に決める）
- アンチゴール: 併用中の WinUI 版が読めない・壊れるデータを書く。WinUI 版の作りを「同じだから」で写す。土台のための抽象を、使う機能が無いうちに増やす

## 3. 制約

- 共有 DB のスキーマ・権限は変えない（索引や MV の追加も、併用中は依頼者の確認のうえ WinUI 側の EF マイグレーション）
- リビジョン（論理行＋リビジョン行、`is_latest` は 1 件）、採番（`number_sequences`）、MV 4 つは WinUI 版と同じ表を読み書きするので、書いた結果は WinUI 版が読めて同じ意味になること
- 併用中はサーバーでデータをキャッシュしない（依頼者の決定。WinUI 版の書き込みで Web のキャッシュを消せないため）。速さは索引・MV・Hyperdrive の接続プールとブラウザ側で出す。併用後にタグ付きキャッシュと webhook での無効化を足す
- Hyperdrive のクエリキャッシュは無効のまま

## 4. 検討した案（決定済み）

- 進め方: 土台＋機能ごとに縦に（採用）／server を全部先に（読み取りの形が画面なしで決めきれない）
- フォルダ: 機能で縦に切る（採用。ADR 008）／層で横に切る（1 機能が散る）／ルートに全部置く（清算の置き場が無い）
- キャッシュ: 併用中はしない（採用）／今から `use cache`（WinUI 側の書き込みで古い値が出る。共有には R2 などが要る）

## 5. 決めたこと

### 5.1 フォルダと依存（ADR 008）

```
src/
  app/                 ルートだけ。page・layout・Server Action（セッション → 入力検証 → 機能の server を呼ぶ）
  features/<機能>/
    rules/             純粋関数（I/O なし）
    server/            読み取りとユースケース。各ファイルの先頭で import "server-only"
    components/        画面部品
    index.ts           外に見せる入口（server のものと画面部品は分けて出す。下の注）
  core/                機能をまたぐ純粋な計算
  platform/
    db/                接続・スキーマ（drizzle-kit pull の生成物）・リレーション
    tx/                トランザクションの枠・リビジョン・採番・MV の更新
    auth/              Supabase Auth（今の src/app/_auth）
    presence/          作業中警告
  components/ui/       shadcn
  legacy-port/         移植した domain の残り（下の 5.2）。新しいコードから import しない
```

依存の決まり（ESLint の `no-restricted-imports` を相対パスにも効かせる。F-010 はこれで閉じる）:

| から | 使ってよい |
|---|---|
| `core/` | なし |
| `features/*/rules/` | `core/`、同じ機能の `rules/` |
| `features/*/server/` | `core/`、`platform/`、同じ機能の `rules/`、別の機能の `index.ts` |
| `features/*/components/` | `core/`、同じ機能の `rules/`、`components/ui/`、別の機能の `index.ts` |
| `app/` | `features/*/index.ts`、`platform/auth/`、`components/ui/`、`core/`（表示の整形） |
| `platform/` | `core/` |
| どこからでも不可 | `legacy-port/`（テストの期待値を移すときに読むだけ） |

- 機能どうしは循環させない（例: 仕入の保存 → 清算の更新は、仕入の server が清算の `index.ts` を呼ぶ。逆は呼ばない）
- 注: `index.ts` 1 つに server のものと画面部品を混ぜると、画面の bundle に server のコードが入り得る。builder は `index.ts`（画面向け）と `server.ts`（server 向け）の 2 つの入口に分けてよい

### 5.2 今の src/domain の移し先

- `core/` へ今移す: 十進値（`decimal.ts`）・日付（`date-only.ts`）・文字列（`strings.ts`）・金額の丸め・数値入力の読み取り・ID の型など、機能をまたぐ純粋な計算。テストも一緒に移し、名前は振る舞いが分かるものに直してよい
- 今 `src/domain` を import しているのは `src/domain` 自身だけ（app・server からは無い）。`legacy-port/` は `core/` を import してよい
- 残り（C# を写したエンティティ・Service・読み取りモデル・store・テスト用カタログ）は `src/legacy-port/` に移し、新しいコードからの import を lint で禁じる。テストはそのまま回し続ける（結果の正）
- 機能を縦に作るとき、その機能の規則を仕様（`../FarmFlow/docs/requirements/`）から `rules/` に書き直し、`legacy-port` の対応するテストの期待値を新しいテストに移す。移し終えた `legacy-port` のファイルとテストは消す。期待値を落とすなら台帳に理由を書く
- データの型は Drizzle から取る（`typeof table.$inferSelect`、関数の入力は要る列だけの型）

### 5.3 トランザクションの枠（platform/tx）

- ユースケースは `runInTransaction(db, async (tx) => …)` の中で読み書きする。中で発生した「更新が要る MV」を集め、コミット直前にまとめて `REFRESH MATERIALIZED VIEW` する（WinUI 版と同じく同じトランザクションの中。保存直後の画面で古い集計が出ないため）
- MV は今ある 4 つだけなので、印を付ける API は 4 つの名前の型で受ける（任意の名前は受けない。**提案者の判断**）。Hyperdrive は transaction mode のプールで、トランザクションの中の REFRESH は問題なく流れる。数千件の規模なら REFRESH は短い（WinUI 版も同じ形で動いている）
- MV の更新の対象: 伝票（仕入・販売）の保存・取消は在庫 2 つ・取引先の動き・日ごとの合計の 4 つ。清算と入出金は取引先の動きだけ。在庫調整は在庫 2 つ。機能の計画で表にする
- 接続は 1 リクエストに 1 つ（`getDb()` を React の `cache()` で包む。F-011 は案 A で閉じる）

### 5.4 リビジョン（platform/tx）

伝票・清算単位の保存は、共通の書き方 1 つで行う:

1. 論理行を `SELECT … FOR UPDATE` で取る（無ければ作る）。同時に保存されても番号がぶつからない
2. **楽観ロック**: 画面が開いたときのリビジョン番号を受け取り、最新と違えば保存せず「他の人（または WinUI 版）が先に保存しました。開き直してください」を返す。DB を変えずにできる（リビジョン番号を版として使う）。WinUI 版は最後に書いた方が勝つが、Web 版は上書きを防ぐ（**提案者の判断**。画面で見える業務の結果は変わらない）
3. 今の最新の `is_latest` を false にし、番号 +1・`is_latest` true の行と、その子（明細・補助数量など）を新しく作る。取消も新しいリビジョン（`is_void`）
4. 計算で出る値だけ変わるとき（清算単位の差額・状態の再計算。F-013）は、新しいリビジョンを作らず最新の行の列をその場で更新する（列がリビジョン行にあることは確認済み）。論理行の列だけ変わるとき（伝票の今の清算単位 `current_settlement_unit_id` など）も、リビジョンを作らない。どの列がこれに当たるかは清算の機能の計画で表にする
5. **WinUI 版との同時保存**: WinUI 版は行をロックしない。それでも DB に一意の索引（リビジョン番号・`is_latest` の部分一意・伝票番号）があるので、同時に保存されれば片方が一意違反で失敗し、壊れたデータは残らない。Web 版は一意違反を楽観ロックの衝突と同じ「開き直してください」に変える

### 5.5 採番（platform/tx）

- `INSERT … ON CONFLICT (scope, period) DO UPDATE SET last_value = number_sequences.last_value + 1 RETURNING last_value` で、伝票の保存と同じトランザクションの中で 1 文で取る（同時に採番しても重ならない。保存が失敗すれば番号も戻る）
- WinUI 版は採番を「読んでから更新」で行うので、WinUI 版と Web 版が同時に採番すると同じ番号を取り得る。そのときは伝票番号の一意の索引で保存が失敗するので、Web 版は採番からやり直す（数回まで）
- 番号の形（`P-yyyyMM-001` など）は WinUI 版と同じ（画面に出る）。形を作る関数は `core/` または機能の `rules/`

### 5.6 作業中警告（platform/presence）

- 設計書 §5.5 のとおり（既存の表 `edit_presences` に Supabase Auth のユーザー ID、TTL 3 分）。開いている画面から一定間隔でハートビートを送り、離れたら消す。間隔は builder の判断（TTL に十分な余裕）
- 楽観ロック（5.4）があるので、警告は「上書きを防ぐ」ためではなく「先に知らせる」ため

### 5.7 エラーの返し方

- Server Action は入力を zod で検証し、結果を `{ ok: true, data } | { ok: false, error: { code, message, fieldErrors? } }` で返す。業務上ありうる失敗（入力の誤り・楽観ロックの衝突・業務ルール違反）はこの形で返し、画面がその場に出す
- 想定外の失敗は投げて `error.tsx` に任せる（内容は画面に出さず、ログに残す）
- メッセージは日本語。業務ルール違反の文言は仕様（WinUI 版）にあればそれに合わせる

### 5.8 結合テスト

- 機能の server は実 Postgres（手元の DB）で結合テストする（`*.int.test.ts`、機能のフォルダに置く）。各テストはトランザクションを開いて最後にロールバックする（今の `withRollback`。テスト専用の置き場 `src/testing/` に移し、本番のツリーから外す。`src/testing/` は `platform/` と機能を import してよく、本番のコードからは import しない）
- 土台自身（リビジョン・採番・MV の更新・楽観ロック・ハートビート）にも結合テストを置く。採番とロックは同時に 2 つ流して重ならないことを確かめる
- WinUI 版との突き合わせ（設計書 §6 のゴールデン）は、伝票を保存する機能の計画で入れる

### 5.9 移し替える文書とエージェント

- AGENTS.md の「層と置き場所」、`docs/conventions/`（domain・server・db・app → core・features・platform・app）、設計書 §5.2 を ADR 008 の形に書き直す
- `.claude/skills/domain-port` は「仕様から機能の規則を作り、legacy-port の期待値を移す」手順に書き直す
- `winui-parity-reviewer` は、C# との中身の突き合わせではなく、画面で見える結果（金額・税・端数・在庫・清算）が同じ入力で同じかを見るよう絞る
- 区分一覧（`src/server/masters/item-categories.ts` と画面）を `features/masters/` に移し、新しい形のお手本にする

## 6. builder に任せること

- `index.ts` を画面向けと server 向けに分けるか
- ESLint の境界の書き方（`no-restricted-imports` のパターン、または境界用のプラグイン）
- ハートビートの間隔、Server Action の結果型の細部、zod のスキーマの置き場（機能の `rules/` か `server/`）
- 移すときのファイル名
