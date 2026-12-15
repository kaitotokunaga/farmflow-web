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


### F-042 在庫の変化ログで、付帯を付ける「最初の紐づけ」を値で見分けている
- 状態: 未検討
- 起票: 2026-12-12
- 今: `inventory_movements` は紐づけの ID と並び順を持たない。変化ログ（`src/features/inventory/server/inventory-log.ts`）は、紐づけが複数ある販売明細の付帯を付ける行を、規格・仕入先・数量（確定なら 0）が合う行で選ぶ。ビューの CASE 式（確定なら 0）を TS に写している
- ずれ: ビューの数え方を変えると、ログの付帯の付く行が黙ってずれる。画面の結果は今は正しい（同じ値の紐づけは見分けがつかない）
- 案: A 今のまま、B ビューに `allocation_id` と紐づけの `sort_order` を足し、それで最初の行を選ぶ（マイグレーション 1 本）
- 決めるのに要ること: なし（B にするか、在庫 2 でまとめるか）

### F-045 棚卸後を空のまま［記録］したときの扱い
- 状態: 未検討
- 起票: 2026-12-12
- 今: Web は本体の棚卸後が空なら「棚卸後数量を入力してください。」で止める（1 件ずつ・修正・まとめて）
- ずれ: WinUI の NumberBox は欄から離れると空を 0 にする（BlankAsZero）。離れてから押せば 0 で記録、離れずに押せば入力不足になる（`StocktakeDialog.cs`・`NumberBoxAssist`）。WinUI の実機で確かめていない
- 案: A 今のまま（空はいつも誤り）、B 空を 0 として記録する（WinUI の離れたときと同じ）
- 決めるのに要ること: WinUI で欄を消してすぐ［記録］を押したときの動き

### F-046 閾値の入力の誤りの出し方が WinUI と違う
- 状態: 未検討
- 起票: 2026-12-12
- 今: マスタと在庫の閾値は、負の数・数でない入力・桁あふれで「在庫閾値は 0 以上・小数 4 桁までの数で入力してください。」を出して止める（整数の桁あふれでも「小数 4 桁まで」の文言）
- ずれ: WinUI の NumberBox は Minimum=0 で負を 0 に寄せ、数でない入力は前の値に戻すので、誤りは出ない（`StockThresholdDialog.cs` 19〜32 行）
- 案: A 今のまま（文言だけ「整数は14桁、小数は4桁まで」を足す）、B 入力欄の側で WinUI と同じく寄せる
- 決めるのに要ること: マスタの画面と在庫の画面で揃える方針

### F-048 清算 1 で依頼者に聞くこと
- 状態: 未検討
- 起票: 2026-12-14
- 今: 設計 §9 の 4 点を仮のまま進めている
- ずれ: (1) 一覧のサマリ: P2 §5.5 は請求・支払の一覧にもサマリを置かないと書くが、WinUI どおり残した。(2) 支払に入った重量清算の明細は確定できない（ADR 020）ので、確定しないまま支払に入れるとその明細は在庫に総重量で残る。(3) 調整行の税率の表示は WinUI どおり今日の率（計算は発行日の率）。(4) 印刷の段階より前に締めた版の明細はマージ前で、印刷時に `printLayout` を当てる申し送り
- 案: (1) A 残す／B 外して表の下に合計。(2) A 今のまま／B 支払に入っていても確定は許す。(3) A WinUI どおり／B 発行日の率。(4) A 申し送りのとおり
- 決めるのに要ること: 依頼者の判断

### F-050 詳細の画面に編集中の離脱の確認が無い
- 状態: 未検討
- 起票: 2026-12-14
- 今: 仕入・収穫・販売・請求／支払の詳細は、直しかけのまま別の画面へ移っても確認を出さない（［キャンセル］だけ「キャンセルの確認」を出す）。清算 1 でも作らなかった
- ずれ: WinUI は編集中に離れると `UiCopy.LeaveEdit` の確認を出す（`PurchaseDetailPage`・`HarvestDetailPage`・`SalesDetailPage`・`SettlementUnitDetailPage`）。Web はサイドバー・ブラウザの戻る・タブを閉じるで黙って入力が消える
- 案: A 今のまま、B 画面をまたぐ部品（直しかけを知る hook と、リンクの移動・`beforeunload` を止める確認）を `src/components/form/` に作り、詳細の画面に順に入れる
- 決めるのに要ること: 入れるか、入れるならどの画面からか（App Router はリンクの移動を止める公式の仕組みが無いので、作りの手間も見る）

### F-052 清算 4（繰越）への申し送り: 一覧の金額と詳細の対象額から適用済みの繰越を引く
- 状態: 未検討
- 起票: 2026-12-14
- 今: 請求／支払の一覧の金額と、締めた詳細の header の対象額は `target_amount` をそのまま出す（`server/settlement-list.ts` 78 行、`settlement-summary.tsx`）
- ずれ: WinUI は適用済みの繰越を引いた額を出す（`SettlementUnitListPage.xaml.cs` 320・419 行、`SettlementUnitDetailPage.xaml.cs` 1991 行）。清算 1 には繰越が無いので画面の値は今は一致する
- 案: 清算 4 で繰越を入れるときに、一覧と header で同じ引き算をする
- 決めるのに要ること: 清算 4 の設計に入れる

### F-053 切替: 未確定の明細の印刷が総重量だけ
- 状態: 未検討
- 起票: 2026-12-14
- 今: 清算重量が未確定の明細は、版の印刷の行に総重量だけを出す（入庫数量の欄を持たない）
- ずれ: 旧データに入庫数量と総重量が違う明細があると、切替後の印刷が WinUI と違う
- 案: 切替のリハーサル（`docs/runbooks/cutover.md`）で、未確定の明細のうち入庫数量 ≠ 総重量のものを数え、あれば扱いを決める
- 決めるのに要ること: リハーサルの結果

### F-054 一覧の期間で片方の端だけ動かしたときの入れ替え
- 状態: 未検討
- 起票: 2026-12-14
- 今: 共有の `parsePeriod`（`src/core/list-query.ts`）は、片方の端だけ指定されて from > to になると、指定した端の月に寄せる。条件の URL は月の既定と同じ端を落とすので、片方だけ変えるとこの形になる。例（今日 2093-03-20）: from を 2093-03-01 のまま、to を 2093-02-15 にすると 2093-02-01〜2093-02-15
- ずれ: WinUI（`ReloadListAsync` 357 行）は 2 つの日付を入れ替えて 2093-02-15〜2093-03-01 にする。両端を変えたときは Web も入れ替えるので一致する。仕入・販売・請求／支払の一覧が同じ動き
- 案: A 今のまま、B core の `parsePeriod` を WinUI どおり入れ替えにする（3 つの一覧が一度に変わる）
- 決めるのに要ること: どちらにするか。清算 1 では直していない

### F-055 請求／支払の保存は、既に入っている伝票の取引先を確かめ直さない（既知の穴）
- 状態: 未検討
- 起票: 2026-12-14
- 今: 保存は、新しく入れる伝票だけ取引先が請求／支払と同じか確かめる。既に入っている伝票は確かめない（`save-settlement-unit.ts`）
- ずれ: 確かめないのは要る。伝票は請求／支払に入ったまま取引先を変えられる（WinUI も止めない。`save-purchase.int.test.ts` の「取引先を変えても外れない」）ので、確かめるとその請求／支払が二度と保存できなくなる。そのため、作った入力で請求／支払の取引先を変えると、前の取引先の伝票が残る。画面は取引先を変えると対象取引を空にするので、画面からは起きない。ログインした利用者の作った入力だけで起きる
- 案: A 既知の穴として今のまま、B 取引先を変える保存のときだけ、既に入っている伝票の取引先も確かめる
- 決めるのに要ること: 穴として受けるか

### F-056 清算 1 の規約の候補
- 状態: 未検討
- 起票: 2026-12-14
- 今: 清算 1 の最後の規約レビューで、規約に無いが揃えたいものが 4 つ出た。(1) 複数のルートで共有する Server Action を `src/app/(app)/<名前>-actions.ts` に置いている（`presence-actions.ts`・`settlement-actions.ts` の 2 例）。(2) 機能の `index.ts` の出し過ぎ（他から使われない関数・`export *`）を見つける検査が無い（F11 は文章だけ。settlements は手で絞った）。(3) `src/migration` から `features/settlements/rules/version-snapshot` を import する例外が eslint のコメントにだけ書いてある。(4) 開閉・メニュー項目で shadcn の `Button` でなく素の `<button>` を使う（`delivery-badge-menu.tsx`・`settlement-summary.tsx`。1 回目。A5 は素の select しか禁じていない）。清算 2 の最終の規約レビューで足したもの: (5) 側（receivable／payable）ごとの表の対応を server のファイルごとに持つ（`SIDES` は 1 つにしたが、`save-settlement-unit.ts` の `side === "receivable" ? salesDocuments : purchaseDocuments` が別の書き方で残る。1 回目）。(6) テスト名に C# のテスト名を添える（`Auto_create_…: 振る舞い`。台帳の移し先の追跡には役立つが C3 に無い。「Review Focus N」の出現と近い）。(7) 読むだけの Server Action（refresh しない。`listSettlementCandidatesAction`・`countUnpricedLinesAction`）の形が A1 に無い。(8) app の `todayJst(new Date())` は出現の記録に 22 か所で記録済み（昇格の決めが要る）
- ずれ: 規約（`docs/conventions/`）に書く場所が無い
- 案: (5) 出現の記録に残し、2 回目で features.md に足す。(6) C3 に「C# 名を添えてよい」と書くか、添えないか決める。(7) A1 に「読むだけの Action は refresh しない」と 1 行足す。(1) app.md に「複数ルートで共有する Action は `(app)/<名前>-actions.ts`」と書く（2 例目なので昇格の目安）。(2) 未使用の export の検査（knip など）を入れるか、`harness:gc` に任せる。(3) features.md F1 か移行中の節に「切替後に消す例外」として 1 行足す。(4) 出現の記録に残し、2 回目で A5 に足す
- 決めるのに要ること: どれを規約にするか

### F-058 切替: 明細が 0 行の未算入の販売が無いことを確かめる
- 状態: 未検討
- 起票: 2026-12-15
- 今: Web の自動作成は、明細が 0 行の販売を束ねない（区分が無いため）。Web では明細 0 行の販売を作れない（保存は明細 1 行以上が要る）。手元の旧 DB にも無い
- ずれ: WinUI の請求の自動作成は区分を見ないので、明細 0 行の販売も入れる（SettlementAutoCreateService.cs:32-36）。`src/migration/precheck.ts` も `docs/runbooks/cutover.md` も、旧データにそれがあるか確かめない
- 案: A 切替のチェックに件数を足す（0 件を確かめる）、B 今のまま
- 決めるのに要ること: 本番の旧データでの件数

### F-059 清算 3（入出金・取引先）の設計の仮決定と依頼者に聞くこと
- 状態: 仮決定
- 起票: 2026-12-15
- 今: 清算 3a（入出金と充当）は下の自走の仮決定のとおり実装済み。3b（取引先）は未着手
- ずれ: WinUI との意図した違いは下の自走の仮決定の一覧のとおり（括弧の中が WinUI）
- 決めるのに要ること: 依頼者の本決定（下の「依頼者に聞くこと」）
- 設計: `docs/superpowers/specs/2026-12-15-settlements-cash-design.md`（§9.1 が builder check の答え）
- 案: 下の仮決定で進める（自走。依頼者は「推奨で進めて」）。他の案は設計の §3 と各項の括弧の中


自走の仮決定（このまま進める。変えるなら直すタスク）
1. 入口は WinUI の置き場所（§3 案 A）。お金の配下の入金・出金のメニューは作らず、清算 4 の精算の画面で満たす
2. 3a（入出金と充当）と 3b（取引先）の 2 つの計画に分ける（§9）。3a の間は入金の修正・取消・返金が無い
3. `guardCashActivity` は消さずに相殺・繰越だけで止める。文言を「相殺・繰越のある{請求|支払}は、まだ直せません。」に変える（§4.4。清算 4 で消す）
4. 状態だけの書き戻しは version を上げず版も足さない（F-013・ADR 006 のとおり。WinUI は入金の登録でも版を足す）
5. クローズ扱いへの登録・未確定の支払への出金・金額 1 以上は、サーバーでも止める（WinUI は画面で止める）（§5.3）。金額が 0・負・空・1 未満のとき、Web は画面でも止める（WinUI は欄の最小値 1 に寄せて登録する。WinUI のコードを読んだだけで、動かしてはいない）
6. 入出金の書き戻しでは税・清算額を計算し直さず、締めた金額の列を使う（S.md:163。WinUI は入金の登録でも全部計算し直す）
7. 同じ日の並びの決め手は 入金の作成時刻 → 充当の作成時刻 → id（§9.1 の 3。WinUI は Guid の順で決まらない。全部が同じ行の間の順は決めない）: 超過を外す順・FIFO・入金情報の並び・修正の付け直しの順
8. 詳細の入金情報の行は入金の行の金額（WinUI のコード）。SPEC-009 §請求詳細 5 の「当該請求／支払への充当額」とは違う
9. サマリの相殺額・入金額は絶対値（WinUI のコード・SPEC-009）。小計〜合計は清算 1 の符号つき（F-049）のまま
10. 過入金の知らせはダイアログ（WinUI と同じモーダル。［取引先を開く］の選択を持つ）。3a は［閉じる］だけ。出すのは WinUI が出す場面だけ（入金／出金の登録と、請求／支払・仕入・販売の保存）。削除・出荷と交付の切替では出さない（設計 §9.1 の 1）
11. 取引先一覧はページ送りなし、取引先詳細のログは 50 件ずつのページ送り
12. 取引先の画面のナビは P2 の地図どおり親「取引先」（WinUI は「レポート › 取引先」）
13. 未充当の充当で、支払だけ「決済済みでない」を条件にする（WinUI どおり。請求と支払で違う）
14. 詳細の入力中のプレビューは今の充当で 2 回の計算をし、残額・決済のバッジ・入金額とも保存した結果と同じ値を出す。WinUI は 1 回の計算なので、減額の直しかけでは違う（例: 請求 5,000・入金 3,000 を保存せず 2,000 に減らす → WinUI は「未決済」・入金額 3,000・残額 −1,000、Web は「決済済み」・2,000・0。保存すれば同じ）
15. スキーマは変えない（§5.6）
16. 清算重量未確定の支払への未充当の充当を止める（WinUI は止めない。§4.2。出金と同じ扱いにし、状態だけの書き戻しが交付ステータスを変えないようにする）
17. 出金後に清算重量を未確定に戻したときは、WinUI のコードとテストどおり要精算にせず未充当出金にする（SPEC-009 §請求詳細 5 の「要精算にする」とは違う。§4.3）
18. 有効な充当がある請求／支払は取引先を変えて保存できない（WinUI は変えられ、前の取引先の入金が充当されたまま残る。§4.4）
19. 未充当の充当が途中で止まるとき（充当日より後の入金が混ざる）は、1 件も充当しない（WinUI は 1 行ずつ保存するので、古い方の充当だけ残って止まる。例: 未充当 300（9/1）と 500（9/10）を充当日 9/5 で 600 充てると、WinUI は 300 が残り、Web は 0 件。文言は同じ）
20. 入出金の金額が int32 を超えるときは「金額が大きすぎます。」で止める（WinUI は欄の最大値に黙って丸める）。0・負・空・1 未満も止める（WinUI は最小値 1 に寄せる。5）
21. 要精算・差額 0 円・清算重量未確定の支払で［精算する］を押すと「清算重量未確定」の知らせを出す（WinUI は何も出さない。出金が入らないのは同じ）
22. 止めるときの知らせ（クローズ扱い・清算重量未確定・充当できる額が無いなど）と入出金の誤りはトースト（WinUI はダイアログ）。過入金の知らせだけダイアログ（10）
23. 請求／支払・伝票の取引先を変えた保存の知らせの額は、外した超過の額（WinUI は保存前の取引先と保存後の取引先の未充当の差）
24. 一覧にスマホ用のカードは作らない（今の一覧に作りが無い。設計 §6.3 と違う）。幅 390 でも表のまま、操作の列は右に固定
25. 仕入先ごとの流れの清算重量の直しでも過出金の知らせを出す（WinUI の仕入詳細の保存に当たる）。振り分けと明細の確定・確定の取消は金額が変わらないので出さない
26. 過入金の知らせの部品は `src/components/form/overpay-notice.tsx`、型と文言は `src/core/overpay.ts`（設計 §5.1 の `settlements/components/` と違う。§9.1 の 4。仕入・販売の client の部品から使うため）
27. 状態だけの書き戻し（`writeSettlementState`）は交付ステータスを書かない（設計 §5.1 と違う。§9.1 の 4。未確定の支払への出金・充当を止めるので変わる道が無い。交付が戻るのは伝票からの締め直しで、版の中で書く）
28. 共有の部品は `writeSettlementState` の下の `settleUnitCash(tx, unit, amounts)`。締め直しは金額を計算してからこれを呼び、今の充当を読み直して同じ 2 回の計算を通る（§5.2）
29. 取消の `cancelled_by` は `runInTransaction` が入れた `app.user_id` を SQL で読む（`CANCEL_MARK`、`platform/tx/cancel-mark.ts`。`closeSettlementUnit` は仕入・販売から呼ばれ userId を受けないため）
30. 未確定の判定は `hasUnconfirmedLine` 1 つ（`set-delivery-status.ts` から出した）。一覧の SQL とビューは今のまま。止める文言は `payableWeightBlocked(action)`（交付・出金・充当）
31. 入金のメモは入力の検証では任意で受けるが、登録のダイアログに欄を出さない（WinUI の登録のダイアログに欄が無い。設計 §5.3 は入力にメモを持つ）
32. 直しかけ（未保存）の詳細でも［入金を登録］・［充当する］は押せる（入出金は版を上げず、入力は残る。保存はその時の充当で締め直す）
33. 入金の登録で、入金の行と充当の作成時刻は同じトランザクションの時刻（§9.1 の 3。並びは入金の作成時刻で決まる）
34. 過入金の知らせの額は、外した充当の額（締め直し）と充当しなかった余り（登録）から出し、現在の未充当は書いた後の取引先の未充当を読む（設計 §5.3 の「前後の未充当の差」と同じ値）
35. 未充当の充当（`applyPartnerBalance`）はクローズ扱いを見ず、差額 0 は「充当」の文言で止める（設計 §6.2。先にクローズ扱いを見ると「充当」の文言が出ない）
36. テスト: 結合テストの年は 2098（ロールバック）・2099（同時）。E2E の額は販売の税率を固定せず画面の請求額から計算する。E2E は 8787 を別のプロセスが使うので、`playwright.config.ts` の 8787 を 8788 にした一時の設定（`playwright.tmp8788.config.ts`）で流して消す
37. 金額の欄は `numberFromField` を使わず `cashAmountFromField`（小数は偶数丸めで整数に。WinUI の欄の受け方に合わせるための例外）
38. 入金／出金の登録・充当が通ったとき、成功の知らせは出さない（ダイアログが閉じて画面が変わるだけ）
39. 「12.」のように小数点で終わる入力は 0 の文言（「金額は0より大きい値を入力してください。」）で止まる
40. トーストの説明の改行は全画面で改行として見せる（sonner の包みに `whitespace-pre-line`。締め待ちの自動作成の誤りのトーストにも効く）
41. 仕入先ごとの流れの［入力］でも、出金・交付などのある支払に入った仕入なら要精算の確認を出す（仕入詳細の保存と同じ確認。25 の知らせの前）
42. 競合で server が未確定の支払への出金を止めたときの本文は「…出金できません。」（WinUI は「…出金を登録できません。」）

依頼者に聞くこと
1. お金の配下の入金・出金（P2 §5.1・§7）: 清算 4 の精算の画面で満たすでよいか。清算 3 で簡単な入出金の一覧を足すか
2. 3a の間（切替前・手元だけ）は入金の修正・取消・返金が無くてよいか
3. 詳細の入金情報の行は WinUI のコードどおり入金の行の金額でよいか。SPEC-009 どおり「この請求／支払への充当額」にするか（1 つの入金を 2 つの請求に充てると、両方の請求に入金の全額が出る）
4. クローズ扱いの請求／支払への入金を、サーバーでも止めてよいか（WinUI は Domain では通す）
5. 取引先詳細のログのページ送り（WinUI は全部を 1 画面）
6. 過入金の知らせをダイアログで出してよいか（Web の保存の知らせはトースト）
7. 未確定の支払への充当を止める（16）・入金のある請求／支払の取引先を変えさせない（18）の 2 つの WinUI との違いを受け入れるか
8. 未充当の充当が途中で止まるとき、1 件も充当しない（19）でよいか。WinUI のように途中まで残すか
9. 直しかけのバッジ・入金額（14）: 保存した結果と同じ値（Web）でよいか。WinUI のように 1 回の計算の値にするか
10. 入出金の金額の最小値（5・20）: 0・負・空・1 未満を止める（Web）でよいか。WinUI のように 1 円に寄せて登録するか
11. 入金／出金の登録・充当が通ったときに成功の知らせ（トースト）を出すか（38。WinUI も出さない）

申し送り
- 清算 4: `guardCashActivity` を消す、サマリの相殺額に値を入れる、繰越の行と F-052 の引き算、超過外しの前に相殺の再充当（S.md:256「相殺が先に枠縮小」。§4.3 の 2 回の計算の前に入る）、精算の画面は 3a の `postCash`・`applyPartnerBalance` と同じ部品で古い順に充当する
- ホーム: 入金待ち・長く未入金・過入金の通知（S.md:241）。`dashboard-cash-service`・`notification-center-service` の期待値
- 切替: 返金充当の無い旧の返金（Q-068）は §4.6 の式で扱う。旧データで 1 つの入金の充当＋返金充当が入金額を超えていないかを切替のチェックで数えるか（表に CHECK が無いため）

### F-060 手元の `pnpm dev` が DB の接続を閉じずに溜める
- 状態: 未検討
- 起票: 2026-12-15
- 今: `src/platform/db/client.ts` の `getDb()` は、呼ぶたびに `createDb()` で postgres.js の接続（`max: 5`）を新しく作り、閉じない（コメントは「リクエストの終わりで Workers が片付けるので閉じない」）。共有は React の `cache` だけで、描画の 1 リクエストの中に限る（Server Action・Route Handler は共有を当てにせず、1 回呼んで渡す作り）。`idle_timeout` も渡していない（postgres.js の既定は 0 = 空いても閉じない）。`pnpm dev`（next dev。Node で動き、リクエストが終わっても接続は片付かない）で画面を何十回か動かすと、手元の Postgres が too many clients で止まり、recovery mode に落ちたこともある（清算 3a の Task 4・5 の実装者が見た。段ごとに dev を起動し直して避けた）
- ずれ: 12/14 に手元の Postgres が何度も落ちた件の原因かもしれない（推測。確かめていない）。本番（Workers + Hyperdrive）と `pnpm preview`（workerd）で同じことが起きるかは確かめていない。Workers はリクエストをまたいで接続を持てず、リクエストの終わりに片付くというのは今の作りの前提で、手元では見ていない
- 案: A dev では接続を 1 つ使い回す（globalThis に持つ。Workers の経路は今のまま）、B 今のまま（dev を起動し直す）
- 決めるのに要ること: 本番の経路（Workers + Hyperdrive）で接続がどう閉じるかの確認（Hyperdrive の接続数や、preview で同じ操作を繰り返したときの `pg_stat_activity` の数）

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
| 「開けるか」の判断（仕上げ済み・区分の停止で一覧へ戻す）が app のページに 2 か所書かれている | 1 | 2026-12-09 | 下書きの harness-reviewer | |
| E2E の `waitForResponse` が在席の通知（同じ URL への POST）でも解け、保存を待たずに進む（purchases.spec・item-categories.spec。units.spec の利用停止も 1 回落ちた） | 2 | 2026-12-09 | ADR 015 の実装と harness-reviewer | F-040 で規約に（解消） |
| 「取り返しのつかない操作」（確認の約 3 秒の待ち）の範囲。番号の付け直しは「元に戻せない」と出すが待たない | 1 | 2026-12-09 | ADR 015 の harness-reviewer | |
| app のページが `todayJst(new Date())` を呼ぶ（harvests・仕入先ごとの流れ・販売・請求／支払・設定・締め待ち・settlement-actions など src/app で 22 か所。清算 3a で client の部品 2 つ（`cash-entry-dialog.tsx`・`apply-balance-dialog.tsx`）にも）。A2「core は表示の整形だけ」に収まるか曖昧 | 24 | 2026-12-15 | 清算 2・清算 3a の最終の harness-reviewer | 台帳に載せて依頼者に聞く（今の置き場を決める） |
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

## クローズ済み

| 番号 | 題 | 決定 |
|---|---|---|
| F-051 | 清算 3（入出金）への申し送り | 清算 3a で対応（`guardCashActivity` は相殺・繰越だけで止める。要精算の確認は有効な入出金で出す。状態だけの書き戻しが version を上げないテストは `cash-state.int.test.ts`）。`guardCashActivity` を消すのは清算 4（F-059 の申し送り） |
| F-057 | 清算 2 の設計（締め待ち・請求／支払の自動作成） | 設計のとおり。聞いた 7 点は推奨のとおり（[ADR 023](decisions/023-settlements-pending.md)） |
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
