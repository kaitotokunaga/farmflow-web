# domain 移植の台帳（計画 2 の完了時点）

WinUI 版 `FarmFlow.Domain.Tests` の全テストが、どの段階で TypeScript に移ったかの一覧。計画 1（十進値・型・store に頼らない処理）と計画 2（store と store に頼るサービス）で domain に移せるものはすべて移した。残りは server・印刷の段階。

> 2026-12-05: `src/domain` は `src/core`（機能をまたぐ計算）と `src/legacy-port`（残り）に分かれた（ADR 008）。以下のパスと件数は当時の記録。`legacy-port` の期待値を新しい機能のテストへ移したら、この台帳に移し先か落とした理由を書く（`feature-rules` スキル）。

## 数え方

- C# の件数 = `[Fact]` の数 + `InlineData(` の行数（`[Theory]` は行数で数える）。`*Tests.cs` 36 ファイルすべて。Fact 305・InlineData 44 行で、合計 349。
- 移植済み = `src/domain/**/*.test.ts` のうち、`describe` が C# のクラス名、`it` が C# のメソッド名のもの（`it.each` は行ごと）。C# にない名前（Web 版のみ）は含めず、右端の列に別に数える。`it.todo` は移植済みに含めない。
- 他段階 = UseCase・Presence・`GetInventoryBalances`（server 段階）、`SettlementPrint*`（印刷段階）。
- 各行で「移植済み + 他段階 = C# の件数」が成り立つ。

## 件数

| C# のテストクラス | C# | 移植済み | 他段階 | Web 版のみ | 備考 |
|---|---|---|---|---|---|
| BackupUseCase | 3 | 0 | 3 | 0 |  |
| CashDisplayAndNotification | 15 | 15 | 0 | 6 | store 7 件＋ToCashDisplayStatus の 8 行（`settlement-balance-service.test.ts`）。2026-12-15（清算 3a Task 1）ToCashDisplayStatus の 8 行 `Cash_display_prefers_needs_settlement_then_carryover` を `src/features/settlements/rules/settlement-text.test.ts` の「決済の表示」（`detailCashLabel`）へ移し、legacy から消した。Web 版のみ 6 は NotificationCenterService（JST の日付と符号付き数量 3、グループ化 3） |
| DashboardCashService | 5 | 5 | 0 | 0 |  |
| DashboardPeriodRules | 1 | 1 | 0 | 0 |  |
| DecimalInputParsing | 11 | 11 | 0 | 4 | TS 15 行のうち移植 11、Web 版のみ 4 |
| DeliveryStatusRules | 8 | 8 | 0 | 0 | 2026-12-14 8 件とも `src/features/settlements/rules/delivery-status.test.ts` へ移した（`tryMark*`・`trySystemResetUndelivered` は `canTransition` と `deliveryAfterClose` に、`printContentChanged` は `PrintContent`（印字の中身だけ）を比べる形に。対象取引は集合で、調整行は id でなく中身で比べる・前が無ければ false を足した）。テストは消した。legacy の本体（`settlement-tax-service.ts`・`delivery-status-rules.ts`・`settlement-balance-service.ts`・`inventory-and-settlements.ts`）は他の legacy（balance-service・print-assembler など）と `src/migration` が import するので残す |
| DocumentAmountService | 9 | 9 | 0 | 1 | 2026-12-06 仕入の部分（Compute 2・ApplyPurchase 4・多桁の 1）の期待値を `src/features/purchases/rules/purchase-amounts.test.ts` へ移した（「数量 0 = 未確定」は「null = 未確定」。未確定の行の金額は 0 でなく null）。販売の部分（ApplySales 3）は 2026-12-10 `Apply_sales_*` 3 件を `src/features/sales/rules/sales-amounts.test.ts` へ移し、legacy から消した。legacy は他の legacy が import するので残し、テストも残す |
| DocumentLineDetailDisplay | 10 | 10 | 0 | 0 | 2026-12-07 仕入の 4 つ（`FormatPurchaseLine_puts_quantity_on_caption`・`_appends_auxiliary_on_caption`・`_weight_settlement_caption_has_gross_and_settlement`・`_weight_unconfirmed_uses_unconfirmed_label`）の期待値を `purchase-list.test.ts` の `lineCaption` へ移した。収穫の 2 つ（`FormatPurchaseLine_harvest_keeps_quantity_on_caption`・`FormatHarvestLine_puts_category_left_of_item_with_space`）の期待値を `harvest-list.test.ts`（`harvestLineTitle`・`lineCaption`）へ移した（2026-12-07）。販売の分と legacy は残す（販売・read-models が import） |
| DocumentNumbering | 19 | 19 | 0 | 9 | `NeedsRenumber_*` の 5 行は `document-number-rules.test.ts`（関数）と `store/document-numbering.test.ts`（store 経由）の 2 か所にある。移植済みには 1 回だけ数え、store 側の 5 を Web 版のみに入れた。ほかの Web 版のみ 4 は `allocateSequence` 2・リビジョンと作成日時・範囲外の削除 2026-12-06 `NeedsRenumber_*` の 5 行は `src/features/purchases/rules/purchase-number.test.ts` へ移した（採番の store 側は残す）。2026-12-14 `Settlement_upsert_assigns_number_when_empty`（空の番号に INV- を付ける）・`Settlement_is_renumbered_when_issue_month_changes`（発行日の月が変われば付け直す）を `src/features/settlements/server/save-settlement-unit.int.test.ts` の「作成」「請求の作成」「番号の付け直し」へ移し（年はテストの範囲の 2093 に読み替え。既存の付け直しは確認が要る）、legacy から消した |
| DocumentQuery | 3 | 3 | 0 | 1 | Web 版のみ 1 は取引先の絞り込み |
| DocumentTotalsDisplay | 10 | 10 | 0 | 1 | 2026-12-06 `purchase-amounts.test.ts` の `totalLines`・`formatLineAmount` へ移した（`format`・`isMixed` などは使わないので移さない。未確定の表示を足した）。legacy は残す。2026-12-07 `Format_*` 4 つ（`／` でつなぐ形）の期待値を `purchase-list.test.ts` の `summaryText` へ移した |
| HarvestDocumentUseCase | 3 | 0 | 3 | 0 | 2026-12-07 server 段階で `save-harvest.int.test.ts` へ 3 つとも移した: `Save_harvest_keeps_cost_unit_price_and_separate_number`（5×100=500 の原価金額と、H- と P- の連番が別 → 「保存すると H- の番号…」「編集で収穫日の月を変えると…P- の連番は進まない」）、`Harvest_increases_inventory_by_inbound`（入庫数量だけ在庫が増える → 「保存すると…在庫が増える」）、`Save_harvest_keeps_optional_delivery_date`（納品日 → 「納品日は任意で…」。年はテストの範囲の 2092 に読み替え） 。`Harvest_increases_inventory_by_inbound` の入庫数量の期待値は廃止（F-035・販売 3）。収穫は総重量で在庫に入る |
| InventoryBalance | 6 | 0 | 6 | 0 | server の結合テスト・MATVIEW（`aggregates.inventoryBalances` で受ける。ADR 003） 。在庫の数え方は設計 販売 3 §4.2 に変わった（入庫重量の期待値は廃止（F-035・販売 3）。`src/platform/db/schema/views.int.test.ts`） |
| InventoryChangeLog | 2 | 2 | 0 | 2 | Web 版のみ 2 は棚卸ログの要約と、集計なしの在庫カード 2026-12-12 `Sales_change_log_includes_customer`・`Purchase_change_log_has_no_customer` の期待値（販売の行だけ得意先を持ち、仕入の行は null）を `src/platform/db/schema/views.int.test.ts` の「inventory_movements: 販売の行だけ customer_id を持ち、仕入の行は null」へ移し、legacy から消した。2026-12-12 残りの `stocktake_log_summary_and_order` の要約は `src/features/inventory/rules/inventory-text.test.ts`（`adjustmentSummary`）へ、`inventory_cards_require_aggregates_and_build_cards` の状態・棒・内訳の割合・内訳の名前は `stock-level.test.ts`・`inventory-text.test.ts`（`breakdownLabel`）へ移し、ファイルを消した。並び順（棚卸が仕入より新しい）と「集計なしなら例外」は server・ビューの段階（在庫 1 Task 3）で見る |
| ItemCategoryRules | 2 | 2 | 0 | 0 | 2026-12-05 `src/features/masters/rules/item-category-rules.test.ts` へ移した（旗の依存の正規化。入力は依存を満たす形）。legacy は削除 |
| MasterCatalogUseCase | 2 | 0 | 2 | 0 |  |
| MoneyRoundingHistory | 3 | 3 | 0 | 0 | 2026-12-06 `src/core/money-rounding.test.ts` へ移した（`resolveRoundingMethod` の日付時点・規則なしの既定・0 と整数。未来の日付の規則と別の対象の規則の確認を足した）。legacy のテストは削除 |
| MoneyRounding | 7 | 7 | 0 | 4 | 2026-12-06 `src/core/money-rounding.test.ts` へ移した（`roundYen` の 7 行、Web 版のみ 4 の `roundQuotient` も。-4.5 の 3 行と `resolveTaxRatePercent` の確認を足した）。legacy の本体（`services/money-rounding.ts`）は `document-amount-service`・`settlement-tax-service` などの legacy が import しているので残す。それらを移すときに消す。テストは削除 |
| OperationalWorkingSet | 1 | 1 | 0 | 0 |  |
| PartnerActivityService | 12 | 12 | 0 | 3 | 2026-12-15（清算 3a Task 6）12 件と Web 版のみ 3 件は取引先の画面（清算 3b）で移すので、`partner-activity-service.test.ts` は残す |
| PresenceService | 2 | 0 | 2 | 0 | server（Presence は domain に移さない。ADR 003） |
| PurchaseDocumentUseCase | 2 | 0 | 2 | 0 |  |
| PurchaseWeightService | 10 | 10 | 0 | 1 | Web 版のみ 1 は `queryWeightUnconfirmedPurchaseIds` 2026-12-06 `purchase-amounts.test.ts` の `normalizeQuantities`・`weightStatus` へ移した（0 = 未確定は null = 未確定。在庫寄与・`showsGrossAndSettlementInDetail` は仕入の server・画面で扱う）。legacy は残す 。入庫重量の期待値（`Standard_pricing_syncs_gross_and_inbound_to_quantity` の入庫の部分・`Weight_settlement_inventory_contribution_is_inbound_not_settled_quantity`・`Weight_settlement_without_strict_inbound_copies_gross_to_inbound`・厳密な区分の入庫重量）は廃止（F-035・販売 3）。入庫重量の列と「厳密」の旗をなくし、在庫は総重量（確定したら 0）で数える（`views.int.test.ts`） |
| SalesDocumentUseCase | 4 | 0 | 4 | 0 |  |
| SettlementAutoCreate | 11 | 11 | 0 | 0 | 2026-12-14 11 件を移し、legacy の本体とテストを消した（本体を import するのはそのテストだけ）。結合は `src/features/settlements/server/auto-create-settlement-units.int.test.ts`（テスト名に C# 名を添えた）、締め待ちの読み取りは `pending-close.int.test.ts`、束ね方は `rules/auto-create.test.ts` の `bundleForAutoCreate`。`Auto_create_groups_unassigned_sales_by_customer_in_period`・`Auto_create_receivable_filters_selected_partners`・`Auto_create_payable_filters_selected_partners`・`Auto_create_payable_is_per_supplier` → 同名の結合テスト。`List_receivable_candidates_excludes_already_billed_customers`・`List_payable_candidates_excludes_already_assigned_suppliers` → 結合の「作った後の締め待ちにその取引先は出ない」と `pending-close.int.test.ts` の「請求に入った販売は出ない」「…支払に入った仕入は出ない」。`List_payable_candidates_excludes_harvest` → `pending-close.int.test.ts` の「…収穫…は出ない」と結合の作成の側（収穫だけなら 0 件）。`Auto_create_payable_filters_selected_item_categories`・`Auto_create_payable_selected_categories_bundle_into_one_unit` → 結合の同名と `bundleForAutoCreate` の「選んだ区分を持つ伝票だけ。伝票全体が入る」。`List_payable_candidates_respects_item_categories` → `pending-close.int.test.ts` の「行は取引先 × 明細の区分…」（区分の選択は取引先 × 区分の行）と `bundleForAutoCreate` の「選んでいない取引先・伝票の無い取引先は出ない」。`Auto_create_receivable_ignores_item_category_filter` は意味を変えて 2 本にした（「得意先のすべての区分を選ぶと 1 件に全部入る」「選んだ区分の明細が無い販売は入らない」）: WinUI は請求で区分を見ないが、Web は請求も区分で選ぶ（設計 P2 §5.3・§7）。Infrastructure のシナリオ `Auto_create_twice_does_not_duplicate_units`・`Auto_create_receivable_after_sales_save`（手で作った請求と締めた金額が同じ）も結合に足した。`Pipeline_via_auto_create_then_cash` は作成までを結合の「締めた金額」「版」のテストで代え、入出金の半分は清算 3 に残す |
| SettlementBalance | 54 | 54 | 0 | 5 | store 48 件＋DeriveCashProgress の 6 行。Web 版のみ 5 は内訳の整形・連鎖で触れた清算単位の記録・FK の伝票の規則（F-015）・同じ操作で外した伝票を FK で足し戻さない・範囲を絞った表で消した伝票が再計算を壊さない。2026-12-14 `Target_amount_is_clearing_minus_offset_plus_carryover`（相殺 2000・繰越 500 の入力で対象額 8500）・`Unconfirmed_payable_stays_unpaid_after_weight_confirmed_without_cash`・`DeriveCashProgress_respects_amount_unconfirmed` の 6 行を `src/features/settlements/rules/settlement-close.test.ts` へ、`Print_memo_change_marks_needs_redelivery` を `delivery-status.test.ts`（`printContentChanged`・`deliveryAfterClose`）へ移し、legacy から消した。`Heal_*` は落とす（Web に起動時の修復が無い）。`fk_linked_*` 3 件は落とす（所属が FK の 1 列になった。清算 1 Task 3 の結合の所属テストで代える）。どちらも legacy の本体を消すときに一緒に消える。legacy の本体（`settlement-tax-service.ts`・`delivery-status-rules.ts`・`settlement-balance-service.ts`・`inventory-and-settlements.ts`）は他の legacy（balance-service・print-assembler など）と `src/migration` が import するので残す。2026-12-14 `cascade_records_touched_settlement_unit` は legacy から消した。移し先は伝票の改訂での締め直しの結合（清算 1 Task 4。`src/features/purchases/server/save-purchase.int.test.ts` の「支払に入った仕入の保存は通り、同じトランザクションで支払を締め直す」。削除・清算重量・販売の保存／取消／出荷の切替は `delete-purchase`・`settle-purchase-line`・`sales-lifecycle` の結合）（Task 3 の `closeSettlementUnit(…, "reclosed")` の結合は `close-settlement-unit.int.test.ts`）。2026-12-15（清算 3a Task 1）`Partial_receipt_then_invoice_decrease_auto_deposits`・`Transfer_overpay_to_deposit_clears_difference_without_cash_move`・`Receipt_over_target_is_absorbed_on_save`・`Recalc_unallocates_existing_overpay_to_deposit`・`Settled_unit_can_enter_needs_settlement`・`Payable_with_disbursement_resets_delivery_when_weight_becomes_unconfirmed` の 6 件を `src/features/settlements/rules/cash.test.ts`（`settleWithCash`・`postCashAllocation`。同名の `describe`）へ移し、legacy から消した（C# は未充当の合計 `balance` も見るが、それは取引先の未充当の読み取りで 3a Task 3 の結合が見る）。2026-12-15（清算 3a Task 2）rules に移さなかった 2 つの検査の行き先: Transfer・Recalc・Payable の最後の「入金の行は取り消されず 1 行のまま・負の入金の行ができない」→ `src/features/settlements/server/cash-state.int.test.ts`「超過: …入金の行は 1 行のまま」と `close-settlement-unit.int.test.ts`「S1・S2・S4: …入金の行の金額は変えない」「BalTests:749: …」（入金／出金の行が 1 行・金額そのまま・取り消さない）。`Payable_with_disbursement_resets_delivery_when_weight_becomes_unconfirmed` の「交付ステータスが未交付になる」「清算額 0」→ `close-settlement-unit.int.test.ts`「BalTests:749: …」（仕入を清算重量未確定に戻す保存で、未交付・清算額 0・充当は全部取消・旗 false・未充当出金 3,200）。2026-12-15（清算 3a Task 3）`Posted_cash_transaction_amount_is_not_rewritten`・`Posting_cash_does_not_mark_needs_redelivery`・`Payable_with_unconfirmed_weight_blocks_payment_registration`・`Void_unit_leaves_receipt_unallocated` を `src/features/settlements/server/post-cash.int.test.ts`（同名の test。`Posted_*` は WinUI `Billed_sale_increase_via_use_case_needs_settlement`・`Billed_purchase_increase_via_use_case_needs_settlement` と合わせ、販売と仕入の増額の 2 本）へ、`Apply_rejects_allocation_date_before_receipt_date`・`Void_unallocated_receipt_applies_to_next_invoice` を `apply-partner-balance.int.test.ts`（同名の test）へ移し、legacy から消した。Task 1 で消した `Receipt_over_target_is_absorbed_on_save` の「登録の後に差額 0・決済済み」と未充当の合計 `balance`（未充当 2,000）は `post-cash.int.test.ts`「超過（Receipt_over_target_is_absorbed_on_save）…」が見る。`Transfer_*`・`Recalc_*` の `balance`（100000／200000）の形は `post-cash.int.test.ts` の S2・S4・充当 2 行の減額と `close-settlement-unit.int.test.ts`「S1・S2・S4」の `readPartnerBalance` が見る。2026-12-15（清算 3a Task 6）数の突き合わせ: C# 54 = 移した 21（2026-12-14 の 9（`DeriveCashProgress` の 6 行を含む）・3a Task 1 の 6・3a Task 3 の 6）+ legacy に残す 32 + 落とす 1（`Heal_does_not_bump_revision_for_already_synced_documents`）。残す 32 は清算 3b の 13（返金・取消・修正・内訳: `Full_receipt_cancel_clears_settled_flag_to_unpaid`・`Apply_and_refund_partner_balance`・`Replace_cash_entry_cancels_original_and_posts_new`・`Partner_activity_summary_keeps_unconfirmed_out_of_open`・`Allocation_overpay_apply_cancel_and_refund`・`S17_*` 2・`Replace_does_not_silently_cancel_related_refund`・`Refund_*` 2・`Cash_entry_breakdown_includes_claim_refund_and_unallocated`・`S16_*` 2）と清算 4 の 19（繰越・相殺: `Carryover_*` 4・`Compute_carryover_*` 10・`Void_unit_cancels_offset_and_carryover_without_removing_rows`・`Remove_settlement_cancels_instead_of_deleting`・`Offset_generation_keeps_original_entry_amount`・`Apply_offset_selections_keeps_logical_id_and_cancels_deselected`・`Cash_carryover_applied_counts_only_later_allocations`）。Web 版のみ 5 = 移した 1（`cascade_records_touched_settlement_unit`）+ 3b に残す 1（`cash_entry_breakdown_rows_carry_label_amount_date`）+ 落とす 3（`fk_linked_*` 2・`removed_document_in_scoped_table_does_not_break_recalculation`。所属が FK の 1 列になった）。`settlement-balance-service.test.ts` は 3b・清算 4 の分があるので消さない |
| SettlementPrintAssembler | 21 | 21 | 0 | 0 | うち 8 件は印刷層（`SettlementPrintText`・`Html`）の検証を省いた（`// 印刷段階:`）。`Receipt_over_target_is_absorbed_on_save` の `GetNotifications` の検証も未移植。印刷層は印刷段階、`GetNotifications` はホームの段階（清算 3 の設計 §2.2。通知センターの過入金の知らせ）で補う。2026-12-14 凍結の中身のキーを確かめる 8 件（`Weight_unconfirmed_purchase_marks_line_and_document`・`Adjustment_lines_are_appended_separately`・`Inclusive_adjustment_line_keeps_tax_mode_on_print`・`Print_amounts_match_clearing_and_unit_snapshot`・`Print_lines_are_sorted_by_date_then_document_number`・`Spec_off_hides_spec_on_unmerged_line`・`Unmerged_line_follows_category_print_spec_default`・`Payable_delivery_date_column_appears_when_any_purchase_has_date`）の期待値を `src/features/settlements/rules/version-content.test.ts`（`buildVersionContent` の `documents`・`lines`・`adjustments`・`amounts`・`taxBuckets`）へ移し、legacy から消した（`includeDeliveryDateColumn` は印刷段階で、納品日の値だけを移した。`Print_amounts_match_*` は「凍結の金額 = 渡した締めの結果」に置き換えた）。`Receivable_never_includes_delivery_date_column` は列の判定（印刷段階）なので残し、請求の納品日 null だけを足した。legacy の本体は `src/migration` が import するので残す |
| SettlementPrintHtml | 18 | 0 | 18 | 0 | 印刷段階 |
| SettlementPrintMerge | 8 | 8 | 0 | 0 | 2026-12-14 `Prune_drops_groups_under_two_members_after_document_removal`・`Prune_keeps_merge_display_fields`・`Line_spec_override_uses_default_when_missing_and_prune_drops_merged` の prune の部分を `src/features/settlements/rules/print-layout.test.ts`（`pruneLayout`）へ、`showsSpec` の部分（上書きが無ければ区分の既定・上書きが勝つ）を `version-content.test.ts` の規格表示へ移し、legacy から消した（Web の group id は必ず uuid なので、空 id に新しい id を振る分は落とした）。legacy の本体は `src/migration` が import するので残す |
| SettlementPrintSeal | 9 | 9 | 0 | 0 | `Settlement_unit_defaults_seal_choice_to_round` を含む。2026-12-14 その 1 件を `src/features/settlements/rules/settlement-input.test.ts` の「新規の既定は…印鑑は丸印」（`newSettlementDefaults`）へ移し、legacy から消した。残り 8 件は印刷の段階 |
| SettlementPrintTaxDisplay | 10 | 0 | 10 | 0 | SettlementPrintText（FarmFlowPrinting）を呼ぶので印刷段階 |
| SettlementPrintText | 25 | 0 | 25 | 0 | 印刷段階 |
| SettlementQuery | 5 | 5 | 0 | 0 | 2026-12-14 仕入の 2 件（`QueryPurchasesForPartner_is_purchase_kind_only`・`QueryPurchasesAssignableToPartner_includes_line_partner`）を `src/features/settlements/server/settlement-forms.int.test.ts`（候補に収穫が出ない）と `save-settlement-unit.int.test.ts`（収穫は入らない・明細の仕入先だけ一致する仕入は入る）へ移し、legacy から消した。残り 3 件（清算単位の TX・入出金・充当）は清算 3・4。2026-12-15（清算 3a Task 2）`QueryAllocationsForUnit_and_entry` を `src/features/settlements/server/cash-state.int.test.ts` の同名のテスト（`readUnitAllocations`: 充当 300 が 1 件・入金日つき、別の請求は 0 件、取り消した充当は出ない）へ移し、legacy から消した（入金からの充当の読み取りは Task 3 の FIFO が使う。清算 3a Task 3 で、入金ごとの未充当を `cash_entry_balances` から読む `applyPartnerBalance` の結合 `apply-partner-balance.int.test.ts`「FIFO…」「Void_unallocated_receipt_applies_to_next_invoice…」（充当の `cash_entry_id` が元の入金）と `post-cash.int.test.ts`「Void_unit_leaves_receipt_unallocated…」（その入金の取り消していない充当 0 件）が見る）。残り 2 件は `QueryCashEntriesForPartner_filters_kind`（清算 3b）と `QuerySettlementsForUnit_returns_offsets_and_carryovers`（清算 4）。`settlement-query.test.ts` は消さない（2026-12-15 清算 3a Task 6） |
| SettlementTaxService | 21 | 21 | 0 | 1 | Web 版のみ 1 は 0 に丸まる区分の符号。2026-12-14 21＋1 件を `src/features/settlements/rules/settlement-close.test.ts`（`closeSettlement`・`computeBucketAmounts`。テスト名に C# 名を添えた）へ移し、テストを消した。`ApplyDerivedAmounts_writes_tax_buckets_snapshot_on_unit` は「バケットの税の合計 = taxTotal、税込の合計 = clearingAmount」の検査に、`Print_assembler_keeps_snapshot_tax_when_rounding_master_changes` は純関数の部分（切上を足すと税 100 → 101）だけ移し、締めた金額が締め直すまで変わらない部分は清算 1 Task 3 の結合テストへ。`Inclusive_only_adjustment_*` の `computeAdjustmentsTaxExcluded(unit)` が投げる検査は C# の多重定義の名残（Web は 1 つの関数で内税の調整も扱う）なので落とした。legacy の本体（`settlement-tax-service.ts`・`delivery-status-rules.ts`・`settlement-balance-service.ts`・`inventory-and-settlements.ts`）は他の legacy（balance-service・print-assembler など）と `src/migration` が import するので残す |
| SettlementTransferDueDate | 7 | 5 | 2 | 1 | HTML 2 件は `it.todo`（印刷段階）。2026-12-14 store を使わない 4 件と Web 版のみ 1（未設定の発行日は today）を `src/features/settlements/rules/settlement-input.test.ts`（`normalizeTransferDueDate`・`newSettlementDefaults`）へ移し、legacy から消した。2026-12-14 `Assembler_copies_transfer_due_date_for_receivable` を `src/features/settlements/rules/version-content.test.ts`（header の振込期日を写す）へ移し、legacy から消した |
| SpecRules | 7 | 7 | 0 | 0 | describe は 3 ファイルに分かれる（`spec-rules`・`spec-rules-display`・`item-spec-display`）。`EnsureBaseSpec`・`EnsureVisibleSpecIfUsesSpecs` の期待値は `features/masters/rules/spec-rules.test.ts`（`planVisibleSpec`）へ移した。`lineComboSpecs`・`hidesDisplayName` などは伝票で移すので legacy に残す。2026-12-12 `spec-rules-display` の `ItemInventoryCard_DisplayTitle_hides_base_name`（`紅はるか　規格1`・基本規格は品目名だけ）を `src/features/inventory/rules/inventory-text.test.ts` の `cardTitle` へ移し、そのテストを消した（`read-models` は通知の legacy が import するので残す） |
| UnitPriceResolution | 3 | 3 | 0 | 0 | 2026-12-06: 取引先×規格の例外単価をやめ、規格の単価の改定（F-022）にしたため `unit-price-service` と、そのテストを消した。`No_exception_uses_spec_unit_price` は `src/core/unit-price.test.ts` の「改定が無ければ 0」へ。`Latest_effective_exception_wins` は「日付以前で、その側に値がある一番新しい改定を使う」へ。`Resolving_price_does_not_add_exception_history` は規則が無くなったので落とした |
| **合計** | **349** | **272** | **77** | **39** | |

内訳（合計 349）: 移植済み 272、他段階 77（server の UseCase 14・Presence 2・InventoryBalance 6 の 22、印刷 55 = Html 18・Text 25・TaxDisplay 10・TransferDueDate の HTML `it.todo` 2）。計画 2 の列は 0 になった。

## Web 版のみのテスト（C# にないので移植済みに数えない）

上の表の「Web 版のみ」列は C# のクラスに結びつくもの（39）。C# のクラスに対応しないもの: `decimal.test.ts` 15（Decimal 13・formatN0／formatN1 2）、`date-only.test.ts` 4、`formatting/item-spec-display.test.ts`（`ItemSpecDisplay`）3、`formatting/list-order.test.ts` 2、`services/invoice-registration.test.ts` 3、`services/seal-image-rules.test.ts` 4、`services/purchase-document-rules.test.ts` 3、`services/settlement-document-lookup.test.ts` 1、`store/in-memory-app-data-store.test.ts` 8、`strings.test.ts` 5。合計 48。Web 版のみは全体で 87。

2026-12-06 `services/invoice-registration.test.ts`（3）は `src/features/masters/rules/invoice-registration.test.ts` へ移した（`isValidDigits`・`digitsOnly` の確認を足した）。実装も同じ場所へ移し、legacy は削除。郵便番号・電話の分割と結合は `rules/partner-input.test.ts`（WinUI 版 `SplitPostal`/`JoinPostal`/`SplitPhone`/`JoinPhone` を写した新規）。

`src/domain` の実測: 359 件が PASS（移植済み 272＋Web 版のみ 87）＋`it.todo` 2。`pnpm test:unit` は app 配下の 6 件を足して 365 件、`pnpm test` は server の結合 1 件も足して 366 件 PASS。

## server・印刷の段階への申し送り

> ADR 007（DB を正にする）で、store の作りに由来する項目は不要になった。印刷・期待値の引き継ぎに関わる項目は残る。

### server の段階

- 採番は `allocateSequence`（scope `P`/`H`/`S`/`INV`/`PAY`、period `yyyyMM`）で受け渡す。省略するとメモリ版（読み込んだ行の最大 + 1）になる。
- `fkLinkedDocumentIds` は、server が DB の FK で紐づく伝票の ID（操作の前の生の値）を渡し、この操作での変更（外した・消した伝票、単位を指すように保存した伝票）は store が重ねる。省略すると空（メモリ版）になる。
- 集計は `aggregates`（`inventoryBalances`・`partnerActivitySummaries`）で渡す。受けていないのに `getInventoryBalances` を呼ぶと例外になる。
- 保存済みの行は先に読み込んでから直す。`all` 以外の範囲の表（伝票・清算単位）で、読み込んでいない行をリビジョン 2 以上で保存すると例外になる（新規は C# の既定のリビジョン 1）。リビジョン 1 の既存行と、リビジョンを持たない清算入出金は見分けられないので、読み込みを守る。
- 清算の再計算は `settlements`・`allocations`・`refundAllocations`・`offsetGenerations` を `all` の範囲で読み込んでいる前提（全件を引くので読み込みの重さに注意）。
- `changes()` の `removed` を書き戻し、清算は DB 側で void にする（domain は行を消すだけ）。`removed` には保存していない ID（この操作で新規に Upsert してから消したもの）も入るので、void の処理は DB に行が無くても失敗しないようにする。
- 再計算だけで変わった清算単位は `changes()` に載らない。書き戻すかは [F-013](../../findings.md)。
- 集計の組み立てで `taxCategoryId` を生の文字列でキーにしている。C# の `Guid` 比較は大文字小文字を区別しないが、DB の uuid は小文字なのでそろう。
- `Date` はミリ秒精度（timestamptz はマイクロ秒、C# は 100 ナノ秒）。`createdAt` を並び順に使う箇所で同じミリ秒だと ID 順になる。
- `store.today` は JST の日付。`DateOnly` → `Date` の変換は JST の 0 時（`src/domain/date-only.ts` の `toJstMidnight`）。`createdAt` は UTC の瞬間なので、表示するときに JST へ直す。
- `Presence`・`GetDashboard`・`GetNotifications`・`QueryDocumentDailyTotals` は domain に移さない（ADR 003）。`Receipt_over_target_is_absorbed_on_save` の `GetNotifications` の検証は未移植なので、ホームの段階（清算 3 の設計 §2.2。通知センターの過入金の知らせ）で補う。

### 印刷の段階

- `SettlementPrintAssemblerTests` の 8 件は、印刷層（`SettlementPrintText`・`Html`）の検証を省いた。該当箇所に `// 印刷段階:` と書いてある。印刷の段階で足す。
- `SettlementPrintTaxDisplayTests` 10 件のうち `Resolve_mode_*`・`Header_and_base_amount_follow_mode` の 4 件は HTML を使わない。先に移してもよい。
- `SettlementTransferDueDate` の HTML 2 件は `it.todo`。

### 計画 1 から続くもの

- `createPartner` の `createdAt` は `UtcNow` の既定値を持たない。呼ぶ側が渡す。
- `normalizeTransferDueDate(unit, today)` は今日の日付を引数で受ける（C# の `DateTime.Today` の代わり）。
- `tryParseDecimalInput` は `"12.-"`・`"5 -"` を拒むが、.NET は受ける。差は保留（要判断）。
- C# の `int` の `/` は切り捨て（0 方向）。TS では `Math.trunc` を使う。
- Decimal を集計キー・重複除去に使うときは `toKey()`（10 と 10.00 を同じキーにする）。

### 決めが要るもの（`docs/findings.md`）

- 入出金の内訳の改行コードは `\r\n`（WinUI 版と同じ）のまま。画面での出し方で決める: [F-015](../../findings.md)。
- C# の署名に合わせた使わない引数が lint 警告になる（10 件）: [F-014](../../findings.md)。

### 保留（軽微）

- `isNullOrWhiteSpace` は型ガード（`s is null | undefined | ""`）で、`"  "` では真の枝が正しくない。呼ぶ側は偽の枝しか使っていない。
- `read-models` の算出関数（Delta・UsageMeter の閾値）にテストがない。
- `SettlementDocumentLookup`（Web 版のみ 1 件）は 2026-12-14 結合へ移した: 支払は仕入を引き、請求は販売を引く（請求側の経路を足した）→ `settlement-forms.int.test.ts` の候補と詳細、`save-settlement-unit.int.test.ts` の「支払に販売・請求に仕入は入らない」。legacy のテストは消した（本体は balance-service・tax-service が import するので残す）。`inventoryContribution` の `_category` は C# に合わせた未使用引数。
- 割合の計算は double（C# は decimal）で、最後の 1 ビットが違い得る。

