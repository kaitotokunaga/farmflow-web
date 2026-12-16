# 清算 4（相殺・繰越・精算）の設計

| 項目 | 内容 |
|---|---|
| 日付 | 2026-12-16 |
| 状態 | 仮決定（依頼者は「推奨で進めて」。§10.1 の仮決定は依頼者の確認待ち。聞くことは §10.2）。2026-12-16 に 2 つのレビュー（計画を書く人の読み直し・WinUI との突き合わせ）とコントローラーの判断を反映した（§9.1） |
| 前提 | [清算 1 の設計](2026-12-14-settlements-close-design.md)（ADR 022）、[清算 2 の設計](2026-12-14-settlements-pending-design.md)（ADR 023）、[清算 3 の設計](2026-12-15-settlements-cash-design.md)（ADR 024）、[P2 の UX 設計](2026-12-03-farmflow-web-p2-ux-design.md) §5.1・§5.3・§5.4・§7・§8、[データモデル](2026-12-05-data-model-redesign-design.md) §3.7・§4.4、ADR 006・009・010 |
| 申し送り | ADR 022 の違い 4（F-051）、ADR 023 の違い 6（繰越の取り込み）、ADR 024 の清算 4 への申し送り（`guardCashActivity` を消す・サマリの相殺額・繰越の行と F-052・超過外しの前に相殺の再充当・精算の画面）、F-052、F-061 の 30・39・48 |
| 業務仕様の正 | `../FarmFlow/docs/requirements/functional/settlements.md`（以下 S.md）、`../FarmFlow/docs/specs/009-settlements.md`（以下 SPEC-009） |
| WinUI 版の作り（略号） | `FarmFlow.Domain/Services/SettlementBalanceService.cs`（以下 SBS）、`FarmFlow.Domain/Services/PartnerActivityService.cs`（以下 PAS）、`FarmFlow.Domain/Services/SettlementAutoCreateService.cs`（以下 Auto）、`FarmFlow.Domain/Services/SettlementPrintAssembler.cs`（以下 Assembler）、`FarmFlow.Printing/SettlementPrintText.cs`（以下 PrintText）、`Views/SettlementUnitDetailPage.xaml(.cs)`（以下 Detail）、`Views/SettlementUnitListPage.xaml.cs`（以下 List）、`Views/PurchaseDetailPage.xaml.cs`（以下 PurchaseDetail）、`Views/SalesDetailPage.xaml.cs`（以下 SalesDetail）、`Helpers/UiCopy.cs`、`FarmFlow.Infrastructure/EfAppDataStore.cs`（以下 Ef） |
| 期待値 | `src/legacy-port/services/settlement-balance-service.test.ts`（以下 BalTests。清算 4 の 19 件と `Heal_*` 1 件が残る）、`src/legacy-port/store/settlement-query.test.ts`（以下 QueryTests。1 件が残る）、`FarmFlow.Infrastructure.Tests/SettlementCashScenarioTests.cs`（以下 Scn。legacy-port に写していない） |
| 確かめ方 | WinUI の動きはすべて**コードを読んだだけで、動かしていない**。行番号は 2026-12-16 時点の `../FarmFlow` |

## 1. 意図

同じ取引先の請求と支払を差し引く（相殺）、払い切れなかった請求／支払の残りを次の請求／支払に送る（繰越）、取引先ごとに相殺と入金／出金をまとめて片付ける（精算）を Web に足す。これで清算の 4 区切り（ADR 022）が終わり、切替の前提がそろう（ADR 023）。

なぜ: 清算 1〜3 は相殺・繰越のある請求／支払を「まだ直せません」で止めている（`guardCashActivity`）。切替で旧の相殺・繰越が入ると、その請求／支払は Web で何もできない。あわせて、清算 3 から残っている表示の差（入金繰越額。§4.8）を直す。

## 2. 範囲

### 2.1 ゴール

- 請求／支払の詳細で、相殺を選んで登録・更新・取消できる（WinUI の「相殺の選択」）
- 相殺の額は、請求／支払の金額・入出金・繰越が変わるたびに自動で「取れるだけ」に揃い直る（再充当）。世代を積み、元の額は消さない
- 請求／支払の詳細で、同じ取引先の未入金／未出金を繰越として取り込める（帯と［繰越を取り込む］）。締め待ちの自動作成でも取り込める（既定オン）
- 詳細のカード「繰越情報」「相殺情報」、サマリの繰越の行・相殺額・入金繰越額、一覧とサマリの合計が WinUI と同じ値になる（F-052 を閉じる）
- 取引先詳細のログに相殺・繰越の行が出る（`SAME_DAY_RANK` の 2）
- お金 › 精算の画面（P2 §5.4）: 取引先ごとに、請求と支払をチェックして 相殺 → 入金／出金 をまとめて行う
- `guardCashActivity` を消す。相殺・繰越のある請求／支払も保存・削除・伝票からの締め直しができる
- legacy-port の BalTests の残り 20 件と QueryTests の残り 1 件を移すか落とし、2 つのテストファイルを消す（移し終わる区切りの最後。§9）

### 2.2 非ゴール（どこで線を引くか）

| 入れない | 理由・どこで |
|---|---|
| 繰越の個別の取消（カードの［取り消す］） | WinUI に無い（Detail.xaml.cs:2372-2431 のカードはボタンを持たない）。繰越は元か先の削除でだけ取り消される |
| 未充当と相殺の相殺 | S.md:246 で「しない」 |
| 別の取引先との相殺 | SPEC-009:427-438 で保存不可。Web は候補にも出さない |
| 精算の画面での繰越・返金・修正 | P2 §5.4 で取引先詳細のまま |
| 印刷（相殺・繰越・入金繰越額の印字、備考の相殺の文） | Web に印刷がまだ無い。印刷の段階への申し送り（§5.10）。版の `amounts` と `offsets[]` には値を入れる（§5.3） |
| 起動時の修復（WinUI の `Heal_*`） | Web に起動時の修復が無い。BalTests の `Heal_*` は落とす |
| WinUI の永続の不具合（相手の請求／支払を保存しないこと） | 写さない（§4.14。仮決定 33） |

### 2.3 アンチゴール

- 相殺・繰越の額を画面の値で書かない。額はサーバーが実行のときに計算し直す（WinUI もほぼそう。違いは §4.2 の自分の相殺可能額）
- 相殺の再充当を画面の操作ごとに別々に書かない。再充当は 1 つの部品（§5.2 の `rebalanceOffsets`）と 1 つの書き戻し（§5.3 の `rebalanceAndWrite`）を通す
- 請求／支払の段のロックを 2 つ以上の部品に分けない。請求／支払の段は `lockSettlementScope` だけ、入金の段は今の `lockPartnerSources` と `lockCashEntryScope` の③だけ（§5.5）。`lockCashUnit` と `lockCashEntryScope` の②は `lockSettlementScope` を呼ぶ形に替わる
- 取消マークの表（`offsets`・`carryovers`）の行を消さない・書き換えない（`guard_append_only`）。`offset_generations` は追記だけ

## 3. 作り方の案

| 案 | 中身 | 判断 |
|---|---|---|
| **A（推奨）WinUI の置き場所＋精算の画面** | 相殺の選択・繰越の取込は請求／支払の詳細（WinUI と同じ）。精算の画面は P2 §5.4 のとおり新しいページで、同じユースケースの部品を使う | 採る。WinUI で覚えた操作がそのまま使え、精算の画面は ADR 024 で決めたお金のメニューの代わり |
| B 相殺は精算の画面だけ | 詳細から相殺を外す | 退ける。旧のデータの相殺を詳細から直せない。WinUI と操作が違う |
| C 精算の画面を作らない | 詳細だけ | 退ける。ADR 024 で「入金・出金のメニューは精算の画面で満たす」と決めた |

## 4. 業務の規則（WinUI）

### 4.1 対象額・相殺上限・相殺可能額（SBS:80-107）

- 対象額 = 清算額 − 相殺合計 + 繰越の受入 − 繰越の払出（SBS:80-81、S.md:91-94）。相殺合計は各相殺の**最新の世代の額**（SBS:109-122・569-575）
- 相殺上限 = max(0, 清算額 + 繰越 − 充当累計)（SBS:87-89 `ComputeOffsetCapacity`）。繰越は受入 − 払出（SBS:125-136）
- 相殺可能額 = max(0, 相殺上限 − 相殺合計)（SBS:84-85）。「X に触れる相殺を除いた相殺可能額」= max(0, 相殺上限 − X と結んでいない相殺の合計)（SBS:91-107）
- 差額 = 対象額 − 充当累計 = 相殺上限 − 相殺合計（相殺上限が 0 で切られないとき）。だから相殺を上限まで取ると差額は 0 以上になり、上限が 0 で切られたときだけ超過外し（清算 3 の §4.3）が要る。S.md:256 の「相殺が先に枠縮小」はこの順のこと

Web の今: `rules/settlement-close.ts` の `closeSettlement` は既に 対象額 = 清算額 − 相殺 + 繰越 を計算する（入力の `offsets: {latestAmount}[]`・`carryovers: {amount, direction}[]`）。`server/close-settlement-unit.ts` の `closeOf` が空の配列を渡しているだけ。

### 4.2 相殺の選択（登録・更新・選び直し）（Detail.xaml.cs:2483-2521・2893-3172、SBS:601-654）

入口は詳細の「相殺情報」カードの［選択］（Detail.xaml:442-464）。ボタンの有効は Detail.xaml.cs:363-365。

検証の順（WinUI のコードの順）:
1. 新規（未保存）なら「保存が必要です」（カードのヒントは「保存後に「選択」から登録できます。」Detail.xaml.cs:473-484）
2. 取引先が無ければ「入力不足」
3. 清算重量未確定の支払なら止める（`TryBlockPayableWeightUnconfirmedAsync(unit, "相殺")`。SPEC-009:76-80）
4. ダイアログを開く

ダイアログ（題「相殺の選択」）の並び（Detail.xaml.cs:2925-2939 の Grid の行の順）:
1. 「清算額：{清算額:N0} 円　／　いま相殺に回せる額：{自分の相殺可能額:N0} 円」。自分の相殺可能額は「自分に触れる相殺を除いた」もの = 相殺上限（自分の相殺は全部自分に触れるので）（Detail.xaml.cs:2972-2997）
2. 「相殺額合計：{n:N0} 円」
3. 「相殺後の残枠：{n:N0} 円」（2・3 は選ぶたびに計算し直す）
4. 相手の一覧
5. 欄「メモ（全相殺共通）」。既定は既存の最初の相殺のメモ

相手の一覧（Detail.xaml.cs:2483-2521）:
- 同じ取引先の反対の種別（請求なら支払）、自分以外、取消していない、「自分に触れる相殺を除いた相殺可能額」> 0 のもの（:2510）。並びは番号の降順（:2511）。行は「{番号}  {名称}（いま相殺に回せる額 {n:N0} 円）」。折りたたみで、開くと相手の内訳（対象の販売／仕入の表・調整項目・清算のサマリ）
- 既に結んでいる相手は既定でチェック。選んだ順の初めは、既に結んでいる相手を一覧の順（番号の降順）で並べたもの（:3014-3016）。新しくチェックした相手はその後ろに付く。チェックを外して付け直すと後ろに回る
- **既に結んでいる相手でも、その相手の残り（自分に触れる相殺を除いた相殺可能額）が 0 なら一覧に出ない**（:2510）。だから［更新］を押すと、その相手は選択に入らず、相殺は黙って取り消される（SBS:615-620）。チェックを押せない行（:3068 `if (!enabled) item.IsSelected = false;`）も同じく選択から外れる
- 相手が 0 件なら「相殺可能な{支払|請求}がありません。」、自分の相殺可能額が 0 なら「いま相殺に回せる額がないため、相殺できません。」。どちらも主ボタンを押せない
- 主ボタンは既存の相殺が 0 件なら［登録］、あれば［更新］
- 「既存の最初の相殺」（既定のメモ・日付）は WinUI では決まらない。`FindOffsetEntries`（SBS:583-596）は DB の返す順で、ORDER BY が無い。Web は 日付 → id の先頭と決める（仮決定 6）

実行（Detail.xaml.cs:3120-3172、SBS:601-654）:
- 残り = 自分の相殺可能額。**ダイアログを開いたときの値を使う**（:2972 で読み、:3126・:3138 でそのまま使う）。選んだ順に、額 = min(残り, 相手の「自分に触れる相殺を除いた相殺可能額」。これは実行のときに読み直す)。額 ≤ 0 の相手は飛ばす（飛ばした相手は選択に入らないので、既にあれば取り消される）
- 日付 = 既存の最初の相殺の日付、無ければ今日。メモは空白なら無し
- `ApplyOffsetSelections`: 選ばれなかった今の相手の相殺は取消（`CancelEntry`）。**残す相手は日付とメモを書き換え**（SBS:632-633）、額が違えば世代を足す。新しい相手は新しい相殺（額 = 計算した額、世代 1）
- 残す相殺は額が変わらなくても保存し直す（SBS:636）ので、`RecalculateAffectedByEntry` を通って両側が再交付必要になる（SBS:487-496。相殺は印字に関わる entry）
- 処理中「保存しています…」、失敗は「保存に失敗しました」
- 何も選ばずに実行すると、今の相殺は全部取り消される（知らせは無い）
- 選んだが額が全部 0 なら「相殺できません」「相殺額は0より大きい必要があります。」（選び直しの取消は書いた後）

### 4.3 相殺の再充当（`RebalanceOffsets`。SBS:251-317・1544-1598）

`RecalculateUnit`（SBS:251-269）の順: ① `RebalanceOffsets` → ② 金額を導く → ③ 差額 < 0 なら超過外し → ④ もう一度導く → ⑤ 相手それぞれを導く。

`RebalanceOffsets`:
- 種の請求／支払から、取り消していない相殺でつながる請求／支払を全部集める（BFS。連結成分）
- 成分の中の取り消していない相殺を (日付, Id) の順に 1 件ずつ見る。各相殺の次の額 = min(請求側の余地, 支払側の余地)。余地 = max(0, 相殺上限 − その側の**この相殺以外**の相殺合計（その時点の値）)
- 次の額が今の額と違えば、新しい世代を積む（`PushOffsetGeneration`）。減るだけでなく**増えもする**（相殺は常に「取れるだけ」に揃う）
- 世代を積むたびに、両側を再交付必要にする（交付済のときだけ。`MarkNeedsRedeliveryForOffset` SBS:1583-1598）
- 世代 1 は相殺を作ったときの額。`entry.Amount` は最初の額のまま変わらない（BalTests `Offset_generation_keeps_original_entry_amount`、Scn S5）
- 額が 0 になっても相殺は取り消さない（世代の額が 0 になるだけ）。0 になった相殺は対象額に効かない

**同じ日の順で結果が変わる**。例: 請求 R の相殺上限が 5,000 から 3,000 に下がる。R の相殺は o1（相手 P1）= 4,000 と o2（相手 P2）= 1,000、P1・P2 の相殺上限はどちらも 4,000。
- [o1, o2] の順: o1 = min(3,000 − 1,000, 4,000) = 2,000 → o2 = min(3,000 − 2,000, 4,000) = 1,000。結果 (2,000, 1,000)
- [o2, o1] の順: o2 = min(max(0, 3,000 − 4,000), 4,000) = 0 → o1 = min(3,000 − 0, 4,000) = 3,000。結果 (3,000, 0)

WinUI の同じ日の順は Guid の順（`OrderBy(e => e.EntryDate).ThenBy(e => e.Id)`）。日付は相殺の選択で書き換わる（§4.2）ので、並びは「書き換えた後の日付」で決まる。

1 回の `RebalanceOffsets` は 1 巡で、揃い切るとは限らない（先に見た相殺が、後に見る相殺の古い額で余地を切られると、後の相殺が減っても余りが残る）。ただし WinUI の書き込みの道は `RecalculateUnit` を 2 回以上呼ぶ（`AbsorbOverpayIfNeeded` SBS:1113・1117、`CreateCarryover` SBS:1022・1044・1045、`IsCarryoverSourceCandidate` SBS:744 など）ので、実際には多くの場合揃い切る。詳細を開いたときにも 1 回走る（Detail.xaml.cs:389）。

再充当が走るのは `RecalculateUnit` を通る全部: 請求／支払の保存・伝票からの締め直し・入出金の登録／取消／修正・繰越の取込・削除（相殺の相手）・詳細を開いたとき。

`HasExcessOffsets`（SBS:248）と確認「相殺に回している額が、いま相殺できる額を超えています。」（UiCopy.cs:96-103）:
- 請求／支払の詳細の保存（Detail.xaml.cs:3540-3660）では、再充当の後に確かめるので、**コードの読みではまず出ない**
- 仕入の保存（PurchaseDetail:1366-1387）は `WouldExceedOffsetsAfterSave`（:1573-1583）で、相殺合計 > 見込みの清算額 のとき確認の文言をこれに差し替える。見込みの清算額は **近似**（今の清算額 − この仕入の外税合計 + 保存後の外税合計。内税の混在・税の端数は再現しない、と :1571 のコメント）（4a の Task 9 で読み直した正しい式は §10.1 の 13: いま既に超えている（相殺合計 > 相殺上限）か、保存の見込み（相殺合計 > 清算額 − 保存済みの外税合計 + 消していない全明細の合計。内税の行も入る）で超えるとき。削除は「いま既に超えている」だけ）
- 仕入・販売の削除（PurchaseDetail:1482-1492、SalesDetail:1180-1190）: 要精算の確認か相殺の超過があるとき、補足（Caption）を差し替える。超過があれば ExcessOffsetWarning の補足、無ければ StatusResetWarning（削除用）の補足

### 4.4 相殺の取消（Detail.xaml.cs:2104-2245、UiCopy.cs:72-77）

- 相殺情報のカードの各行の［取り消す］→ 確認「相殺の取消」: 「この相殺を取り消します。」「請求と支払の相殺が無くなります。入金や出金の記録はそのままです。」「この内容で取り消しますか？」→ 処理中「削除しています…」→ 失敗は「削除できません」
- 取り消した相殺はカードから消える（`FindOffsetEntries` SBS:583-596 が取消を除く。選択のダイアログの既存の相殺・［登録］／［更新］・既定の日付とメモも、取り消していない相殺だけで決まる）
- 取り消した後、両側を再計算（両側の対象額が増え、要精算になりうる）

### 4.5 繰越の候補と作成（SBS:719-786・1012-1056、SPEC-009:86-110、S.md:263-271）

候補の条件（`IsCarryoverSourceCandidate` SBS:732-747。満たさないものは候補でない）:
- 先とは別の請求／支払、同じ種別、同じ取引先、取消していない
- 元の発行日 < 先の発行日（同じ日は不可。SBS:740）。発行日は WinUI でも Web でも必ずある（Web は `issue_date NOT NULL`）
- 元がまだ外へ繰り越していない（取り消していない繰越の元になっていない）
- 循環しない（先が元の祖先＝元へ繰越で入ってくる鎖の上にいない）
- 元の差額 > 0（`RecalculateUnit` をしてから見る）。過入金（差額 < 0）や 0 は候補でない（BalTests `Carryover_sources_are_positive_difference_only`）
- 交付済は条件でない。未交付でも候補（BalTests `Carryover_source_requires_earlier_issue_and_no_outgoing`）
- 元が清算重量未確定の支払なら、Web は候補にしない（WinUI は候補にして元を決済済みにするが、次の計算で戻る。仮決定 42・§10.2 の 4）。先が清算重量未確定の支払でも取り込める（`ImportCarryover_Click` Detail.xaml.cs:2712-2830 は未確定の止めを呼ばない。SPEC-009:80 で止めるのは印刷・交付・出金・相殺だけ。仮決定 38）
- 並びは発行日 → 番号（SBS:719-730。番号は Ordinal で比べる）

作成（`CreateCarryover` SBS:1012-1056）:
- 候補でなければ「繰越の条件を満たしていません。」（:1020）
- 額 = 元の差額（`RecalculateUnit` で再充当してから測る。SBS:1022-1025）。複数の元は並びの順に 1 件ずつ、そのたびに元の成分を再充当してから差額を測る（SBS:744・1022。仮決定 41）。0 以下なら「繰越できるのは未入金／未出金（差額が正）だけです。」（:1025。種別で選ばず「／」のまま 1 つの文）。画面に出すときは UiCopy.cs:245 で「繰越できるのは、まだ入金／出金されていない分だけです。」に言い換える
- 元の差額は繰越の分だけ下がって 0 になる。元は決済済み・正常（:1047-1053 で強制）に、交付は**据え置き**（S.md:133-134、SBS:503-511。BalTests `Carryover_source_requires…`・`Carryover_after_partial_cash…`）
- 先は対象額が増え、再交付必要（交付済のとき。SBS:487-496・799）。先に相殺があると、取り込んだ分だけ先の相殺上限が上がり、再充当で相殺が増えることがある（相手の対象額は下がり、相手が交付済なら再交付必要）
- 元の相殺は動かない（繰越の後の元は相殺上限が相殺合計とちょうど同じになる）
- 繰越の額は作った後に変わらない。先を減額しても同じ（Scn S6 `S6_carryover_amount_unchanged_on_destination_decrease`: 元の清算額 3,000 の繰越の後、先の販売を 5,000 → 2,000 に減らしても繰越額は 3,000 のまま取り消されない）
- 繰越の後に日付や元の額を直しても何も確かめない（先の発行日を元より前に直しても残る。元の額を後で直すと繰越額は変わらず、元の差額が 0 からずれる: 増えれば旗のため要精算、入金なしで減れば対象額が負で決済済みと負の残額。SBS:224-240）。Web も止めない（仮決定 40）
- 元の表示のバッジは決済済み（入金が一部あっても決済済み。BalTests `Carryover_after_partial_cash_shows_partially_carried_over`）。理由は、元の対象額が繰越の分だけ下がって差額 0 になり、決済が済む（`ApplyDerivedAmounts` SBS:322-377）から。`ToCashDisplayStatus` は `hasOutgoingCarryover` を受け取るが使っていない
- 元はこのとき決済済みの旗（`HasBeenFullySettled`）が立つ（SBS:363-364・1049）。だから繰越が後で取り消されると、元は入金の有無によらず **未決済・要精算** になる（差額 > 0 かつ旗が立っている。`DeriveReconciliation`）

### 4.6 繰越の取込（Detail.xaml.cs:587-607・2712-2830、Detail.xaml:61-80、SBS:787-804、Auto:56-61・92-97、List:516-522・634-655）

詳細の帯（黄色の警告、閉じられない）:
- 出す条件: 保存済みで、候補が 1 件以上
- 題「繰越の取込」、本文「同取引先に繰り越せる{未入金|未出金}が {n} 件（合計 {sum:N0} 円）あります。全部取り込むと元の要精算が解消されます。」、ボタン［繰越を取り込む］

ダイアログ（題「繰越の取込」）:
- ［繰越を取り込む］を押したときに候補が 0 件なら、何も出さずに帯を閉じる（Detail.xaml.cs:2719-2724）
- 行は「{番号}  {名称}（{未入金|未出金} {差額:N0} 円）」。名称は元の請求／支払の名称（`SettlementUnit.Name`。取引先名ではない）。既定で全部チェック、［取り込む］［キャンセル］
- 0 件で押すと「未選択」「取り込む元を選んでください。」
- 日付は今日。メモは無し
- 元ごとに `CreateCarryover` を試す。**誤りがあっても残りの元を続け**、最初の誤りだけを覚えて終わりに「繰越エラー」で出す（`UiCopy.OperationFailed` で包み、補足「内容を確認して、もう一度操作してください。」）。通った分は残り、誤りと取り込みが混じると「繰越エラー」の後に「繰越完了」が出る（Detail.xaml.cs:2794-2829）
- 処理中「取り込んでいます…」、終わりに「繰越完了」「{n} 件を取り込みました。」

自動作成（締め待ち）:
- チェック「未解消の差額を繰越として取り込む（既定オン）」（文言に「（既定オン）」まで入る。List:516）、既定でチェック（SPEC-009:508）
- オンなら、作った請求／支払ごとに `ImportPendingCarryovers(today)`（候補を全部取り込む → 先を再計算・再交付必要・保存）（Auto:56-61・92-97、SBS:787-804、Scn S9）。作る請求／支払の発行日は全部今日（Auto:48・85）
- 結果の知らせに、n > 0 のときだけ「\n繰越取込 {n} 件。」を足す（List:654-655）。WinUI は候補を絞ってから取り込み、取り込みで誤りが出れば自動作成ごと止まる（`ImportPendingCarryovers` SBS:787-804 と Auto:56-61・92-97 に try が無い。List:641-645）

### 4.7 繰越の計算と表示（SBS:125-136・171-207、Detail.xaml.cs:1784-1809・2372-2431）

- 受入（この請求／支払が先の繰越の合計）、払出（元の繰越の合計）。繰越 = 受入 − 払出（負にもなる。BalTests `Compute_carryover_*`）。取消・繰越でないもの・関係ないものは数えない
- サマリの受入の行: 元ごとに「{元の番号} からの繰越額」と額。払出の行: 先ごとに「{先の番号} への繰越額」。番号が無ければ「—」（「— からの繰越額」）。取消は出さない。額は `{N0} 円`。保存済みの値で、清算重量未確定でも出す（Detail.xaml.cs:1784-1809・3361-3383）。行が複数あるときの順は WinUI では決まらない（ORDER BY なし）。Web は 日付 → id（仮決定 39）
- 繰越情報のカード: 行は「{yyyy/MM/dd}  {受入|送出} · {未入金|未出金}  {額:N0} 円」、次の行に「元: {番号}  {名称}」（受入）／「先: {番号}  {名称}」（送出。名称は相手の請求／支払の名称）、メモ（あれば）。並びは (日付, Id)（SBS:702-717）。行が無ければ「登録はありません」

### 4.8 入金繰越額（`ComputeCashCarryoverApplied`。SBS:141-166、Detail.xaml.cs:1979-2007、List:300-330・405-425）

**繰越の行とは別のもの**。清算 3 の設計 §4.9 と F-052 は、これを繰越の行の分と読んでいたが、コードは次のとおり。

- この請求／支払への取り消していない充当のうち、充当した入金が取り消されておらず正の額で、**充当日 > 入金日** のものの合計（SBS:157-158 `if (allocationDate <= entry.EntryDate) continue;`）。入金と出金で分ける
- 清算 3a の未充当の充当（`applyPartnerBalance`。充当日の既定は今日。Detail.xaml.cs:2660）で既に起きる。入金の修正で入金日を前にずらすと、直接の充当（充当日は元のまま。SBS:1324-1328 で入金日より前にならないよう寄せる）も 充当日 > 入金日 になり、入金繰越額に入る。清算 3 から Web は WinUI と表示が違う
- 画面での使い道は**表示だけ**。差額・決済の状態・保存する列は変えない（Detail.xaml.cs:2047-2050 の差額は 対象額 − 充当累計）
  - サマリの行「入金繰越額」／「支払繰越額」: `- {N0} 円`、> 0 のときだけ出す（Detail.xaml.cs:1980-1987）
  - サマリの入金額／出金額 = max(0, 充当累計 − 入金繰越額 − 支払繰越額)（Detail.xaml.cs:1990）
  - 閉じた見出しの請求額／支払額 = 対象額 − 入金繰越額 − 支払繰越額（:1991・:1996）。残額（差額）はそのまま
  - 一覧の金額の列と、一覧のサマリの合計も 対象額 − 入金繰越額（List:300-330・405-425）
- **印刷でも使う**（Assembler:18-24、PrintText:22-23、`Helpers/SettlementPrintLayout.cs`:403・728-749・797-798、`FarmFlow.Printing/SettlementPrintHtml.cs`:39-51・166-180）。備考の相殺の文「{支払明細書|請求書} {番号、…} と相殺しています。」も印刷（PrintText:83-95）。Web に印刷はまだ無いので、印刷の段階への申し送り（§5.10）
- BalTests `Cash_carryover_applied_counts_only_later_allocations`: 08-15 の入金を 08-20 に充当した 700 は数える。08-20 の入金を 08-20 に充当した 300 は数えない
- Web の充当日は `cash_allocations` の充当日（`readUnitAllocations` の `allocationDate`）、入金日は `cash_entries.entry_date`。どちらも既にある

### 4.9 削除（void）と相殺・繰越（SBS:958-1004、S.md:117・288、UiCopy.cs:53-58）

- 請求／支払の削除の確認は、相殺・繰越の有無によらず常に「…相殺と繰越は取り消されます。…」を含む（UiCopy.cs:53-58 `DeleteSettlement`。Web は既に出している。`rules/settlement-text.ts`:65）
- 充当を取り消し、入出金以外（この請求／支払の相殺・繰越。元でも先でも）を取消マーク。行は消さない（BalTests `Void_unit_cancels_offset_and_carryover_without_removing_rows`、`Remove_settlement_cancels_instead_of_deleting`）
- 相殺の相手だけを再計算し、保存する（SBS:998-1003）。取消マークは `UpsertSettlement(entry, recalculate: false)`（SBS:969-971）で `RecalculateAffectedByEntry` を通らないので、取消そのものでは相手を再交付必要にしない。ただし相手の再計算で相手のほかの相殺に世代が積まれると、SBS:1580 でその相殺の両側が再交付必要になる
- 繰越の相手（元・先）は再計算しない。WinUI は詳細を開いたときに再計算される:
  - 先を削除したときの元: 旗が立ったままなので、入金の有無によらず 未決済・要精算 になる（SBS:242-246。入出金の取消と違い、旗を下ろさない）
  - 元を削除したときの先: 受入が減って対象額が下がる。入金済なら超過外しで入金が未充当に移る。先の交付は据え置き
  - Web はどちらもその場で書き戻す（仮決定 10）
- 入金・出金は未充当に残る（清算 3 のまま）

### 4.10 入出金の取消・修正と相殺（SBS:1178-1351）

- 取消（`CancelCashEntryCore`）は触れた請求／支払を `RecalculateUnit` する → 充当が減って相殺上限が上がり、相殺が**増える**ことがある（§4.3）
- 修正（`ReplaceCashEntry` SBS:1256-1351）は 元を取り消す（相殺の再充当が走る）→ 新しい入金を作る → 旧の充当先へ、`RecalculateUnit` の後の差額を上限に付け直す（充当日は元の充当日。新しい入金日より前なら入金日に寄せる :1324-1328）→ 付け直した請求／支払を再計算。つまり取消で相殺が増えた分だけ、付け直しの余地は減り、余りは未充当になる
- 入金の登録（`PostCash`）と未充当の充当は、差額までしか充当しないので相殺上限は相殺合計を下回らない。相殺は変わらない

### 4.11 取引先のログ（PAS:176-183・236-276、Ef:759-773）

- 種別「相殺」「繰越」、取消は「相殺（取消済）」のように後ろに付ける
- 同じ日の並びの順位は 相殺・繰越 = 2（Web は `SAME_DAY_RANK` に既にある）
- 金額は `entry.Amount`。相殺は**最初の世代の額**（今の額ではない）。SPEC-009:186-201 は「業務の画面は最新の額」と書く（§10.2 で聞く）
- 番号は entry の `ReceivableUnitId ?? PayableUnitId` の番号。相殺は請求側、繰越は先
- 日付 = entry の日付（相殺は選択で書き換わった日付）、メモ、作成時刻、id
- 取引先の絞り: entry の取引先が一致するか、請求／支払の取引先が一致するもの

### 4.12 精算の画面（P2 §5.4。WinUI に画面は無い）

WinUI に同じ画面は無い。P2 §5.4 は「WinUI で同じ操作を順にしたときと結果が一致すること」を求める。操作の並びは次で、WinUI の詳細で同じ順に操作したときの結果をゴールデンにする。

- 取引先ごとの表: もらう（未入金の請求の差額の合計）／払う（未出金の支払の差額の合計）／差引／最古の未決済の発行日
- 1 取引先を開くと、未入金の請求と未出金の支払を左右に並べてチェックする
- 1. 相殺: チェックした請求を発行日の古い順に、相手の支払も発行日の古い順に、それぞれの余地の min で結ぶ（WinUI の詳細で、古い請求から順に「相殺の選択」で支払を古い順に選んだのと同じ。相殺は請求と支払の組ごとに 1 本）。古い順の貪欲で全部の組を結ぶので、相殺の後に残額が残るのはどちらか片側だけ
- 2. 現金: 残額の残る側（請求なら入金、支払なら出金）で、残額のある最も古い 1 件に入れた額を `PostCash`（充当は min(額, 差額)。余りは未充当）。次の 1 件からは、順に「未充当の充当」をする。WinUI の未充当の充当で充てる額は **min(取引先の未充当の合計, その請求／支払の残額)**（Detail.xaml.cs:2648-2659）で、今回の余りだけではない（前からある未充当も含む。FIFO で古い未充当から使う）
- WinUI の未充当の充当の充当日は日付の欄で、既定は今日（Detail.xaml.cs:2660）。P2 §5.4 は「充当日はすべて入金日」
- 繰越・返金・修正はしない（§2.2。P2 §5.4）

### 4.13 表示の決まり

| 値 | 決まり | 出典 |
|---|---|---|
| 相殺情報のカード | 相手ごとに「{番号}  {名称}」、開くと「相手の詳細を開く」リンクと「相殺内容」（WinUI は畳まず、相手の内訳の表も常に出す。Web は表を写していない。F-063 の聞くこと 9）: 相手の{支払\|請求}対象額（相殺前）、相殺額、相殺後の相手{支払\|請求}対象額、相殺後の{請求\|支払}対象額 = 自分の清算額 − この相殺額。メモ（無ければ「—」）。［取り消す］ | Detail.xaml.cs:2104-2245 |
| 相殺額（カード・サマリ） | 最新の世代の額。サマリは合計の絶対値 `{N0} 円` | SBS:569-575、Detail.xaml.cs:1979 |
| カードの順 | 繰越情報 → 相殺情報 → 入金情報 | Detail.xaml:442-464 |
| サマリの並び | 小計 … 合計 → 線（常に） → 受入の行（あれば） → 線（受入の行があるときだけ） → 相殺額 → 入金繰越額（> 0） → 入金額 → 払出の行（あれば） | Detail.xaml:610-656・618-623、SPEC-009:83-84 |
| 金額の符号 | サマリの相殺額・入金繰越額・入金額・繰越の行は絶対値。小計〜合計は清算 1 の符号つき（F-049） | ADR 024 |
| 繰越元のバッジ | 外へ繰り越した請求／支払は差額 0 なので決済済み（特別な扱いは無い） | SBS:322-377、Detail.xaml.cs:2009-2013 |

### 4.14 WinUI の永続の癖（写さない）

WinUI は詳細の画面を離れるとメモリの作業の集合を捨てる（Detail.xaml.cs:424 `OperationalWorkingSet.Discard`、Ef:898-908）。保存（`UpsertSettlementUnit`）していない請求／支払の変更は DB に残らない。次の 3 つは相手を保存しない:
- 相殺の選択・取消で額が変わった相手
- 詳細の［繰越を取り込む］で取り込んだときの先。元（差額 0・決済済み・交付は据え置き）と繰越の行はその場で保存される（SBS:1046-1053、Ef:1186-1237）が、先の再計算と再交付必要はメモリの上だけで（SBS:461-499）、詳細の［保存］まで残らない
- 先を削除した後の元（SBS:958-1004 は繰越の相手を再計算も保存もしない）

そのため WinUI の一覧（Ef:561-592 は DB の版と作業の集合を合わせて読む）と取引先のサマリは、その請求／支払の詳細を開いて保存するまで古い値を出し続ける。詳細を開けば再計算で正しい値が出る。Web はその場で書いて揃える（仮決定 33）。§7.5 で「WinUI では詳細の画面でだけ成り立つ」と注を付けた基準がこれに当たる。

## 5. 決めたこと（作り）

### 5.1 置き場所

| ファイル | 中身 |
|---|---|
| `src/features/settlements/rules/offsets.ts`（新） | `offsetCapacity`・`offsetRoom`・`rebalanceOffsets`・`planOffsetSelection`・`OFFSET_MESSAGES` |
| `src/features/settlements/rules/carryover.ts`（新） | `isCarryoverCandidate`・`carryoverAccepted`・`carryoverSummaryLines`・`cashCarryoverApplied`・`CARRYOVER_MESSAGES` |
| `src/features/settlements/rules/settle-partner.ts`（新。4c） | `planSettlement`（精算の相殺の組と現金の割り振り） |
| `src/features/settlements/rules/settlement-text.ts` | `summaryLines` に繰越の行・入金繰越額を足す。`listAmountText` は 対象額 − 入金繰越額 |
| `src/features/settlements/rules/delivery-status.ts` | `deliveryAfterClose` の入力を「伝票から締め直した」と「印字に出る額が変わった」に分ける（§5.3） |
| `src/features/settlements/rules/version-content.ts` | `offsets: []` の固定（:167）をやめ、相殺の `{offsetId, amount}` を入れる |
| `src/features/settlements/rules/settlement-input.ts` | `cashLockedMessage` とそのテストを消す。`partnerLockedMessage` を直す（§5.4） |
| `src/features/settlements/server/settlement-scope.ts`（新） | `lockSettlementScope`（§5.5）と `readOffsetComponent` |
| `src/features/settlements/server/rebalance.ts`（新） | `rebalanceAndWrite`・`writeCounterpartClose`（§5.3） |
| `src/features/settlements/server/select-offsets.ts`・`cancel-offset.ts`（新。4a）、`import-carryovers.ts`（新。4b） | ユースケース（§5.4） |
| `src/features/settlements/server/cash-posting.ts`（新。4c の最初のタスク） | `postCash`・`applyPartnerBalance` から抜き出す部品（充当日を引数に取り、ロックと `runInTransaction` を持たない）。今のコードに「同じ部品」は無い |
| `src/features/settlements/server/settle-partner.ts`・`settlement-board.ts`（新。4c） | 精算のユースケースと読み取り |
| `src/features/settlements/server/close-settlement-unit.ts` | `guardCashActivity` を消す。§5.3 の順に組み替える。`opts.version` が無いときだけ自分でロックする |
| `src/features/settlements/server/void-settlement-unit.ts`・`auto-create-settlement-units.ts`・`cash-entry-scope.ts`・`cash-state.ts`・`save-settlement-unit.ts`・`set-delivery-status.ts`・`settlement-forms.ts`・`settlement-list.ts` | §5.4・§5.5・§5.7 |
| `src/features/settlements/components/offset-card.tsx`・`offset-select-dialog.tsx`（新。4a）、`carryover-card.tsx`・`carryover-import-dialog.tsx`（新。4b） | 詳細の部品 |
| `src/features/settlements/components/settle-board.tsx`（新。4c） | 精算の画面 |
| `src/features/partners/server/partner-logs.ts` | `arms()` に相殺（4a）・繰越（4b）の枝 |
| `src/app/(app)/settlement-actions.ts` | `selectOffsetsAction`・`cancelOffsetAction`（4a）・`importCarryoversAction`（4b）・`settlePartnerAction`（4c） |
| `src/app/(app)/settle/page.tsx`（新。4c） | お金 › 精算。ナビは `nav-items.ts` |
| `src/platform/tx/version.ts` | `VERSION_UNIQUE_CONSTRAINTS` に §5.8 の部分一意 2 つを足す（`action-result.ts` が conflict に変える一覧。§5.4） |
| `src/migration/copy-settlements.ts`・`precheck.ts` | §5.8 |

### 5.2 計算の形（`rules/`）

- `offsetCapacity({ clearingAmount, carryover, allocatedTotal })` = max(0, 清算額 + 繰越 − 充当累計)
- `offsetRoom(unit, offsets, excludeTouching?)`: §4.1 の「X に触れる相殺を除いた相殺可能額」
- `rebalanceOffsets({ capacity: Map<unitId, number>, offsets: {id, receivableId, payableId, amount, date}[] })` → `{ id, next }[]`（変わったものだけ）
  - 並びは 日付 → id。日付は**最新の世代の日付**（§5.8。WinUI は選択で書き換えた日付で並べる）。id の順は WinUI の Guid の順と同じになる見込み（.NET の `Guid` の比べ方と Postgres の `uuid` の並びが同じかは未確認。§10.3）
  - 1 件ずつ、その時点の他の相殺の額で余地を見る（WinUI と同じ逐次の貪欲）
  - **変わるものが無くなるまで巡を繰り返す**。2 つのレビューが別々に確かめたところ 3 巡以内で止まる。念のため上限（成分の相殺の数 + 1 巡）を置き、超えたら最後の巡の値で止める
- `planOffsetSelection({ ownRoom, picked: {unitId, room}[] in 選んだ順 })` → `{ unitId, amount }[]`（額 > 0 のものだけ）
- `isCarryoverCandidate(to, from, graph)`: §4.5 の条件。差額は引数で受け取る（I/O 無し）
- `carryoverAccepted(unitId, carryovers)`、`carryoverSummaryLines(unitId, carryovers, numberOf)`: §4.7
- `cashCarryoverApplied(allocations)`: §4.8。入力は `readUnitAllocations` の形（`entryDate`・`allocationDate`・入金の取消・額）
- `planSettlement`（4c）: §4.12・§5.9。入力はチェックした請求・支払（発行日・番号・相殺上限・今の相殺）、取引先の未充当、入れる額・入金日。出力は相殺の組と、現金の割り振り（`postCash` 1 件＋未充当の充当の列）

### 5.3 締め直しと再充当の順（`closeSettlementUnit` と `rebalanceAndWrite`）

相殺上限の入力:
- 清算額: **締めた金額の列 `clearing_amount`**。締め直している 1 件だけは、その場で計算した新しい清算額。清算重量未確定になった支払も列の値のまま縮める（未確定の間の清算額を 0 とみなさない。§10.2 で聞く）
- 繰越: 取り消していない繰越の受入 − 払出
- 充当累計: `readUnitAllocations` の取り消していない充当の合計。入出金の取消・修正では `cancelCashRows` の後に読む

`closeSettlementUnit`（保存・伝票からの締め直し・交付の切替・自動作成）の順:
1. ロック: `opts.version` が無いとき（伝票からの締め直し）だけ、自分で `lockSettlementScope([自分])` を呼んでトークンを得て、version + 1。`opts.version` があるときは、呼び手がロック済みのトークンを渡す
2. 自分の清算額を計算する（`closeSettlement` の清算額の部分。今の `readCloseSources` と同じ）
3. 成分を再充当する: `rebalanceOffsets`（自分は 2 の新しい清算額、他は列の `clearing_amount`）
4. 額の変わった相殺に世代を積む（日付とメモは前の世代を引き継ぐ）
5. 自分: 最新の相殺額・繰越で `closeOf` を作り直し、金額の列を書き、`settleUnitCash`（超過外し。相殺が先に枠縮小しているので、残りの超過だけ外れる）→ 交付 → 版
6. 他の請求／支払で、相殺合計か繰越が変わったもの、相殺の相手を足した・取り消したもの: `writeCounterpartClose`（下）

`rebalanceAndWrite(tx, token, opts)`（相殺の選択・取消・繰越の取込・削除・入出金の取消と修正・精算。締め直す 1 件が無いもの）:
- 入力: `token`（`lockSettlementScope` が返したロック済みの成分）、`operatedUnitId`（操作した 1 件。無ければ null）、`clearSettledIfNoCash: unitId[]`（入出金の取消の充当先だけ）、`keepDeliveryOf: unitId[]`（この操作で繰越の元になった・元でなくなった請求／支払。交付の据え置きの対象。下の 4）
- 流れ: 3 → 4 → 相殺合計か繰越が変わった請求／支払それぞれに `writeCounterpartClose` → 変わらないものは今までどおり状態だけの書き戻し（`writeSettlementState`。version を上げず版も足さない。ADR 024 の違い 11）（4a の最終レビューで足した: 相殺の相手を足した・取り消した請求／支払も、合計が変わらなくても同じ扱い。版の `offsets[]` が指す相手が変わるため。WinUI も世代を積む・取り消すたびに両側を再交付必要にする）
- 出力: 操作した 1 件の新しい `version` と `overpay`（その 1 件の超過だけ。相手・元・先の超過外しは知らせない。清算 3 §9.1 の 1）

`writeCounterpartClose`（税を計算し直さない。S.md:163。3a の仮決定 6）。`closeSettlementUnit` と同じ順で:
1. version + 1
2. 金額の列 `offset_amount`・`carryover_amount`・`target_amount` を書く
3. `settleUnitCash`（`clearSettledIfNoCash` は入出金の取消の充当先だけ）
4. 交付: 交付済で、**印字に出る額（相殺額・繰越額・対象額）が変わった**なら再交付必要。ただし `keepDeliveryOf` の請求／支払は、繰越額と対象額だけが変わったときは据え置く（§4.5）。同じ操作で相殺の額か相手が変わったら再交付必要（WinUI は世代を積むと SBS:1580 で元も再交付必要にする。ID の集合で一律に抑えない）
5. 最新の版の中身を写し、`amounts`（相殺額・繰越額・対象額）・状態（差額・決済・照合）・`offsets[]`・header を差し替えた版を `reclosed` で足す

交付の決まり（自分にも相手にも同じ）:
- 再交付必要は**印字に出る額が変わったときだけ**。今の `deliveryAfterClose`（`delivery-status.ts`:35）は `reclosedByDocument` だけで必ず再交付必要にする。これを「伝票から締め直した（清算 1 の決まり。印字の明細が変わりうる）」と「印字に出る額が変わった」に分ける。後者は `printContentChanged`（`delivery-status.ts`:69-79。`amounts` の全部のキーを比べる。確かめ済み）で見る（4a の最終レビューで足した: 相殺の相手を足した・取り消した請求／支払も、合計が変わらなくても同じ扱い。版の `offsets[]` が指す相手が変わるため。WinUI も世代を積む・取り消すたびに両側を再交付必要にする）
- 日付・メモだけの世代（§5.8）では version も版も交付も触らない
- WinUI は、額の変わらない残す相殺でも両側を再交付必要にする（§4.2）。削除では、相手のほかの相殺に世代が積まれたときを除き、相手を再交付必要にしない（§4.9）。Web は額で決めて揃える（仮決定 24。§10.2）

版:
- `reclosed` の意味を「伝票・相殺・繰越による自動の締め直し」に広げる（データモデル §119。仮決定 3）
- 自分の版にも `offsets[]` を入れる（`version-content.ts`:167 の `offsets: []` 固定を直す）

衝突:
- 入出金の取消・修正で相殺の額が変わると、その請求／支払の version が上がる。その請求／支払の詳細を開いていた人の保存は衝突になる（状態だけの書き戻しのときは衝突しない、という清算 3 の性質の例外）

### 5.4 書き込みのユースケース

| ユースケース | 入力（zod） | 流れ |
|---|---|---|
| `selectOffsets`（4a） | `unitId: Id`・`side`・`version: int`・`picked: Id[]`（選んだ順。**空も可** = 全部取消。重複は不可）・`memo: string \| null`（前後の空白を落とし、空なら null）・`seenOffsetIds: Id[]`（空も可） | ロック（種 = 自分 + `picked` + 今の相手）→ 検証（§4.2 の 1〜3、相手が同じ取引先・反対の種別・取消していない・清算重量未確定でない）→ seen（§5.6）→ `planOffsetSelection`（自分の相殺可能額は実行のときの値。仮決定 25）→ 選ばれない相手を取消マーク、残す相手で額・日付・メモのどれかが違えば世代、新しい相手は相殺と世代 1（日付 = 既存の最初の相殺（日付 → id の先頭）の日付、無ければ今日）→ `rebalanceAndWrite`。`picked` が 1 件以上で額が全部 0 なら `rule_violation`「相殺額は0より大きい必要があります。」（何も書かない。仮決定 9） |
| `cancelOffset`（4a） | `offsetId: Id`・`unitId: Id`（画面の請求／支払）・`side`・`version: int` | ロック（種 = 両側）→ 取消済なら `rule_violation` `CASH_MESSAGES.alreadyCancelled`（既存の文言）→ 自分の version を確かめる → 取消マーク → `rebalanceAndWrite`（両側） |
| `importCarryovers`（4b） | `unitId: Id`・`side`・`version: int`・`fromUnitIds: Id[]`（**1 件以上**。重複は不可） | ロック（種 = 先 + 元）→ 先の version を確かめる → 元を 発行日 → 番号 の順に 1 件ずつ: 成分を再充当 → 元の今の差額で候補か確かめる（1 件でも違えば `rule_violation`「繰越の条件を満たしていません。」で全部止める。仮決定 8）→ 額 = その差額で `carryovers` を足す（日付は今日。仮決定 41）→ `rebalanceAndWrite`（`keepDeliveryOf` = 元）。先は再交付必要、元は交付を据え置き。先が清算重量未確定の支払でも止めない（仮決定 38） |
| `voidSettlementUnit`（変更。4a で相殺、4b で繰越） | 今のまま | ロック（種 = 自分 + 繰越の元／先）→ 今の流れ → この請求／支払の相殺・繰越を取消マーク → `rebalanceAndWrite`（相殺の相手の成分・繰越の元と先。`keepDeliveryOf` = 繰越の元。元に `clearSettledIfNoCash` は渡さない: 旗が立ったまま要精算になる。§4.9）。WinUI と違い、繰越の相手もその場で状態を書き戻し、額が変わった相手・先は再交付必要にする（仮決定 10） |
| `autoCreateSettlementUnits`（変更。4b） | `importCarryovers: boolean`（既定 true） | §5.5 の自動作成の段。結果に取り込んだ件数を足す。ロックの後にもう候補でない元は取り込まず、数えない（WinUI が候補を絞ってから取り込むのと同じ結果。仮決定 32） |
| `cancelCashEntry`・`replaceCashEntry`（変更。4a） | 今のまま | `lockCashEntryScope` の②を `lockSettlementScope`（触れた請求／支払の成分）に替える。取消・付け直しの後に `rebalanceAndWrite`。修正の付け直しの上限は再充当の後の差額（§4.10） |
| `postCash`・`applyPartnerBalance`（ロックの道だけ変える） | — | 相殺は変わらない（§4.10）。`lockSettlementScope([自分], { component: false })` で自分 1 行だけロックする。再充当しないし、後から他の請求／支払の行を取らないので、成分は要らない |
| `settlePartner`（4c） | §5.9 | §5.9 |

- 部分一意（§5.8）の違反は `conflict` として返す。制約名を `VERSION_UNIQUE_CONSTRAINTS`（`platform/tx/version.ts`:17）に足し、`action-result.ts` の今の一覧の扱いに乗せる（名前が「版」に限られなくなるので、計画で名前を直すかを決める）
- `guardCashActivity` と `cashLockedMessage`（`settlement-input.ts`:41）とそのテスト（`settlement-input.test.ts`:223-224）を消す。`readCashActivity` は保存の取引先の変更の止め（`save-settlement-unit.ts`:193-198）が使うので残す
- 取引先の変更の止めは「充当があれば」に加えて「相殺・繰越があれば」も止める（相殺・繰越は取引先をまたげない。仮決定 11）。WinUI に当たる文言は見つからなかった（Detail・SBS に無い）ので、`partnerLockedMessage` を Web の文言「入金・相殺・繰越のある請求は、得意先を変えられません。」／「出金・相殺・繰越のある支払は、仕入先を変えられません。」にする
- `readStatusResetWarning` は変えない。WinUI の `NeedsStatusResetWarning`（SBS:867-876）は 交付済・決済済み・取り消していない入金・取り消していない相殺 を見て、繰越は見ない。Web は既に入金と相殺を見ている

### 5.5 ロックの順と同時の操作

決まり（清算 3 のまま）: 伝票 → 請求／支払（ID 昇順、FOR NO KEY UPDATE。§8・仮決定 36）→ 入金／出金（ID 昇順）。

清算 4 で変わること: 相殺の再充当は連結成分の全部の請求／支払を書きうる。だから「請求／支払」の段は、操作した 1 件だけでなく**種から相殺でつながる成分の全部**をロックする。

`lockSettlementScope(tx, seedIds, opts?: { component?: boolean })`（新。請求／支払の段のただ 1 つの部品）:
1. ロックせずに、種から取り消していない相殺で BFS して成分の id を集める（`component: false` なら種だけ）。繰越はたどらない（繰越の元・先は呼び手が種に入れる）
2. 成分の全部を ID 昇順で `SELECT … FOR NO KEY UPDATE`
3. 読み直す。成分が増えていれば（①の後に相殺が足された）`conflict`。**種の繰越の隣（種が元・先の取り消していない繰越の相手）が増えていても `conflict`**。減っているだけなら通す
4. トークン（ロックした成分の id と行）を返す。`rebalanceAndWrite` と `closeSettlementUnit` はトークンを引数に取る。トークンは 1 トランザクションで 1 つしか作れないようにする（`tx` に印を付け、2 回目は例外。型でトークンを要求して、ロックしていない成分を書けなくする）

今 1 件をロックしている 6 か所を入れ替える（4a の最初のタスク。動きは変えない）:

| 場所 | 今 | 替えた後 |
|---|---|---|
| `cash-state.ts`:158 `lockCashUnit` | 1 件を FOR UPDATE | `lockSettlementScope([自分], { component: false })` |
| `cash-entry-scope.ts`:107-114（②） | 充当先を ID 昇順で FOR UPDATE | `lockSettlementScope(充当先)` |
| `close-settlement-unit.ts`:376-380（`opts.version` を渡さない道。伝票からの締め直し） | `UPDATE … version + 1` で 1 件をロック | `lockSettlementScope([自分])` → version + 1 |
| `save-settlement-unit.ts`:171 | `bumpVersion` で 1 件をロック | `lockSettlementScope([自分])` → `bumpVersion`（同じトランザクションで既にロックした行なので待たない） |
| `set-delivery-status.ts`:25 | 同上 | 同上 |
| `void-settlement-unit.ts`:35 | 同上 | `lockSettlementScope([自分, 繰越の元・先])` → `bumpVersion` |

入れ替えのタスクの門は、既存の同時実行の結合テストと全部の E2E（F-062 の時間切れに注意）。

1 つのトランザクションで `lockSettlementScope` を呼ぶのは **1 回だけ**。種は先に全部集める（2 回目を呼ぶと、1 回目より小さい ID を後から取ることになる）。例外は自動作成の新しい行だけ（下）。

| 入口 | 伝票 | 請求／支払の種 | 入金 | 再充当 | version + 1・版 | 再交付必要 |
|---|---|---|---|---|---|---|
| 請求／支払の保存 | 伝票（今のまま） | 自分 | — | する | 自分 `updated`、額が変わった相手 `reclosed` | 自分は清算 1 のまま（`printContentChanged`。相殺額・対象額も `amounts` に入るので比べられる）。相手は印字に出る額が変わったら |
| 伝票からの締め直し（仕入・販売の保存／削除、出荷の切替） | 伝票 | 所属の請求／支払 | — | する | 自分・相手 `reclosed` | 自分は清算 1 のまま（伝票から締め直した）。相手は印字に出る額が変わったら |
| 交付の切替 | — | 自分 | — | する | 自分 `updated`。成分が揃い切っていない（切替のデータなど）と、相手の額が変わって相手に `reclosed` が付くことがある | 清算 1 のまま。相手は額が変わったら |
| 削除 | 伝票 | 自分 + 繰越の元・先 | — | する（相手の成分） | 自分 `voided`、額が変わった相手・元・先 `reclosed` | 額が変わった相手・先。元は据え置き |
| 入金の登録・未充当の充当 | — | 自分だけ（`component: false`） | 未充当の元（`lockPartnerSources`） | しない（§4.10） | なし（状態だけ） | なし |
| 入金の取消・修正 | — | 充当先の成分 | 入金と返金 | する | 額が変わった請求／支払 `reclosed` | 額が変わったら |
| 返金／返還 | — | — | 未充当の元 | しない | なし | なし |
| 相殺の選択 | — | 自分 + 選んだ相手 + 今の相手 | — | する | 額が変わった全部 `reclosed`（自分も） | 額が変わったら |
| 相殺の取消 | — | 両側 | — | する | 同上 | 同上 |
| 繰越の取込 | — | 先 + 選んだ元 | — | する | 先・元 `reclosed`、額が変わった相手も | 先と相手。元は据え置き |
| 自動作成 | 伝票（今のまま） | 全部の束の候補の元 | — | する | 作った 1 件 `created`、元 `reclosed` | 元は据え置き |
| 精算（4c） | — | チェックした全部 | 未充当の元 | する | 額が変わった全部 `reclosed` | 額が変わったら |

- 相殺・繰越のユースケースは入金の行をロックしない（未充当を使わない）。ただし §8 の外部キーの待ちの輪を見る
- 相殺の選択・取消・繰越の取込は、自分の `version` を確かめてから（`bumpVersion` と同じ衝突）、自分にも `reclosed` の版を足す（自分の version の確かめは、画面の古い内容で相殺を選ぶのを止めるため。§5.6）

自動作成（`auto-create-settlement-units.ts`。今は束ごとに作って締める）:
- 作る前に、束ごとの取引先・種別で候補の元を読む（発行日 < 今日・外へ繰り越していない・差額 > 0。差額は締めた列で見る）。全部の束の元をまとめて 1 回の `lockSettlementScope` に渡す
- その後に束ごとに作り、取り込む。ロックの後に読み直して、もう候補でない元は取り込まない（自動作成は全部か無しの対象にしない。WinUI も候補を数え直して取り込む）
- 同じ実行で作った請求／支払は発行日が全部今日なので、互いの元にはならない（SBS:740 の同じ日は不可。Auto:48・85 も発行日 = 今日）。取引先が違えば相殺の成分も重ならない
- 作った新しい行は元のロックの後に作る。新しい行は他のトランザクションから見えず待たれないので、順の外でも待ちの輪にならない（§8 で確かめてほしい）

### 5.6 開いた後に増えたもの（seen）

清算 3b の `seenUnitIds`／`seenRefundIds` と同じ考え: 画面が見ていないものが増えていれば `conflict`、減っているだけなら通す。

- 相殺の選択: `seenOffsetIds` = ダイアログを開いたときの自分の取り消していない相殺の id。実行のときに、自分の取り消していない相殺に `seenOffsetIds` に無いものがあれば `conflict`（見ていない相殺を黙って取り消さない）。加えて自分の `version` を確かめる
- 相殺の選択の一覧: 既に結んでいる相手は、残りが 0 でも一覧に出し、チェックを付けたままにする（WinUI は出さずに黙って取り消す。§4.2。仮決定 23）。実行のときの額が 0 なら、その相殺は取り消さず額 0 の世代のまま残す（再充当と同じ扱い）
- 繰越の取込: `fromUnitIds` が全部今も候補か（§5.4）。帯の件数が開いた後に増えていても、選んだものだけ取り込むので衝突にしない
- 相殺の取消: `offsetId` が取消済なら止める。自分の `version` を確かめる
- 精算（4c）: チェックした請求・支払ごとの `version`。違えば `conflict`
- 額はどれも**実行のときの値**で計算し直す。WinUI は自分の相殺可能額だけ、ダイアログを開いたときの値を使う（Detail.xaml.cs:2972・3126・3138）。Web は自分の分も実行のときに読み直す（仮決定 25）。画面の「相殺額合計」とずれることがある（その間に入金があったときなど）

### 5.7 ほかの機能への影響

- 取引先詳細のログ（`partners/server/partner-logs.ts` の `arms()`）: 2 つの枝を足す
  - 相殺（4a）: 取引先は `offsets.partner_id`（仮決定 12）、日付は最新の世代の日付、番号は請求側の番号、額は**最新の世代**（§10.2 で聞く。WinUI は最初の額）、取消は「相殺（取消済）」、メモは最新の世代のメモ
  - 繰越（4b）: 取引先 `carryovers.partner_id`、日付 `carryover_date`、番号は先の番号（先を削除した後の「繰越（取消済）」は番号が空。相殺の削除した請求と同じ）、額 `amount`、取消は「繰越（取消済）」、メモは無し
  - 並びは F-061 の 7（作成時刻 → id → 種別）のまま。同じ日は `SAME_DAY_RANK` の 2
- 一覧（`settlement-list.ts` の `listSettlementUnits`・`getSettlementSummary`）: 金額 = 対象額 − 入金繰越額（§4.8。SQL で、充当日 > 入金日 の充当の合計を引く）。F-052 を閉じる（4a の 2 番目のタスク）
- 詳細（`settlement-forms.ts` の `getSettlementForm`）: `offsets`（相手の番号・名称・相手の内訳・額・メモ・日付）、`carryovers`（受入・払出の行）、`carryoverCandidates`（帯の件数と合計）、`cashCarryoverApplied` を足す
- 入力中のプレビュー（`settlement-form.tsx`:215-262）: 保存済みの相殺の額・繰越を入れて計算する（WinUI の `ComputePreview` Detail.xaml.cs:2026-2050 は保存済みの相殺・繰越を使う）。プレビューでは再充当しない（WinUI と同じ。保存すると再充当で額が変わることがある）
- 仕入の保存の確認（§4.3）: 相殺合計 > 保存後の見込みの清算額 のとき、確認の文言を ExcessOffsetWarning にする。見込みは WinUI と同じ近似（今の清算額 − この仕入の外税合計 + 保存後の外税合計）。仕入の画面は settlements の `index.ts` から相殺合計の読み取りを使う（4a。仮決定 13）（式は §10.1 の 13 が正。ここの「外税合計」どうしの近似は読み違い）
- 仕入・販売の削除の確認（§4.3）: 要精算の確認か相殺の超過があるとき、補足を差し替える（超過なら ExcessOffsetWarning の補足、無ければ今の要精算の補足）。請求／支払の削除の確認は今のまま（既に「相殺と繰越は取り消されます。」を常に出す）

### 5.8 スキーマ

| 変更 | 理由 | マイグレーション |
|---|---|---|
| `offset_generations.memo text NULL` を足す | 相殺のメモ（WinUI は持つ。今の Web は持たず、切替でも落ちる）。メモだけを変えたら、同じ額で新しい世代を積む | 列の追加だけ。既存の行は NULL |
| `offset_generations.offset_date date` を足す（NOT NULL。既存の行は `offsets.offset_date` で埋めてから NOT NULL にする） | WinUI は残す相殺の日付を選択のたびに書き換え（SBS:633）、再充当の並び（§4.3）とログ・カードの日付はその日付で決まる。`offsets` は追記だけの表で書き換えられないので、日付を世代に持たせる。並び・表示は最新の世代の日付。`offsets.offset_date` は最初の日付として残す | 列の追加 → 埋める → NOT NULL |
| ビュー `offset_amounts`（`views.ts`:178）に `memo`・`offset_date` を足す | 最新の世代の額・メモ・日付を 1 か所で読む | ビューの作り直し（DROP → CREATE） |
| `carryovers` に部分一意 `(from_unit_id) WHERE NOT cancelled` | 元は 1 回しか外へ繰り越せない（§4.5）。同時の取込で 2 本できるのを DB で止める | 部分 index |
| `offsets` に部分一意 `(receivable_unit_id, payable_unit_id) WHERE NOT cancelled` | 同じ組の相殺は 1 本（`ApplyOffsetSelections` は同じ相手の相殺を 1 本に保つ） | 部分 index |

- 足さないもの: `offsets.memo`（追記だけの表で書き換えられない）
- 切替（`src/migration/copy-settlements.ts`:61-74）: 旧の相殺のメモと日付を、写す世代に入れる。旧は「相殺の行（メモ・日付）＋世代の列（額）」なので、全部の世代に相殺の日付を入れ、メモは最新の世代に入れる（§10.2 で聞く）
- 部分一意が旧のデータで破れると、切替の INSERT が落ちて切替が止まる。だから数え上げは `cutover check`（後）でなく `src/migration/precheck.ts`（migrate の前）の blocking に置く: 「取り消していない繰越で、同じ元を持つものの余り」「取り消していない相殺で、同じ (請求, 支払) を持つものの余り」

### 5.9 精算のユースケース（4c）

4c の最初のタスク: `postCash`・`applyPartnerBalance` から部品を抜き出す（`cash-posting.ts`）。今の 2 つはそれぞれ `runInTransaction` とロック（`lockCashUnit`・`lockPartnerSources`）を持ち、充当日を自分で決めるので、精算の 1 トランザクションの中から呼べない。抜き出す部品は 充当日を引数に取り、ロックとトランザクションを持たない。今の 2 つのユースケースはその部品を呼ぶ形に替える（動きは変えない）。

入力（zod）: `partnerId: Id`・`receivables: {id: Id, version: int}[]`・`payables: {id: Id, version: int}[]`（合わせて 1 件以上）・`amount: int >= 0`・`entryDate: date`・`memo: string | null`。

`settlePartner` は 1 トランザクション:
1. ロック: `lockSettlementScope(チェックした請求・支払)` → 額 > 0 なら `lockPartnerSources(取引先, 現金の側)`（現金の側は §4.12 の 2。相殺の見込みから決まる）
2. 検証: 全部が同じ取引先・取消していない・version が同じ・清算重量未確定の支払が無い（現金の側に限らず。相殺も止める）
3. `planSettlement` で相殺の組（請求の発行日の古い順 × 支払の発行日の古い順、それぞれの余地の min）を作り、新しい相殺を足す（日付 = 入金日。既にある組はそのまま。再充当で既に取れるだけになっている。**チェックしていない相手との既存の相殺は取り消さない**。詳細の「相殺の選択」と違う。仮決定 14）
4. `rebalanceAndWrite`
5. 額 > 0 なら、現金の側の残額のある最も古い 1 件へ、抜き出した部品で入金／出金（充当 = min(額, 差額)、充当日 = 入金日。余りは未充当）。次の 1 件から順に、未充当の充当で **min(取引先の未充当の合計, その請求／支払の残額)** を充てる（§4.12。前からある未充当も使う。FIFO で古い未充当から。充当日 = 入金日）。未充当が尽きたら止める
6. 余りが残れば未充当のまま。結果に過入金を載せる（清算 3 の知らせ）

- 古い未充当が先に使われると、その充当は 充当日 > 古い入金日 になり、入金繰越額が出る。P2 §5.4 の「同じ現金 TX から」とは限らない（仮決定 15）
- 入金日を過去にすると、今回の入金は FIFO で入金日の位置に並ぶ（清算 3 の FIFO の順。入金日 → 作成時刻 → id）。そのため今回の入金より新しい日付の未充当が後に回る
- WinUI の未充当の充当の充当日は既定が今日。ゴールデンが WinUI の既定の操作と一致するのは入金日が今日のとき（仮決定 16）
- 入金と出金の両方を持つ（ADR 024 の決定「お金の配下の入金・出金のメニューは精算の画面で満たす」、P2 §5.1・§5.4）

### 5.10 印刷の段階への申し送り

Web の印刷を作るときに、次を WinUI と合わせる（清算 4 では作らない）:
- 入金繰越額・支払繰越額の印字（Assembler:18-24、PrintText:22-23、`Helpers/SettlementPrintLayout.cs`:403・728-749・797-798、`FarmFlow.Printing/SettlementPrintHtml.cs`:39-51・166-180）
- 備考の相殺の文「{支払明細書|請求書} {相手の番号、…} と相殺しています。」（PrintText:83-95）
- 繰越の元の前回の清算・前回の入金（Assembler:23 `ComputeCarryoverSourceSnapshot`）
- 版の `amounts`・`offsets[]` は清算 4 で入るので、印刷はそれを読む
- legacy の `settlement-print-assembler.test.ts` の `Carryover_applied_amount_uses_allocation_date_not_issue_date`（:380）と `Remarks_include_offset_counterpart_unit_numbers`（:132）は印刷の段階で移す

## 6. 画面

### 6.1 請求／支払の詳細（4a・4b）

PC:

```
┌ 請求 R-0012  ○○農園            [決済済み][交付済]        ┐
│ ⚠ 繰越の取込（黄・閉じられない）                     (4b) │
│ 同取引先に繰り越せる未入金が 2 件（合計 3,500 円）あります。│
│ 全部取り込むと元の要精算が解消されます。 [繰越を取り込む] │
├───────────────────────────────────────────────┤
│ … 対象の販売・調整項目（清算 1 のまま）                    │
│ 繰越情報                                             (4b) │
│  2026/08/20  受入 · 未入金  1,200 円                      │
│  元: R-0008  ○○農園 7月分請求                             │
│ 相殺情報                                        [選択]    │
│  ▸ P-0031  ○○農園                         相殺額 2,500 円 │
│     相殺内容 … メモ …                         [取り消す]  │
│ 入金情報（清算 3 のまま）                                 │
├ サマリ ───────────────────────────────────────┤
│ 小計 / 消費税 / 合計                          12,000 円   │
│ ───                                                       │
│ R-0008 からの繰越額                            1,200 円   │
│ ───                                                       │
│ 相殺額                                         2,500 円   │
│ 入金繰越額                                    - 700 円    │
│ 入金額                                         3,000 円   │
│ R-0020 への繰越額                              （あれば） │
└───────────────────────────────────────────────┘
```

スマホ（幅 390）: カードは縦に 1 列。相殺の行は「P-0031 ○○農園 / 2,500 円」を 2 行にし、開くと相殺内容。［選択］はカードの見出しの右。帯のボタンは本文の下に全幅。

- カードの新規のヒント: 相殺「保存後に「選択」から登録できます。」、繰越は帯の［繰越を取り込む］から（カードに追加のボタンは無い）
- 清算重量未確定の支払では［選択］を押せない（押すと清算 3 の未確定の文言。WinUI は押してから止める。Web は押せなくし、サーバーでも止める。仮決定 19）
- 帯は相殺・入金の操作の後に読み直す（候補の差額が変わるため）。帯とダイアログは同じ読み取りの値を使い、押したときに読み直さない（WinUI の「押して 0 件なら帯を閉じる」は Web では起きない。古ければサーバーが止める）
- 繰越情報のカードの「{名称}」は相手の請求／支払の名称（取引先名ではない）

### 6.2 相殺の選択のダイアログ（4a）

```
┌ 相殺の選択 ───────────────────────────────┐
│ 清算額：12,000 円　／　いま相殺に回せる額：9,000 円   │
│ 相殺額合計：2,500 円                                 │
│ 相殺後の残枠：6,500 円                               │
│ ☑ P-0031  ○○農園（いま相殺に回せる額 2,500 円）  ▸  │
│ ☐ P-0029  ○○農園（いま相殺に回せる額 8,000 円）  ▸  │
│ メモ（全相殺共通） [                         ]       │
│                          [キャンセル] [更新]         │
└────────────────────────────────────────┘
```

- 並びは WinUI どおり（合計・残枠が一覧の上。Detail.xaml.cs:2925-2939）
- 選んだ順に min で計算（§4.2）。開いたときは既に結んでいる相手が番号の降順で先頭。チェックを外して付け直すと順が後ろになる
- 既に結んでいる相手で残りが 0 のものも、チェックを付けて出す（仮決定 23）
- スマホは全画面のシート。相手の内訳は行を開いて見る

### 6.3 繰越の取込のダイアログ（4b）

```
┌ 繰越の取込 ─────────────────────────────┐
│ ☑ R-0008  ○○農園 7月分請求（未入金 1,200 円）    │
│ ☑ R-0005  ○○農園 6月分請求（未入金 2,300 円）    │
│                        [キャンセル] [取り込む]  │
└──────────────────────────────────────┘
```

- 行の名称は元の請求／支払の名称（取引先名ではない）
- 結果は「繰越完了」「{n} 件を取り込みました。」（トースト）。誤りは「繰越エラー」（補足「内容を確認して、もう一度操作してください。」）。Web は全部か無しなので（仮決定 8）、「繰越エラー」と「繰越完了」が続けて出ることは無い

### 6.4 一覧・締め待ち

- 一覧の金額の列とサマリの合計は 対象額 − 入金繰越額（§4.8。4a）
- 締め待ちの自動作成のダイアログに「☑ 未解消の差額を繰越として取り込む（既定オン）」（既定でチェック）。結果の知らせに、n > 0 のときだけ「繰越取込 {n} 件。」（4b）
- P2 §5.3 の締め待ちの行ごとの「繰越あり … ☑ この請求に取り込む」は入れない（WinUI の自動作成は全部か無しのチェック 1 つ。仮決定 17。承認済みの P2 を覆すので §10.2 の 1 で聞く）

### 6.5 精算の画面（4c。お金 › 精算）

PC:

```
┌ 精算 ───────────────────────────────────────┐
│ 取引先        もらう      払う      差引     最古の未決済 │
│ ○○農園       15,000     6,000     9,000     2026/07/31  ▸│
│ △△商店        2,000     4,000    -2,000     2026/08/31  ▸│
├ ○○農園 ──────────────────────────────────────┤
│ 未入金の請求                │ 未出金の支払                │
│ ☑ R-0008 07/31  3,500       │ ☑ P-0031 08/15  6,000       │
│ ☑ R-0012 08/31 11,500       │                              │
│ 相殺 6,000 円 → 残り 9,000 円（受取）                      │
│ 入金 [ 9,000 ] 日付 [2026/12/16] メモ [      ]  [精算する] │
└───────────────────────────────────────────┘
```

スマホ: 取引先の表はカードの列（取引先名・差引・最古）。開くと請求、支払の順に縦に並べ、下に固定の入金／出金の欄と［精算する］。

- 入金／出金の欄の名前は、相殺の見込みの後に残る側で切り替わる（「入金」か「出金」。どちらも残らなければ欄を出さず相殺だけ）。既定 = その側の残額の合計。△△商店（差引 −2,000）なら「出金」
- 確認のダイアログに、相殺の組と入金の割り振りの見込み（前からある未充当を使う分を含む）を並べる。実行の後は結果（相殺の件数・入金額・過入金）を知らせ、表を読み直す
- 取引先の表は差引の絶対値の大きい順（仮決定 18）

### 6.6 取引先詳細のログ

```
2026/08/20  相殺        R-0012   2,500 円   メモ
2026/08/20  繰越        R-0012   1,200 円
2026/08/18  相殺（取消済）R-0010  1,000 円
```

## 7. テスト

### 7.1 legacy から移すもの（`feature-rules` の手順。台帳を更新する）

| legacy の it | 区切り | 移し先 | 備考 |
|---|---|---|---|
| BalTests `Heal_does_not_bump_revision_for_already_synced_documents` | 4a | 落とす | Web に起動時の修復が無い |
| `Offset_generation_keeps_original_entry_amount` | 4a | 結合 `rebalance`（販売を減らす → 世代 2 が 2500、世代 1 は 3000 のまま） | Scn S5 と同じ |
| `Apply_offset_selections_keeps_logical_id_and_cancels_deselected` | 4a | 結合 `select-offsets` | 同じ相殺の id のまま世代が足され、日付・メモは最新の世代に入る／空の選択で全部取消 |
| `Cash_carryover_applied_counts_only_later_allocations` | 4a | rules `carryover.test.ts`（`cashCarryoverApplied`） | 受入 700・払出 0 |
| `Carryover_source_requires_earlier_issue_and_no_outgoing` | 4b | rules `carryover.test.ts`（候補の条件）＋結合 `import-carryovers`（元は決済済み・交付据え置き、先は再交付必要） | |
| `Compute_carryover_*` 10 件 | 4b | rules `carryover.test.ts`（`carryoverAccepted`・`carryoverSummaryLines`） | 文言「R-OLD からの繰越額」「— への繰越額」をそのまま |
| `Carryover_rejects_circular_and_duplicate_outgoing` | 4b | rules（循環・二重）＋結合（部分一意で二重が止まる） | |
| `Carryover_sources_are_positive_difference_only` | 4b | rules＋結合（候補でないものを送ると「繰越の条件を満たしていません。」） | |
| `Void_unit_cancels_offset_and_carryover_without_removing_rows` | 4b | 結合 `void-settlement-unit` | 相殺と繰越の両方がそろうのは 4b |
| `Remove_settlement_cancels_instead_of_deleting` | 4b | 結合 `void-settlement-unit` | 上と 1 本にまとめてよい |
| `Carryover_after_partial_cash_shows_partially_carried_over` | 4b | 結合 `import-carryovers` | 元の表示は決済済み・交付済のまま |
| Web 版のみ 3 件（`fk_linked_*` 2 件・`removed_document_in_scoped_table_does_not_break_recalculation`） | 4b | 落とす | 台帳のとおり |
| QueryTests `QuerySettlementsForUnit_returns_offsets_and_carryovers` | 4b | 結合 `settlement-forms`（詳細の読み取りに相殺・繰越が出て、請求に紐づく入金は相殺の欄に出ない） | |

- 数: BalTests 20 件（清算 4 の 19 件＋`Heal_*` 1 件）＝ 4a で 4 件、4b で 16 件。QueryTests 1 件は 4b
- `settlement-balance-service.test.ts` と `settlement-query.test.ts` を消すのは 4b の最後（移し終わる区切りの最後）。4a は移した it だけを消す
- 印刷の 2 件（`settlement-print-assembler.test.ts` の `Carryover_applied_amount_uses_allocation_date_not_issue_date`・`Remarks_include_offset_counterpart_unit_numbers`）はこの数に入らない。印刷の段階へ（§5.10）
- 本体（`settlement-balance-service.ts` など）は dashboard-cash・notification-center・partner-activity・print-assembler の legacy と `src/migration/snapshots/load-legacy-store.ts` が使うので残す。台帳（`docs/superpowers/plans/2026-12-04-domain-port-test-ledger.md` の 43・50 行）を更新する

### 7.2 rules（先に書く）

- `offsets.test.ts`（4a）: 相殺上限（繰越・充当・0 で切る）、`rebalanceOffsets`（減る・増える・成分の中で古い順に貪欲・同じ日は id・§4.3 の例の 2 つの順・額 0 でも消さない・1 巡で余りが残る形を 2 巡目で拾う）、`planOffsetSelection`（選んだ順・min・0 を飛ばす・全部 0）
- 性質テスト（4a）: 相殺の多い乱数の組（請求・支払 2〜8 件、相殺 1〜15 本、上限と額は乱数）で、`rebalanceOffsets` が 3 巡以内で止まり、止まった後に 1 巡しても何も変わらず、どの請求／支払でも相殺合計 ≤ 相殺上限
- `carryover.test.ts`: §7.1 の移し先と、発行日が同じ、取消した繰越は二重に数えない、`cashCarryoverApplied` の 充当日 = 入金日 は数えない
- `settle-partner.test.ts`（4c）: 相殺の組（古い順 × 古い順）、入金の割り振り（最古へ postCash・次からは min(未充当の合計, 残額)・未充当が尽きたら止める）
- `settlement-text.test.ts`: サマリの行の並び（§4.13）、入金繰越額の行の有無、一覧の額
- `delivery-status.test.ts`: 伝票から締め直した／印字に出る額が変わった／日付・メモだけ の 3 つの交付

### 7.3 結合（`withRollback`）

- ロックの入れ替え（4a の最初）: 既存の同時実行のテストがそのまま通る。`lockSettlementScope` の 2 回目は例外。成分が増えた・繰越の隣が増えたら衝突
- 入金繰越額（4a）: 未充当の充当を後の日付で → 一覧の額・詳細の値。**入金の修正で入金日を前にずらすと、直接の充当も入金繰越額になる**
- 相殺（4a）: 選択（登録・更新・選び直し・空で全部取消・seen の衝突・version の衝突・別の取引先は止める・未確定の支払は止める・残り 0 の結んでいる相手は取り消されない）、取消（取消済は `alreadyCancelled`）、再充当（販売を減らす／増やす、入金の取消で相殺が増える、修正の付け直しが再充当の後の差額まで）、相手の版が `reclosed` で足され交付済なら再交付必要、日付・メモだけの更新では version が上がらない、自分の版に `offsets[]` が入る、同じ組の相殺の部分一意の違反が conflict で返る
- 繰越（4b）: 取込（全部が候補・1 件が候補でないと全部止まる・同じ元を 2 つの先へ取り込むと 2 本目は止まる）、元 2 件と先が同じ支払と相殺でつながった形で 1 件ずつ再充当して取り込む（仮決定 41）、先の相殺が取り込んだ分だけ増える、先の減額で繰越額が変わらない（Scn S6）、清算重量未確定の先へ取り込める、自動作成で取り込む／取り込まない、元の交付据え置き（相殺の額が同じ操作で変わったら再交付必要）
- 削除（4b）: 相殺・繰越の取消、相手・元・先の状態の書き戻し（先を削除 → 元は要精算・交付据え置き、元を削除 → 先の対象額が下がり再交付必要・超過外し）
- ロック: 相殺でつながる 2 件に、別々のトランザクションから同時に保存と入金の取消をしても待ちの輪にならない（F-062 の時間切れに注意。同時のテストは、守りを外すと輪が起きる形だけに絞る）
- 読み取り: 繰越の行、ログの相殺・繰越の行
- 精算（4c）: 部品の抜き出しで `postCash`・`applyPartnerBalance` の既存のテストが通る。ゴールデン（§7.5 の 4c の基準）
- 切替: `precheck` の 2 つの数え上げ、`copy-settlements` のメモと日付

### 7.4 E2E

- 4a: 支払 P を作る → 請求 R の詳細で相殺を選ぶ → サマリの相殺額・残額 → 取消。未充当を後の日付で充当 → 入金繰越額の行と一覧の額
- 4b: 古い請求の残りを新しい請求の帯から取り込む → 元は決済済み。締め待ちの自動作成で取り込む
- 4c: お金 › 精算 → 取引先を開く → 請求 2 件と支払 1 件をチェック → 入金して精算 → 3 件とも決済済み。払う側の取引先で出金して精算

### 7.5 受け入れ基準

注「（WinUI では詳細の画面でだけ）」が付いた基準は、WinUI では相手を保存しないので（§4.14）、一覧・取引先のサマリにはその請求／支払の詳細を開いて保存するまで出ない。Web は一覧でも成り立つ。

4a:
- GIVEN 同じ取引先の請求 R（清算額 10,000）と支払 P（清算額 4,000）、どちらも入出金なし WHEN R の詳細で P を選んで登録する THEN 相殺 4,000（世代 1）ができ、R の対象額 6,000・P の対象額 0・P は決済済み（S.md:139）、交付済だった側は再交付必要（P について: WinUI では詳細の画面でだけ）
- GIVEN 上の相殺 WHEN P の仕入を減らして P の清算額が 2,500 になる THEN 相殺に世代 2（2,500）が足され、世代 1 は 4,000 のまま、R の対象額は 7,500 になり、R は `reclosed` の版が 1 つ増える（R について: WinUI では詳細の画面でだけ）
- GIVEN R（清算額 10,000）に入金 8,000 が充当され、P（4,000）との相殺が R の相殺上限 2,000 で切られて 2,000 WHEN その入金を取り消す THEN 相殺に世代が足されて 4,000 に増え、R の対象額は 6,000・残額 6,000、P は対象額 0 で決済済みになる。R と P に `reclosed` の版が足される（§4.10・§5.3）
- GIVEN 相殺 2 本を持つ R WHEN 開いた後に別の人が 3 本目を足し、元の画面で選択を更新する THEN 衝突（何も変わらない）
- GIVEN R と P の相殺があり、P の残り（R に触れる相殺を除いた相殺可能額）が 0 WHEN R の相殺の選択を開いて［更新］ THEN P はチェックされて一覧に出て、相殺は取り消されない（WinUI は一覧に出さず取り消す。仮決定 23）
- GIVEN 相殺の額は変わらずメモだけを変える WHEN ［更新］ THEN 新しい世代（同じ額・新しいメモ）が足され、R・P の version と交付は変わらない（WinUI は両側を再交付必要にする。仮決定 24）
- GIVEN 08-15 の未充当入金 700 WHEN 08-20 に請求へ充当する THEN 詳細のサマリに「入金繰越額 - 700 円」、入金額はその分を引いた値、閉じた見出しの請求額と一覧の金額は 対象額 − 700、残額は変わらない
- GIVEN 08-20 に入金し同じ日に請求へ充当した 300 WHEN 入金日を 08-15 に直す THEN 入金繰越額に 300 が入る
- GIVEN 相殺のある請求 WHEN 保存する THEN 「まだ直せません」で止まらず保存できる
- GIVEN 相殺のある請求 WHEN 取引先を変えて保存する THEN 「入金・相殺・繰越のある請求は、得意先を変えられません。」

4b:
- GIVEN 発行日 07-31 の請求 A（差額 3,500）と 08-31 の請求 B WHEN B の帯から A を取り込む THEN 繰越 3,500 ができ、A は決済済み・交付は据え置き、B の対象額 +3,500・再交付必要（B について: WinUI では詳細の画面でだけ）、B のサマリに「A の番号 からの繰越額 3,500 円」、A のサマリに「B の番号 への繰越額 3,500 円」
- GIVEN A と同じ発行日の B WHEN 帯を見る THEN A は候補に無い
- GIVEN 繰越 A → B（A は入金なし） WHEN B を削除する THEN 繰越は取消、A は残額 3,500・未決済・要精算（§4.5 の旗）。A は `reclosed` の版が足され、交付は据え置き（WinUI では A の詳細を開いたときだけ）
- GIVEN 繰越 A → B（A は清算額 5,000 に入金 1,500 済み） WHEN B を削除する THEN A は残額 3,500・一部入金（`partial`。入金 1,500 が残るので未決済ではない。SBS:233-239）・要精算（WinUI では A の詳細を開いたときだけ）
- GIVEN 繰越 A → B 3,500（B は清算額 2,000・入金 5,000 済み・交付済） WHEN A を削除する THEN 繰越は取消、B の対象額 2,000、超過外しで 3,000 が未充当に移り、B は `reclosed`・再交付必要（WinUI では B の詳細を開いたときだけ。交付は据え置き。仮決定 10）
- GIVEN 請求 B（清算額 3,000）と支払 P（清算額 5,000）の相殺 3,000（B の上限で切られている）、P は交付済 WHEN B に A の 2,000 を取り込む THEN 相殺は 5,000 に増え、B の対象額 0、P の対象額 0・`reclosed`・再交付必要
- GIVEN 元の清算額 3,000 の繰越 A → B（B の販売 5,000） WHEN B の販売を 2,000 に減らす THEN 繰越額は 3,000 のまま取り消されない（Scn S6）
- GIVEN 清算重量未確定の仕入を持つ支払 B WHEN 帯から元を取り込む THEN 取り込める（仮決定 38）
- GIVEN 繰越の候補 2 件のうち 1 件が、帯を開いた後に別の人の入金で差額 0 になった WHEN 2 件を選んで取り込む THEN 「繰越の条件を満たしていません。」で何も取り込まない（WinUI は 1 件を取り込み、もう 1 件を「繰越エラー」で出す。仮決定 8）
- GIVEN 締め待ちに 08-31 の請求の候補、同じ取引先に 07-31 の未入金の請求 WHEN 自動作成（既定オン） THEN 作った請求に繰越が入り、知らせに「繰越取込 1 件。」
- GIVEN 相殺・繰越のある請求 WHEN 削除する THEN 確認に「相殺と繰越は取り消されます。」、相殺・繰越の行は取消マークで残る

4c:
- GIVEN 取引先 X の請求 R1（07-31・3,500）・R2（08-31・11,500）と支払 P1（08-15・6,000） WHEN 3 件をチェックし今日の日付・9,000 で精算する THEN WinUI の詳細で「R1 で P1 を相殺 → R2 で P1 を相殺 → R2 に入金 9,000」と同じ相殺・充当・状態になる（相殺 R1×P1 = 3,500、R2×P1 = 2,500。R1 は相殺で残額 0 なので、入金は残額のある最も古い R2 へ。結果 3 件とも決済済み）
- GIVEN X に 08-01 の未充当入金 1,000 がある WHEN R1・R2 だけをチェックし、今日（12-16）の日付・12,000 で精算する THEN R1 に 3,500 を入金（余り 8,500 は未充当）→ R2 へ未充当の充当で min(未充当の合計 9,500, R2 の残額 11,500) = 9,500 を、古い 08-01 の 1,000 から先、続けて今回の 8,500。R2 は残額 2,000、サマリに「入金繰越額 - 1,000 円」（今回の分は 充当日 = 入金日 なので数えない）。WinUI の詳細で「R1 に入金 12,000 → R2 で未充当を充当（既定の額・既定の今日）」と同じ（ゴールデンに含める）
- GIVEN 取引先 Y の請求 2,000・支払 4,000 WHEN 両方をチェックし 2,000 で精算する THEN 相殺 2,000 の後、支払に出金 2,000。両方決済済み

## 8. レビューで見てほしいところ

- `winui-parity-reviewer`: 再充当の順と逐次の余地（§4.3。同じ日の順で結果が変わる例）、相殺上限の式と 0 の切り、選択の min の順（開いたときの順）、繰越の候補の条件（同じ日・循環・差額）、入金繰越額の条件（充当日 > 入金日、正の入金だけ）、サマリの行の並びと文言、ログの額、精算のゴールデン（min(未充当の合計, 残額)）
- `harness:harness-reviewer`: ロックの順（`lockSettlementScope` が請求／支払の段のただ 1 つの部品か、1 件を先にロックする道が残っていないか、1 トランザクション 1 回が型で守られているか）、seen の当て方、`writeCounterpartClose` の版の中身（税を計算し直さない）、日付・メモだけの世代で version が上がらないこと、交付の決まりが自分と相手で同じこと、partners → settlements の向き、app が薄いこと、集計は SQL、`index.ts` の出し過ぎ
- **伝票の保存との待ちの輪（4a の Task 7 で実際に起きた）**: 販売／仕入の保存は同じ伝票の行を 2 度 UPDATE する。2 度目の UPDATE で外部キーの再検査が走り、請求／支払の行を `FOR KEY SHARE` で取る。これは伝票のロックの後だが、成分のロックより前なので、「順が 1 本になる」という §5 の主張は暗黙のロックを数えると成り立たない。相手側の入出金の取消が成分を `FOR UPDATE` で持っていると輪になる（40P01）
  - 対策（仮決定 36）: 請求／支払の段のロックを `FOR NO KEY UPDATE` にする（`FOR KEY SHARE` とぶつからない。同じ行を取り合うユースケースどうしは今までどおり排他）。請求／支払のキーの列・一意の列を書く UPDATE を足すときは確かめ直す（番号の付け直しは伝票のロックで順番待ちになるので輪にならない）
  - 残り（仮決定 37）: それでも Postgres が待ちの輪で止めたとき（40P01）は、版の衝突と同じ `conflict` を返す。自動のやり直しはしない
- **外部キーの共有ロックによる待ちの輪**: `settleUnitCash` は超過外しで充当を取り消し、残す分（keep）を INSERT し直す。INSERT は `cash_allocations` の外部キーで `cash_entries` の行を `FOR KEY SHARE` で取る。別のトランザクションが `lockPartnerSources` でその入金を `FOR UPDATE` で持ったまま請求／支払の行を待つ（例: 返金は入金だけをロックする。未充当の充当は請求／支払 → 入金の順だが、別の成分）と、こちらは請求／支払を持ったまま入金を待つので輪になりうる。再充当で `settleUnitCash` を通る請求／支払が増えるので、起きる確率が上がる
  - 対策（仮決定 27）: `rebalanceAndWrite` と `closeSettlementUnit` は、`settleUnitCash` の前に、超過外しが触りうる入金の行（その請求／支払に充当している取り消していない入金）を ID 昇順で `FOR UPDATE` する（「入金／出金」の段として明示する。暗黙の `FOR KEY SHARE` を先取りして、順を 請求／支払 → 入金 に揃える）。これで十分かを確かめてほしい
- 設計書が黙っているが起きうる入力（Review Focus の材料）:
  - 相殺の成分が大きい（1 取引先の請求・支払が数十件、全部相殺でつながる）: ロックの件数とテストの時間
  - 同じ組の相殺を 2 人が同時に作る（部分一意で片方が落ち、conflict で返る）
  - 繰越の鎖 A → B → C で B を削除（A は要精算に戻り、C の受入が減る）
  - 元が清算重量未確定の支払（§10.2 の 4）
  - 相殺の相手が取消済（void）になった直後の選択（候補から消え、seen は通り、取消は既に済み）
  - 入金の修正で、相殺が増えて付け直しの余地が無くなり、全部が未充当になる
  - 精算で、チェックした請求の相殺上限が 0（全部入金済み）のもの
  - 切替で入った揃い切っていない成分に、交付の切替だけをした（相手に `reclosed` が付く）

## 9. 分け方（推奨: 3 つに分ける）

| 区切り | 中身 | タスクの目安 |
|---|---|---|
| **4a 相殺** | ロックの入れ替え、入金繰越額（F-052）、スキーマ（§5.8 全部）、再充当、`guardCashActivity` を消す、相殺の選択・取消、入出金の取消・修正への組み込み、相殺のカード・ダイアログ・サマリの相殺額、ログの相殺の行、仕入・販売の確認の文言、legacy の 4 件 | ① **ロックの入れ替えだけ（動きを変えない）**: `lockSettlementScope` を作り、§5.5 の 6 か所を入れ替える。門は既存の同時実行のテストと全部の E2E ② **入金繰越額**: rules・一覧・詳細のサマリ（相殺に依存しない。清算 3a から WinUI と表示が違うので早く直す）③ スキーマ・rules（相殺・再充当・性質テスト）④ `closeSettlementUnit` の組み替え・`rebalanceAndWrite`・guard を消す・交付の決まり ⑤ 相殺の選択・取消のユースケースと入出金の取消・修正への組み込み ⑥ 詳細の画面（カード・ダイアログ・サマリ）・ログの相殺の行・確認の文言・E2E |
| **4b 繰越** | 候補・取込・自動作成・削除（相殺と繰越の取消）・繰越のカードと帯・サマリの繰越の行・ログの繰越の行・legacy の 16 件と QueryTests の 1 件・legacy のテストファイルを消す | ① rules（候補・計算・文言）② 取込と削除のユースケース ③ 自動作成 ④ 画面（カード・帯・ダイアログ・サマリ）・ログ ⑤ E2E・台帳・legacy のファイルを消す |
| **4c 精算** | §4.12・§5.9・§6.5、ナビ「お金 › 精算」 | ① **部品の抜き出し**: `postCash`・`applyPartnerBalance` から、充当日を引数に取り、ロックと `runInTransaction` を外した部品を作る（動きを変えない。既存のテストが門）② rules `planSettlement` ③ 読み取り（取引先の表・チェックの候補）④ `settlePartner` とゴールデンの結合 ⑤ 画面・ナビ・E2E |

- 相殺を先にする理由: 繰越の取込と取消は相殺上限を変えるので、再充当の部品に頼る。逆は読み取りしか要らない
- 4a だけでも、詳細から相殺・入金ができる。4b までで切替の前提（旧の相殺・繰越のある請求／支払を直せる）を満たす。4c は精算の画面だけ
- 退けた案: 2 つ（4a に相殺と繰越の両方。タスクが 9 を超える）／1 つの計画

## 9.1 builder check の答え（コントローラーの判断。本文と食い違うときはこちらが正）

2026-12-16、2 つのレビュー（計画を書く人の読み直し・WinUI との突き合わせ）の後のコントローラーの判断。本文はこれに合わせて直した。

1. **分け方**: 3 つ（4a 相殺・4b 繰越・4c 精算）。4a の最初のタスクはロックの入れ替えだけ（動きを変えない。既存の同時実行のテストと全部の E2E が門）。2 番目は入金繰越額。4c の最初は `postCash`・`applyPartnerBalance` からの部品の抜き出し。legacy のテストファイルを消すのは移し終わる区切り（4b）の最後（§9）
2. **締め直しと再充当の順**: 清算額を先に出す → 成分を再充当（自分は新しい清算額、他は列）→ 世代 → 最新の相殺額で `closeOf` を作り直して列を書き `settleUnitCash` → 他の請求／支払は別の関数（`writeCounterpartClose`）。「最後に呼ぶ」は無し（§5.3）
3. **ロックを呼ぶ場所**: `closeSettlementUnit` は `opts.version` が無いときだけ自分でロック。`lockSettlementScope` はトークンを返し、`rebalanceAndWrite` はそれを引数に取る。1 トランザクション 1 回を型で守る（§5.5）
4. **交付**: 再交付必要は印字に出る額（相殺額・繰越額・対象額）が変わったときだけ。自分にも相手にも。`deliveryAfterClose` は「伝票から」と「額が変わった」を分ける。`printContentChanged` は `amounts` の全部のキーを比べる（確かめ済み）。返すのは操作した 1 件の version と overpay。`clearSettledIfNoCash` は取消だけ・充当先だけ（§5.3）
5. **相殺上限の入力**: 清算額は列、充当累計は `readUnitAllocations` の合計（取消・修正では `cancelCashRows` の後）。清算重量未確定になった支払も列のまま縮める（§5.3。§10.2 で聞く）
6. **`postCash`・`applyPartnerBalance`**: 成分をロックしない（`{ component: false }`）（§5.4・§5.5）
7. **読み直し**: 種の繰越の隣が増えていても conflict（§5.5）
8. **文言・入力**: 取消済みは `CASH_MESSAGES.alreadyCancelled`。`partnerLockedMessage` を相殺・繰越も含む文言に。`cashLockedMessage` とテストを消す。zod の決まりと部分一意の違反を conflict に（§5.4）
9. **相殺のメモ・日付**: 世代に持たせ、ビューを作り直す。切替は `copy-settlements.ts` の写し方を変え、部分一意の数え上げは `precheck.ts`（§5.8）
10. **版**: `version-content.ts`:167 の `offsets: []` 固定を直す（§5.3）
11. **外部キーの待ちの輪**: 対策を 1 つ決め（仮決定 27）、レビューで確かめる（§8）
12. **再充当は 3 巡以内**: 上限のコードは残し、性質テストを足す（§5.2・§7.2）
13. **WinUI の読み直し**: 精算の充当額は min(未充当の合計, 残額)。同じ日の順で額が変わる。日付は世代に持たせて WinUI の並びに合わせる。入金繰越額は印刷でも使う（申し送り）。選択の順・最初の相殺・残り 0 の相手。削除で相手を再交付必要にしない。「1 回に 1 巡」の訂正。削除の確認の文言。額の変わらない相殺での再交付必要・開いたときの相殺可能額。文言と取込の続行。EF の永続の癖を写さない（§4 の各節）

## 10. 決めたこと・聞くこと（`docs/findings.md` に載せる）

依頼者の「推奨で進めて」により、下の仮決定で進める。変えるなら直すタスクを足す。

### 10.1 仮決定（F-063 の候補）

1. 置き場所は WinUI のとおり詳細に、精算は新しい画面（§3 案 A）
2. 3 つに分ける: 4a 相殺 → 4b 繰越 → 4c 精算（§9）
3. 相殺・繰越で額が変わった相手の版は `reclosed`。意味を「伝票・相殺・繰越による自動の締め直し」に広げる（他の案: enum に値を足す）
4. 相手・元・先は税を計算し直さず、最新の版を写して額と状態だけ差し替える（S.md:163、3a の仮決定 6。WinUI は全部計算し直す）
5. 請求／支払の段のロックは `lockSettlementScope`（相殺の成分を ID 昇順。1 トランザクションで 1 回。トークンを返す）だけ。`postCash`・`applyPartnerBalance` は自分 1 行（`component: false`）。今 1 件をロックしている 6 か所を、動きを変えずに入れ替える（他の案: 取引先ごとの 1 行のロック。成分は取引先の中に閉じるので単純だが、取引先の中の無関係な操作も待たせる／成分をロックせず再充当を後から流す。整合が崩れるので退ける）
6. 再充当と「最初の相殺」の並びは 日付 → id。日付は最新の世代の日付（WinUI は (書き換えた日付, Guid)。「最初の相殺」は WinUI では決まらない）
7. 相殺の日付は WinUI どおり選択のたびに書き換える。追記だけの表なので、日付を世代に持たせる（`offset_generations.offset_date`）
8. 繰越の取込は全部か無し。1 件でも候補でなくなっていれば全部止める（WinUI は誤りの後も残りを続け、通った分を残す）
9. 相殺の選択で額が全部 0 なら何も書かずに止める（WinUI は選び直しの取消を書いてから「相殺できません」）
10. 削除で繰越の元・先の状態もその場で書き戻し、額が変わった相手・先は再交付必要にする（WinUI は相殺の相手だけ再計算し、相手のほかの相殺に世代が積まれたときを除き再交付必要にしない。繰越の相手は開いたときに再計算される）
11. 相殺・繰越のある請求／支払は取引先を変えて保存できない。文言は Web で「入金・相殺・繰越のある{請求|支払}は、{得意先|仕入先}を変えられません。」（WinUI に当たる止めと文言は見つからなかった）
12. ログの相殺の取引先は `offsets.partner_id`（他の案: 請求／支払の取引先。WinUI は両方で絞る。本番の UI では同じ取引先なので差は出ない）
13. 仕入の保存の確認の差し替え（ExcessOffsetWarning。WinUI と同じ式: いま既に超えている（相殺合計 > 相殺上限）か、保存の見込みで超える（相殺合計 > 清算額 − 保存済みの外税合計 + 消していない全明細の合計））と、仕入・販売の削除の補足の差し替え（WinUI と同じく、いま既に超えているときだけ）を 4a に入れる（他の案: 落とす。保存すれば再充当で揃うため）
14. 精算は、チェックしていない相手との既存の相殺を取り消さない（詳細の「相殺の選択」は取り消す）
15. 精算の 2 件目からの充当は min(取引先の未充当の合計, 残額) を FIFO で（WinUI の未充当の充当と同じ）。「同じ現金 TX から」とは限らない（他の案: 精算用に「この入金から」の充当を足す。清算 3 の部品の外になる）
16. 精算は入金と出金の両方（ADR 024・P2 §5.4）。現金の側は相殺の後に残額の残る側で決まる。充当日は入金日（WinUI の未充当の充当の既定は今日。入金日が今日でなければ WinUI の既定の操作と充当日が違う）
17. 締め待ちの行ごとの取り込みのチェック（承認済みの P2 §5.3）は入れず、自動作成の全部か無しのチェックだけ（WinUI どおり）
18. 精算の取引先の表は差引の絶対値の大きい順（他の案: 最古の未決済の古い順）
19. 清算重量未確定の支払では、相殺の［選択］を押せなくする（WinUI は押してから止める）。サーバーでも止める
20. スキーマは §5.8: `offset_generations` に `memo`・`offset_date`、ビュー `offset_amounts` の作り直し、部分一意 2 つ（違反は conflict）
21. 入金繰越額を 4a の 2 番目で入れる（清算 3 からの表示の差を直す。F-052 を閉じる）。清算 3 の設計 §4.9 と F-052 の「繰越の取込分」の読みは誤りで、直す
22. 再充当は書き込みのときに揃い切るまで巡を繰り返す（3 巡以内。上限のコードと性質テスト）。切替のデータは揃い切っていなくてもそのまま入れる
23. 相殺の選択の一覧に、既に結んでいる相手を残りが 0 でも出し、黙って取り消さない（WinUI は一覧に出さず、［更新］で黙って取り消す）
24. 再交付必要は印字に出る額（相殺額・繰越額・対象額）が変わったときだけ。自分にも相手にも同じ。日付・メモだけの世代では version・版・交付を触らない（WinUI は額の変わらない残す相殺でも両側を再交付必要にし、削除では相手のほかの相殺に世代が積まれたときを除き相手を再交付必要にしない）（4a の最終レビューで足した: 相殺の相手を足した・取り消した請求／支払も、合計が変わらなくても同じ扱い。版の `offsets[]` が指す相手が変わるため。WinUI も世代を積む・取り消すたびに両側を再交付必要にする）
25. 自分の相殺可能額は実行のときに読み直す（WinUI はダイアログを開いたときの値）
26. 相殺上限の清算額は締めた列。清算重量未確定になった支払も列のまま縮める
27. 外部キーの待ちの輪の対策: `settleUnitCash` の前に、超過外しが触りうる入金の行を ID 昇順で `FOR UPDATE`（§8）
28. 精算の前に `postCash`・`applyPartnerBalance` から部品を抜き出す（充当日を引数、ロックとトランザクションを外す）
29. 相殺の取消で取消済みなら既存の `CASH_MESSAGES.alreadyCancelled`
30. 部分一意の違反は `VERSION_UNIQUE_CONSTRAINTS` に足して conflict で返す
31. 部分一意の数え上げは切替の `precheck.ts`（migrate の前。blocking）
32. 自動作成は、ロックの後に読み直してもう候補でない元を取り込まず、数えず知らせない。WinUI は候補を絞ってから取り込む（取り込みで誤りが出れば自動作成ごと止まる。SBS:787-804・Auto:56-61・92-97 に try が無い）ので、結果は同じ
33. WinUI の永続の癖（相手を保存しないので一覧・取引先のサマリが古い値を出す。§4.14）は WinUI の不具合として写さない。Web はその場で書いて揃える
34. 印刷（入金繰越額・備考の相殺の文・繰越の元の前回の値）は印刷の段階へ申し送る（§5.10）
35. 自分の版にも `offsets[]` を入れる（`version-content.ts`:167 の固定を直す）
36. 請求／支払の段のロックは `FOR NO KEY UPDATE`（§8。実装中に 40P01 が出たため）
37. 40P01 は `conflict` として返す。自動のやり直しはしない（§8）
38. 先が清算重量未確定の支払でも繰越を取り込める（WinUI どおり。§4.5）
39. サマリの繰越の行が複数あるときの順は 日付 → id（WinUI は決めていない。仮決定 6 と同じ並び。§4.7）
40. 繰越の後に日付・元の額を直しても何も止めない（WinUI どおり。Scn S6 をテストに入れる。§4.5）
41. 取込の額: 元を WinUI と同じ順（発行日 → 番号）で 1 件ずつ足し、そのたびに成分を再充当してから次の元の差額を読む（1 トランザクション。全部か無しは仮決定 8 のまま。§5.4）
42. 繰越の元が清算重量未確定の支払なら候補にしない（WinUI は候補にして決済済みにするが、次の計算で戻る。§10.2 の 4）

### 10.2 依頼者に聞くこと（WinUI と Web で動きが変わる・承認済みのものを覆す・WinUI の中で食い違う）

1. **締め待ちの繰越の取り込み（承認済みの P2 §5.3 を覆す）**: P2 §5.3 は行ごとに「☑ この請求に取り込む」を置くが、WinUI の自動作成は全部か無しのチェック 1 つ。WinUI どおり（仮決定 17。推奨）でよいか
2. **入金繰越額**: WinUI は「未充当を後の日付で充当した額」（入金日を前に直した直接の充当も入る）を請求額・入金額・一覧の金額から引いて「入金繰越額 - X 円」の行を出す。清算 3 の Web は出しておらず、今の Web は WinUI と表示が違う。清算 4 で WinUI に合わせる（推奨）でよいか
3. **ログの相殺の額**: WinUI のログは相殺を作ったときの額（最初の世代）を出し、SPEC-009 は「業務の画面は最新の額」と書く。Web は最新の額（推奨）でよいか
4. **繰越元が清算重量未確定の支払**: WinUI は止めずに元を決済済みにするが、次の計算で戻る。Web は候補から外す（仮決定 42。推奨）でよいか
5. **相殺のメモと日付の切替**: 旧の相殺のメモを最新の世代に、日付を全部の世代に写す（推奨）でよいか（今の切替はメモを落とす）
6. **繰越の取込の途中の誤り**: WinUI は誤りの後も残りを続け、通った分を残す。Web は全部止める（仮決定 8）でよいか
7. **精算**: チェックしていない相手との既存の相殺は残す（仮決定 14）、2 件目からは前からある未充当も使う（仮決定 15）、充当日は入金日（仮決定 16）でよいか
8. **再充当を揃い切らせる**: WinUI も書き込みの道で `RecalculateUnit` を 2 回以上呼ぶので、多くの場合は揃い切っている。Web は書き込みのたびに揃い切るまで繰り返す（仮決定 22）。切替で入った揃い切っていない成分は、次にその成分に書き込んだとき（交付の切替だけでも）に額が動く。心配は小さいが、よいか
9. **残り 0 の結んでいる相手**: WinUI は相殺の選択の一覧に出さず、［更新］を押すと黙って取り消す。Web は出して、取り消さない（仮決定 23）でよいか
10. **削除の後の相手の交付**: WinUI は削除で相殺の相手を再交付必要にしない（相手のほかの相殺に世代が積まれたときを除く）。繰越の元を削除したときの先も、WinUI は開くまで再計算せず交付を据え置く。Web はどちらも額が変わったら再交付必要にする（仮決定 10・24）でよいか
11. **額の変わらない相殺の交付**: WinUI は相殺の選択で、額の変わらない残す相殺でも両側を再交付必要にする。Web は額が変わったときだけ（仮決定 24）でよいか
12. **自分の相殺可能額**: WinUI はダイアログを開いたときの値で計算する。Web は実行のときに読み直す（仮決定 25）でよいか
13. **清算重量未確定になった支払の相殺上限**: Web は締めた列の清算額のまま縮める（仮決定 26）。未確定の間の清算額を 0 とみなして相殺を 0 にする案もある。列のまま（推奨）でよいか
14. **WinUI の永続の癖**: WinUI は相殺した相手・手で取り込んだときの先・先を削除した後の元を保存せず、一覧と取引先のサマリが古い値を出し続ける（§4.14）。Web は写さず、その場で揃える（仮決定 33）でよいか

### 10.3 未確認のまま残したこと

- WinUI の動きは全部コードを読んだだけで、動かしていない。精算のゴールデン（§7.5 の 4c）の数字も手で追ったもの
- .NET の `Guid` の比べ方と Postgres の `uuid` の並びが同じか（同じ日の再充当の順。§5.2）
- §5.8 の部分一意が旧のデータで満たされるか（切替の `precheck` で数える。満たさなければ切替の前に依頼者が決める）
- 旧のデータで、再充当すると額が変わる成分がどれだけあるか（仮決定 22。切替のリハーサルで数える）
- WinUI で相殺・繰越のある請求／支払の取引先を変えたときの扱い（仮決定 11。止めと文言は見つからなかった）
- 外部キーの待ちの輪が実際に起きるか、仮決定 27 で足りるか（§8）

### 10.4 申し送り

- 部分一意（§5.8）が旧のデータで破れていると、切替の取り込みが止まる。`precheck` の blocking で先に分かるようにする
- 印刷の段階: §5.10
- 外部キーの共有ロックによる待ちの輪: §8・仮決定 27
- 清算 3 の設計 §4.9 と F-052 の書き方を直す（仮決定 21）
