import { describe, expect, it } from "vitest";

import {
  amountColumnHeader,
  amountLabel,
  auxiliaryLines,
  bankAccountLine,
  bankHolder,
  finalAmountLabel,
  formatDate,
  formatPageNumber,
  formatPostal,
  formatQuantity,
  formatTaxBucket,
  formatTaxRate,
  formatTransferDueDate,
  intro,
  isReducedTaxRate,
  itemName,
  itemNameWithAuxiliaries,
  itemTableSectionTitle,
  lineRemarks,
  metaRows,
  netTargetAmount,
  offsetRemark,
  partnerHonorific,
  partnerInvoiceLine,
  pdfFileStem,
  printWeightUnconfirmed,
  remarksBody,
  resolveTaxBucketDisplayMode,
  supplierCell,
  taxBucketAmountHeader,
  taxBucketBaseAmount,
  unitPriceColumnHeader,
  yen,
} from "./print-text";

// 旧 SettlementPrintTextTests・SettlementPrintTaxDisplayTests（Spec 007）の期待値。describe 名の（）は C# のメソッド名
describe("口座の行（Bank_account_*）", () => {
  it("種別と「口座」の間に空白を入れない（Bank_account_line_has_no_space_between_type_and_kouza）", () => {
    const bank = {
      bankName: "鹿児島銀行",
      bankBranchName: "本店",
      bankAccountType: "普通",
      bankAccountNumber: "1234567",
      bankAccountHolder: "ノウジョウテスト",
    };
    expect(bankAccountLine(bank)).toBe("鹿児島銀行 本店 普通口座 1234567");
    expect(bankHolder(bank)).toBe("ノウジョウテスト");
  });

  it("種別に「口座」が入っていれば重ねない（Bank_account_type_already_containing_kouza_is_not_duplicated）", () => {
    expect(bankAccountLine({ bankAccountType: "普通口座", bankAccountNumber: "1" })).toBe("普通口座 1");
  });

  it("名義が空なら null", () => {
    expect(bankHolder({ bankAccountHolder: "  " })).toBeNull();
  });
});

describe("書類情報・登録番号", () => {
  const base = { issueDate: "2026-08-20", unitNumber: "INV-1", invoiceRegistrationNumber: "T1" };

  it("請求書の書類情報は発行日・請求番号・登録番号（Meta_rows_are_issue_date_number_and_registration）", () => {
    const rows = metaRows({ side: "receivable", ...base });
    expect(rows.map((r) => r.label)).toEqual(["発行日", "請求番号", "登録番号"]);
    expect(rows.map((r) => r.value)).toEqual(["2026/08/20", "INV-1", "T1"]);
  });

  it("支払明細書は支払番号で、自組織の登録番号を出す（Payment_statement_meta_includes_company_registration）", () => {
    const rows = metaRows({ side: "payable", ...base, unitNumber: "PAY-1" });
    expect(rows.map((r) => r.label)).toEqual(["発行日", "支払番号", "登録番号"]);
    expect(rows[2].value).toBe("T1");
    expect(partnerInvoiceLine("payable", "T9876543210987")).toBe("登録番号 T9876543210987");
  });

  it("自組織の登録番号が無ければ — （Payment_statement_meta_shows_dash_when_company_registration_is_missing）", () => {
    const rows = metaRows({ side: "payable", ...base, invoiceRegistrationNumber: null });
    expect(rows.find((r) => r.label === "登録番号")?.value).toBe("—");
  });

  it("取引先の登録番号が無ければ「登録番号 —」（Payment_statement_shows_dash_when_partner_registration_is_missing）", () => {
    expect(partnerInvoiceLine("payable", null)).toBe("登録番号 —");
  });

  it("請求書は取引先の登録番号の行を出さない（Invoice_does_not_show_partner_registration_line）", () => {
    expect(partnerInvoiceLine("receivable", "T9876543210987")).toBeNull();
  });
});

describe("文言", () => {
  it("導入文は支払明細書がお支払い（Payment_statement_intro_is_payment_wording）", () => {
    expect(intro("payable")).toBe("下記の通り、お支払い申し上げます。");
    expect(intro("receivable")).toBe("下記の通り、ご請求申し上げます。");
  });

  it("金額の見出し・宛名・郵便番号", () => {
    expect(amountLabel("receivable")).toBe("ご請求金額（税込）");
    expect(amountLabel("payable")).toBe("お支払金額（税込）");
    expect(finalAmountLabel("receivable")).toBe("請求額");
    expect(finalAmountLabel("payable")).toBe("支払額");
    expect(partnerHonorific(" 得意先B ")).toBe("得意先B 様");
    expect(partnerHonorific("  ")).toBe("—");
    expect(formatPostal(" 890-0001 ")).toBe("〒890-0001");
    expect(formatPostal(null)).toBe("");
  });

  it("請求額は対象額から入金繰越額と支払繰越額を引く", () => {
    expect(netTargetAmount(10000, 1500, 500)).toBe(8000);
  });

  it("清算重量未確定で印刷できない知らせ（UiCopy.PrintWeightUnconfirmed）", () => {
    expect(printWeightUnconfirmed).toEqual({
      title: "清算重量未確定",
      fact: "所属の仕入に清算重量未確定の明細があるため、印刷できません。",
      caption: "仕入詳細で清算重量を入力し、重量を確定してから印刷してください。",
    });
  });
});

describe("相殺・備考", () => {
  it("相殺の備考は相手の書類番号を並べる（Offset_remark_uses_counterpart_document_numbers）", () => {
    expect(offsetRemark("receivable", ["PAY-202608-001", "PAY-202608-002"])).toBe(
      "支払明細書 PAY-202608-001、PAY-202608-002 と相殺しています。",
    );
    expect(offsetRemark("payable", ["INV-202608-001"])).toBe("請求書 INV-202608-001 と相殺しています。");
  });

  it("相殺の相手が無い・空と重複は除く", () => {
    expect(offsetRemark("payable", [])).toBeNull();
    expect(offsetRemark("payable", [" ", "A", "A"])).toBe("請求書 A と相殺しています。");
  });

  it("備考は書類ヘッダのメモと精算のメモをつなぐ（Remarks_body_joins_document_header_memos_and_settlement_memo）", () => {
    expect(
      remarksBody({
        side: "receivable",
        memo: "請求メモ",
        documents: [
          { documentNumber: "S-1", memo: "販売ヘッダ" },
          { documentNumber: "S-2", memo: null },
        ],
        offsetCounterpartNumbers: [],
      }),
    ).toBe("S-1：販売ヘッダ\n請求メモ");
  });

  it("備考に明細のメモは入らない・相殺の備考は最後（Remarks_body_excludes_line_memo）", () => {
    expect(
      remarksBody({
        side: "receivable",
        memo: "請求メモ",
        documents: [{ documentNumber: "S-1", memo: "販売ヘッダ" }],
        offsetCounterpartNumbers: ["PAY-1"],
      }),
    ).toBe("S-1：販売ヘッダ\n請求メモ\n支払明細書 PAY-1 と相殺しています。");
  });

  it("書類番号が空ならメモだけ", () => {
    expect(
      remarksBody({
        side: "payable",
        memo: null,
        documents: [{ documentNumber: " ", memo: " m " }],
        offsetCounterpartNumbers: [],
      }),
    ).toBe("m");
  });

  it("明細の備考は付帯とメモ。無ければ -（Line_remarks_combines_auxiliaries_and_memo）", () => {
    expect(
      lineRemarks({
        memo: "明細メモ",
        auxiliaries: [
          { name: "付帯1", quantity: "2", unitName: "箱" },
          { name: "付帯2", quantity: "0", unitName: "箱" },
          { name: "付帯3", quantity: "5", unitName: "枚" },
        ],
      }),
    ).toBe("2箱\n5枚\n明細メモ");
    expect(lineRemarks({ memo: null, auxiliaries: [] })).toBe("-");
  });
});

describe("PDF のファイル名", () => {
  it("取引先_番号（Pdf_file_stem_is_partner_and_unit_number）", () => {
    expect(pdfFileStem("得意先B", "INV-202608-001")).toBe("得意先B_INV-202608-001");
  });

  it("使えない文字を除き、取引先→種別→年月→連番の順に並ぶ（Pdf_file_stem_strips_invalid_chars_and_sorts_partner_kind_month_number）", () => {
    const names = [
      pdfFileStem("B商店", "PAY-202608-001"),
      pdfFileStem("A農場/試作", "INV-202608-002"),
      pdfFileStem("A農場/試作", "PAY-202608-001"),
      pdfFileStem("A農場/試作", "INV-202608-001"),
      pdfFileStem("A農場/試作", "INV-202607-001"),
    ];
    expect([...names].sort()).toEqual([
      "A農場試作_INV-202607-001",
      "A農場試作_INV-202608-001",
      "A農場試作_INV-202608-002",
      "A農場試作_PAY-202608-001",
      "B商店_PAY-202608-001",
    ]);
  });

  it("空なら取引先・未採番（Pdf_file_stem_uses_fallbacks_when_blank）", () => {
    expect(pdfFileStem("", "")).toBe("取引先_未採番");
    expect(pdfFileStem(null, null)).toBe("取引先_未採番");
  });

  it("Windows で使えない文字だけなら取引先、末尾のドットは除く", () => {
    expect(pdfFileStem('\\/:*?"<>|\u0001', "N.")).toBe("取引先_N");
  });

  it("取引先名は 180 字に収める（番号の長さを引き、末尾の . と空白を削る）", () => {
    const stem = pdfFileStem("あ".repeat(300), "INV-1");
    expect(stem.length).toBe(180);
    expect(pdfFileStem("a".repeat(173) + ". b", "INV-1")).toBe("a".repeat(173) + "_INV-1");
  });
});

describe("付帯・品名・税率", () => {
  it("付帯は名前をそろえ、数量 0 を飛ばす（Auxiliary_lines_align_values_and_skip_zero）", () => {
    const line = {
      kind: "line" as const,
      name: "紅はるか：2L",
      signLabel: null,
      taxRatePercent: null,
      auxiliaries: [
        { name: "パレット", quantity: "12", unitName: "枚" },
        { name: "箱", quantity: "0", unitName: "個" },
        { name: "箱", quantity: "80", unitName: "個" },
      ],
    };
    expect(auxiliaryLines(line)).toBe("・パレット　12 枚\n・箱　　　　80 個");
    expect(itemNameWithAuxiliaries(line)).toBe("紅はるか：2L\n・パレット　12 枚\n・箱　　　　80 個");
    expect(itemNameWithAuxiliaries({ ...line, auxiliaries: [] })).toBe("紅はるか：2L");
  });

  it("軽減税率の品名に ※（Reduced_tax_rate_item_name_appends_mark）", () => {
    const line = { kind: "line" as const, name: "紅はるか：2L", signLabel: null, taxRatePercent: "8" };
    expect(itemName(line)).toBe("紅はるか：2L※");
    expect(isReducedTaxRate(line)).toBe(true);
    expect(isReducedTaxRate({ taxRatePercent: "8.0" })).toBe(true);
    expect(isReducedTaxRate({ taxRatePercent: "10" })).toBe(false);
    expect(isReducedTaxRate({ taxRatePercent: null })).toBe(false);
  });

  it("品名: ネストは └、調整は符号、空は —", () => {
    expect(itemName({ kind: "nested", name: "A", signLabel: null, taxRatePercent: null })).toBe("└ A");
    expect(itemName({ kind: "adjustment", name: "値引", signLabel: "−", taxRatePercent: "10" })).toBe("− 値引");
    expect(itemName({ kind: "line", name: "", signLabel: null, taxRatePercent: null })).toBe("—");
  });

  it("税率の表示と数量・取引先セル（Supplier_cell_uses_hyphen_when_hidden_or_empty）", () => {
    expect(formatTaxRate({ taxRatePercent: "8.00", taxCategoryName: "軽減" })).toBe("8%");
    expect(formatTaxRate({ taxRatePercent: "10", taxCategoryName: "標準" })).toBe("10%");
    expect(formatTaxRate({ taxRatePercent: null, taxCategoryName: "非課税" })).toBe("非課税");
    expect(formatTaxRate({ taxRatePercent: null, taxCategoryName: " " })).toBe("—");
    expect(formatTaxBucket("8.0")).toBe("8%対象");
    expect(formatQuantity("12.5000")).toBe("12.5");
    expect(formatQuantity("0.1235")).toBe("0.124");
    expect(supplierCell({ supplierName: "仕入先A" }, false)).toBe("—");
    expect(supplierCell({ supplierName: "仕入先A" }, true)).toBe("仕入先A");
    expect(supplierCell({ supplierName: null }, true)).toBe("—");
  });

  it("金額は ¥ と 3 桁区切り", () => {
    expect(yen(1234567)).toBe("¥1,234,567");
    expect(yen(0)).toBe("¥0");
  });
});

describe("日付", () => {
  it.each([
    ["2026-09-05", "2026年9月5日"],
    ["2026-08-31", "2026年8月末"],
    ["2026-02-27", "2026年2月27日"],
    ["2028-02-29", "2028年2月末"],
    ["2028-02-28", "2028年2月28日"],
  ])("振込期日 %s は %s（Transfer_due_date_is_japanese_year_month_day_or_month_end）", (date, expected) => {
    expect(formatTransferDueDate(date)).toBe(expected);
  });

  it("振込期日が無ければ —（Transfer_due_date_missing_is_dash）", () => {
    expect(formatTransferDueDate(null)).toBe("—");
    expect(formatTransferDueDate("0001-01-01")).toBe("—");
  });

  it("日付は yyyy/MM/dd、無ければ —", () => {
    expect(formatDate("2026-08-20")).toBe("2026/08/20");
    expect(formatDate(null)).toBe("—");
    expect(formatDate("0001-01-01")).toBe("—");
  });
});

describe("ページ番号（Page_number_shown_only_when_multiple_pages）", () => {
  it("2 ページ以上のときだけ「現 / 総」", () => {
    expect(formatPageNumber(1, 1)).toBeNull();
    expect(formatPageNumber(1, 0)).toBeNull();
    expect(formatPageNumber(1, 3)).toBe("1 / 3");
    expect(formatPageNumber(2, 3)).toBe("2 / 3");
  });
});

describe("税ごと計算の金額列（SettlementPrintTaxDisplayTests）", () => {
  it("外税だけ（Resolve_mode_exclusive_only）", () => {
    expect(resolveTaxBucketDisplayMode(["exclusive", "exclusive"])).toBe("exclusiveOnly");
  });

  it("内税だけ（Resolve_mode_inclusive_only）", () => {
    expect(resolveTaxBucketDisplayMode(["inclusive"])).toBe("inclusiveOnly");
  });

  it("混在と行なしは mixed（Resolve_mode_mixed_and_empty）", () => {
    expect(resolveTaxBucketDisplayMode(["exclusive", "inclusive"])).toBe("mixed");
    expect(resolveTaxBucketDisplayMode([])).toBe("mixed");
  });

  it("見出しと基準額はモードに従う（Header_and_base_amount_follow_mode）", () => {
    const bucket = { taxExcluded: 1000, taxIncluded: 1100 };
    expect(taxBucketAmountHeader("exclusiveOnly")).toBe("金額（税抜）");
    expect(taxBucketBaseAmount(bucket, "exclusiveOnly")).toBe(1000);
    expect(taxBucketAmountHeader("inclusiveOnly")).toBe("金額（税込）");
    expect(taxBucketBaseAmount(bucket, "inclusiveOnly")).toBe(1100);
    expect(taxBucketAmountHeader("mixed")).toBe("金額（税込）");
    expect(taxBucketBaseAmount(bucket, "mixed")).toBe(1100);
  });

  it("明細表の節の題と列の見出し（HTML の 4 件が見る文言）", () => {
    expect(itemTableSectionTitle("exclusive")).toBe("外税");
    expect(itemTableSectionTitle("inclusive")).toBe("内税");
    expect(unitPriceColumnHeader("exclusive")).toBe("単価（税抜）");
    expect(unitPriceColumnHeader("inclusive")).toBe("単価（税込）");
    expect(amountColumnHeader("exclusive")).toBe("金額（税抜）");
    expect(amountColumnHeader("inclusive")).toBe("金額（税込）");
  });
});
