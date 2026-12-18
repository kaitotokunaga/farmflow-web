import { describe, expect, it } from "vitest";

import { buildPrintDocument, normalizeSealSizeMm, type PrintDocumentInput } from "./print-document";
import type { PrintLine, SettlementVersionSnapshot } from "./version-snapshot";

// 旧 SettlementPrintHtmlTests・SettlementPrintTaxDisplayTests（Html_*）・SettlementPrintSealTests・
// SettlementTransferDueDateTests（HTML 2 件）・SettlementPrintAssemblerTests（印刷段階）の期待値（Spec 007）。
// HTML の文字列でなく帳票の表示用の値で確かめる。CSS・色・寄せ・位置だけの検証は E2E（Task 5）。test 名の（）は C# のメソッド名

const ID = "00000000-0000-4000-8000-000000000001";

const line = (over: Partial<PrintLine> = {}): PrintLine => ({
  kind: "line",
  documentNumber: "S-202608-001",
  date: "2026-08-10",
  deliveryDate: null,
  name: "紅はるか：2L",
  supplierName: null,
  signLabel: null,
  quantity: "1",
  unitName: "kg",
  unitPrice: "100",
  unitPriceTaxMode: "exclusive",
  amountExcludingTax: 100,
  contribution: 100,
  taxRatePercent: "10",
  taxCategoryName: "標準",
  taxAmount: 10,
  memo: null,
  auxiliaries: [],
  amountUnconfirmed: false,
  ...over,
});

type Over = {
  side?: "receivable" | "payable";
  unit?: Partial<PrintDocumentInput["unit"]>;
  amounts?: Partial<SettlementVersionSnapshot["amounts"]>;
  taxBuckets?: SettlementVersionSnapshot["taxBuckets"];
  documents?: NonNullable<SettlementVersionSnapshot["documents"]>;
  lines?: PrintLine[];
  adjustments?: PrintLine[];
  partner?: Partial<NonNullable<PrintDocumentInput["partner"]>> | null;
  company?: Partial<PrintDocumentInput["company"]>;
  carryoverSource?: PrintDocumentInput["carryoverSource"];
  cashCarryover?: PrintDocumentInput["cashCarryover"];
  offsetCounterpartNumbers?: string[];
  internalMemo?: string | null;
};

const emptyCompany: PrintDocumentInput["company"] = {
  organizationName: null,
  postalCode: null,
  address: null,
  phone: null,
  hasInvoiceRegistration: false,
  invoiceRegistrationNumber: null,
  invoiceEffectiveFrom: null,
  bankName: null,
  bankBranchName: null,
  bankAccountType: null,
  bankAccountNumber: null,
  bankAccountHolder: null,
  roundSealPath: null,
  roundSealSizeMm: null,
  squareSealPath: null,
  squareSealSizeMm: null,
  logoPath: null,
};

const fullCompany: Partial<PrintDocumentInput["company"]> = {
  organizationName: "農場テスト",
  postalCode: "890-0001",
  address: "鹿児島市中央区",
  phone: "099-000-0000",
  hasInvoiceRegistration: true,
  invoiceRegistrationNumber: "T1234567890123",
  invoiceEffectiveFrom: "2023-10-01",
  bankName: "鹿児島銀行",
  bankBranchName: "本店",
  bankAccountType: "普通",
  bankAccountNumber: "1234567",
  bankAccountHolder: "ノウジョウテスト",
};

function input(o: Over = {}): PrintDocumentInput {
  const side = o.side ?? "receivable";
  const receivable = side === "receivable";
  const unitNumber = receivable ? "INV-202608-001" : "PAY-202608-001";
  const unit: PrintDocumentInput["unit"] = {
    side,
    unitNumber,
    issueDate: "2026-08-20",
    transferDueDate: receivable ? "2026-09-05" : null,
    sealChoice: "none",
    memo: null,
    ...o.unit,
  };
  const snapshot: SettlementVersionSnapshot = {
    format: 1,
    header: {
      unitNumber,
      side,
      partnerId: ID,
      name: "8月分",
      issueDate: unit.issueDate,
      transferDueDate: unit.transferDueDate,
      sealChoice: unit.sealChoice,
      deliveryStatus: "undelivered",
      memo: unit.memo,
      internalMemo: o.internalMemo ?? null,
    },
    amounts: {
      documentsTotal: 0,
      adjustmentsTotal: 0,
      taxTotal: 0,
      clearingAmount: 0,
      offsetAmount: 0,
      carryoverAmount: 0,
      targetAmount: 100000,
      amountUnconfirmed: false,
      ...o.amounts,
    },
    taxBuckets: o.taxBuckets ?? [],
    documents: o.documents ?? [],
    lines: o.lines ?? [],
    adjustments: o.adjustments ?? [],
    offsets: [],
    printLayout: { mergeGroups: [], lineSpecs: [] },
  };
  const partner =
    o.partner === null
      ? null
      : {
          name: receivable ? "得意先B" : "仕入先A",
          postalCode: null,
          address: null,
          phone: null,
          hasInvoiceRegistration: false,
          invoiceRegistrationNumber: null,
          invoiceEffectiveFrom: null,
          ...o.partner,
        };
  return {
    unit,
    snapshot,
    partner,
    company: { ...emptyCompany, ...o.company },
    carryoverSource: o.carryoverSource ?? { previousSettlementAmount: 0, previousCashAmount: 0 },
    cashCarryover: o.cashCarryover ?? { receipt: 0, disbursement: 0 },
    offsetCounterpartNumbers: o.offsetCounterpartNumbers ?? [],
  };
}

const build = (o: Over = {}) => buildPrintDocument(input(o));
const keys = (doc: ReturnType<typeof build>, i = 0) => doc.tables[i].columns.map((c) => c.key);
const labels = (doc: ReturnType<typeof build>, i = 0) => doc.tables[i].columns.map((c) => c.label);
const metaValue = (doc: ReturnType<typeof build>, label: string) => doc.meta.find((m) => m.label === label)?.value;

/** 旧 SettlementPrintHtmlTests の Minimal（請求・振込期日 2026-09-05・宛先の住所あり） */
const minimal = (carryover: number, o: Over = {}): Over => ({
  amounts: { carryoverAmount: carryover, targetAmount: 100000 + carryover },
  partner: { postalCode: "890-0001", address: "鹿児島市中央区" },
  ...o,
});

/** 旧 WithLine（8% の明細 1 行・付帯 2・伝票 1・税バケット 8%） */
const withLine = (supplier: string, lineMemo: string | null = null, documentMemo: string | null = null): Over => ({
  taxBuckets: [
    { taxCategoryId: ID, name: "軽減", ratePercent: "8", taxExcluded: 1500, taxAmount: 120, taxIncluded: 1620 },
  ],
  documents: [
    {
      documentNumber: "S-202608-001",
      date: "2026-08-10",
      amountExcludingTax: 1500,
      amountUnconfirmed: false,
      memo: documentMemo,
    },
  ],
  lines: [
    line({
      name: "紅はるか：2L",
      supplierName: supplier,
      quantity: "10",
      unitPrice: "150",
      amountExcludingTax: 1500,
      taxRatePercent: "8",
      memo: lineMemo,
      auxiliaries: [
        { name: "パレット", quantity: "12", unitName: "枚" },
        { name: "箱", quantity: "80", unitName: "個" },
      ],
    }),
  ],
});

describe("帳票の見出しと宛先", () => {
  it("請求書の題・繰越が 0 なら繰越の欄も相殺の表も出さない（Doc_header_uses_brand_palette_and_left_aligned_title）", () => {
    const doc = build(minimal(0));
    expect(doc.title).toBe("請求書");
    expect(doc.previous).toBeNull();
    expect(doc.offsetTotals).toBeNull();
  });

  it("支払は「下記の通り、お支払い申し上げます。」「お支払金額（税込）」（Payment_statement_intro_is_payment_wording）", () => {
    const doc = build({ side: "payable" });
    expect(doc.title).toBe("支払明細書");
    expect(doc.intro).toBe("下記の通り、お支払い申し上げます。");
    expect(doc.amount).toEqual({ label: "お支払金額（税込）", value: "¥100,000" });
  });

  it("請求の導入文と金額（Intro_is_above_amount_and_above_carryover_when_present の値）", () => {
    const doc = build(minimal(0));
    expect(doc.intro).toBe("下記の通り、ご請求申し上げます。");
    expect(doc.amount).toEqual({ label: "ご請求金額（税込）", value: "¥100,000" });
  });

  it("郵便番号と住所は別の行（Postal_and_address_are_separate_lines）", () => {
    const doc = build(minimal(0, { company: fullCompany }));
    expect(doc.partner.postal).toBe("〒890-0001");
    expect(doc.partner.address).toBe("鹿児島市中央区");
    expect(doc.company.postal).toBe("〒890-0001");
    expect(doc.company.address).toBe("鹿児島市中央区");
  });

  it("宛名は「様」。取引先が無いと —、住所・電話が空なら null", () => {
    const doc = build({ partner: null });
    expect(doc.partner).toEqual({ honorific: "—", postal: null, address: null, tel: null, registrationLine: null });
    expect(build().partner.honorific).toBe("得意先B 様");
  });

  it("ロゴのパスを持つ（Logo_placeholder_in_doc_header_when_path_present）", () => {
    expect(build({ company: { logoPath: "logo/org.png" } }).logoPath).toBe("logo/org.png");
    expect(build({ company: { logoPath: " " } }).logoPath).toBeNull();
  });

  it("<title> は取引先_番号。取引先名が空でも空にならない", () => {
    expect(build().pdfTitle).toBe("得意先B_INV-202608-001");
    expect(build({ partner: { name: "  " } }).pdfTitle).toBe("取引先_INV-202608-001");
    expect(build({ partner: null }).pdfTitle).toBe("取引先_INV-202608-001");
  });

  it("自組織の名称・TEL。空なら null", () => {
    const doc = build({ company: fullCompany });
    expect(doc.company.name).toBe("農場テスト");
    expect(doc.company.tel).toBe("TEL 099-000-0000");
    const empty = build();
    expect(empty.company).toEqual({ name: null, postal: null, address: null, tel: null, seal: null });
  });
});

describe("右上の項目と登録番号", () => {
  it("発行日・請求番号・登録番号だけ。振込期日は出す（Meta_is_issue_date_number_and_registration_only）", () => {
    const doc = build(minimal(0, { company: fullCompany }));
    expect(doc.meta).toEqual([
      { label: "発行日", value: "2026/08/20" },
      { label: "請求番号", value: "INV-202608-001" },
      { label: "登録番号", value: "T1234567890123" },
    ]);
    expect(doc.bank?.dueDate).toBe("2026年9月5日");
  });

  it("支払: 自組織の登録番号と、TEL の下に取引先の登録番号（Payment_statement_shows_company_meta_and_partner_registration_below_tel）", () => {
    const doc = build({
      side: "payable",
      partner: {
        phone: "099-111-2222",
        hasInvoiceRegistration: true,
        invoiceRegistrationNumber: "T9876543210987",
        invoiceEffectiveFrom: null,
      },
      company: { hasInvoiceRegistration: true, invoiceRegistrationNumber: "T1234567890123" },
    });
    expect(doc.partner.tel).toBe("TEL 099-111-2222");
    expect(doc.partner.registrationLine).toBe("登録番号 T9876543210987");
    expect(metaValue(doc, "支払番号")).toBe("PAY-202608-001");
    expect(metaValue(doc, "登録番号")).toBe("T1234567890123");
  });

  it("自組織の登録番号は発行日に適用前なら —（Receivable_omits_company_registration_before_effective_date）", () => {
    const doc = build({
      company: {
        hasInvoiceRegistration: true,
        invoiceRegistrationNumber: "T1234567890123",
        invoiceEffectiveFrom: "2026-09-01",
      },
    });
    expect(metaValue(doc, "登録番号")).toBe("—");
  });

  it("自組織の登録番号は発行日と同じ日から出す。登録なしの番号は出さない", () => {
    const reg = { invoiceRegistrationNumber: "T1234567890123", invoiceEffectiveFrom: "2026-08-20" };
    expect(metaValue(build({ company: { ...reg, hasInvoiceRegistration: true } }), "登録番号")).toBe("T1234567890123");
    expect(metaValue(build({ company: { ...reg, hasInvoiceRegistration: false } }), "登録番号")).toBe("—");
  });

  it("支払: 振込先は出さず、自組織の登録番号は出す。取引先が未登録なら「登録番号 —」（Payable_omits_bank_but_includes_company_registration）", () => {
    const doc = build({
      side: "payable",
      company: fullCompany,
      lines: [line({ date: "2026-08-05", memo: "仕入メモ" })],
    });
    expect(doc.bank).toBeNull();
    expect(metaValue(doc, "登録番号")).toBe("T1234567890123");
    expect(keys(doc)).not.toContain("supplier");
    expect(doc.tables[0].rows[0].remarks).toBe("仕入メモ");
    expect(doc.partner.registrationLine).toBe("登録番号 —");
  });

  it("支払: 自組織と取引先の登録番号（Payable_shows_company_and_partner_registration）", () => {
    const doc = build({
      side: "payable",
      company: {
        hasInvoiceRegistration: true,
        invoiceRegistrationNumber: "T1234567890123",
        invoiceEffectiveFrom: "2023-10-01",
      },
      partner: {
        hasInvoiceRegistration: true,
        invoiceRegistrationNumber: "T9876543210987",
        invoiceEffectiveFrom: "2024-01-01",
      },
      lines: [line({ date: "2026-08-05" })],
    });
    expect(metaValue(doc, "登録番号")).toBe("T1234567890123");
    expect(doc.partner.registrationLine).toBe("登録番号 T9876543210987");
  });

  it("支払: 取引先の登録が明細の日より後なら「登録番号 —」（Payable_omits_partner_registration_before_effective_date）", () => {
    const doc = build({
      side: "payable",
      partner: {
        hasInvoiceRegistration: true,
        invoiceRegistrationNumber: "T9876543210987",
        invoiceEffectiveFrom: "2026-09-01",
      },
      lines: [line({ date: "2026-08-05" })],
    });
    expect(doc.partner.registrationLine).toBe("登録番号 —");
  });

  it("支払: 取引先の登録番号は明細の一番新しい日で判定する（Payable_shows_partner_registration_when_max_line_date_is_on_or_after_effective_date）", () => {
    const doc = build({
      side: "payable",
      unit: { issueDate: "2026-08-01" },
      partner: {
        hasInvoiceRegistration: true,
        invoiceRegistrationNumber: "T9876543210987",
        invoiceEffectiveFrom: "2026-08-10",
      },
      lines: [line({ date: "2026-08-12" }), line({ date: "2026-08-12" })],
    });
    expect(doc.partner.registrationLine).toBe("登録番号 T9876543210987");
  });

  it("支払: 明細が無ければ取引先の登録番号は発行日で判定する", () => {
    const partner = {
      hasInvoiceRegistration: true,
      invoiceRegistrationNumber: "T9876543210987",
      invoiceEffectiveFrom: "2026-08-10",
    };
    expect(build({ side: "payable", unit: { issueDate: "2026-08-10" }, partner }).partner.registrationLine).toBe(
      "登録番号 T9876543210987",
    );
    expect(build({ side: "payable", unit: { issueDate: "2026-08-09" }, partner }).partner.registrationLine).toBe(
      "登録番号 —",
    );
  });

  it("請求は取引先の登録番号の行を出さない", () => {
    const doc = build({ partner: { hasInvoiceRegistration: true, invoiceRegistrationNumber: "T9876543210987" } });
    expect(doc.partner.registrationLine).toBeNull();
  });
});

describe("振込先", () => {
  it("口座の行は種別に「口座」を付け、名義は次の行（Bank_concatenates_type_and_kouza_and_puts_holder_on_next_line）", () => {
    const doc = build(minimal(0, { company: fullCompany }));
    expect(doc.bank).toEqual({
      account: { line: "鹿児島銀行 本店 普通口座 1234567", holder: "ノウジョウテスト" },
      dueDate: "2026年9月5日",
      note: "振込手数料は貴社のご負担にてお願いいたします。",
    });
  });

  it("請求書は振込期日を出す（Invoice_html_includes_transfer_due_date）", () => {
    expect(build(minimal(0)).bank?.dueDate).toBe("2026年9月5日");
  });

  it("支払明細書は振込期日を出さない（Payment_statement_html_omits_transfer_due_date）", () => {
    expect(build({ side: "payable", unit: { transferDueDate: "2026-09-05" } }).bank).toBeNull();
  });

  it("口座が無い請求は振込期日だけ（口座の行と手数料の文なし）", () => {
    expect(build({ unit: { transferDueDate: null } }).bank).toEqual({ account: null, dueDate: "—", note: null });
  });
});

describe("繰越と相殺", () => {
  it("繰越が 0 でないときだけ前回の欄（Carryover_block_appears_only_when_amount_is_not_zero）", () => {
    const doc = build(
      minimal(50000, { carryoverSource: { previousSettlementAmount: 80000, previousCashAmount: 30000 } }),
    );
    expect(doc.previous?.rows).toEqual([
      { label: "前回請求金額（税込）", value: "¥80,000" },
      { label: "入金額", value: "¥30,000" },
      { label: "繰越金額", value: "¥50,000" },
    ]);
  });

  it("支払の前回の欄は「前回支払金額（税込）」「出金額」", () => {
    const doc = build({ side: "payable", amounts: { carryoverAmount: -100 } });
    expect(doc.previous?.rows.map((r) => r.label)).toEqual(["前回支払金額（税込）", "出金額", "繰越金額"]);
    expect(doc.previous?.rows[2].value).toBe("¥-100");
  });

  it("繰越は符号つき、相殺は −（Offset_table_contains_signed_carryover_and_negative_offset）", () => {
    const doc = build({ amounts: { carryoverAmount: -12000, offsetAmount: 30000, targetAmount: 58000 } });
    expect(doc.offsetTotals).toEqual([
      { label: "繰越金額", value: "-¥12,000" },
      { label: "相殺金額", value: "-¥30,000" },
      { label: "請求額", value: "¥58,000", final: true },
    ]);
    expect(build({ amounts: { carryoverAmount: 5000 } }).offsetTotals?.[0].value).toBe("+¥5,000");
  });

  it("あるものの行だけと請求額（Offset_table_shows_only_existing_rows_and_net_amount）", () => {
    const carryOnly = build({ amounts: { carryoverAmount: 5000, targetAmount: 105000 } });
    expect(carryOnly.offsetTotals?.map((r) => r.label)).toEqual(["繰越金額", "請求額"]);
    const offsetOnly = build({ amounts: { offsetAmount: 3000, targetAmount: 97000 } });
    expect(offsetOnly.offsetTotals?.map((r) => r.label)).toEqual(["相殺金額", "請求額"]);
  });

  it("入金繰越額は − で、金額の欄と請求額から引く（Offset_table_shows_cash_carryover_rows_as_negative_values）", () => {
    const doc = build({
      amounts: { offsetAmount: 3000, targetAmount: 97000 },
      cashCarryover: { receipt: 1200, disbursement: 0 },
    });
    expect(doc.offsetTotals).toEqual([
      { label: "相殺金額", value: "-¥3,000" },
      { label: "入金繰越額", value: "-¥1,200" },
      { label: "請求額", value: "¥95,800", final: true },
    ]);
    expect(doc.amount.value).toBe("¥95,800");
  });

  it("支払繰越額だけでも相殺の表を出し、支払額で締める", () => {
    const doc = build({ side: "payable", cashCarryover: { receipt: 0, disbursement: 500 } });
    expect(doc.offsetTotals).toEqual([
      { label: "支払繰越額", value: "-¥500" },
      { label: "支払額", value: "¥99,500", final: true },
    ]);
  });
});

describe("明細表", () => {
  it("支払で納品日があれば納品日の列（Payable_html_includes_delivery_column_only_when_flagged）", () => {
    const withColumn = build({
      side: "payable",
      lines: [
        line({ date: "2026-08-05", deliveryDate: "2026-08-08", name: "紅はるか" }),
        line({ date: "2026-08-06", name: "調整なし" }),
      ],
    });
    expect(keys(withColumn)).toEqual([
      "date",
      "deliveryDate",
      "name",
      "quantity",
      "unit",
      "unitPrice",
      "taxRate",
      "amount",
      "remarks",
    ]);
    expect(labels(withColumn)[1]).toBe("納品日");
    expect(withColumn.tables[0].rows.map((r) => r.deliveryDate)).toEqual(["2026/08/08", "—"]);

    const withoutColumn = build({ side: "payable", lines: [line({ date: "2026-08-05" })] });
    expect(keys(withoutColumn)).not.toContain("deliveryDate");
    expect(keys(withoutColumn)).not.toContain("supplier");
  });

  it("請求は納品日があっても納品日の列を出さない（Receivable_never_includes_delivery_date_column）", () => {
    const doc = build({ lines: [line({ deliveryDate: "2026-08-08" })] });
    expect(keys(doc)).not.toContain("deliveryDate");
  });

  it("明細の備考は付帯の数量と単位（名前は出さない）とメモ（Line_remarks_in_html_omit_auxiliary_names）", () => {
    const doc = build({ ...minimal(0), ...withLine("", "メモ") });
    expect(doc.tables[0].rows[0].remarks).toBe("12枚\n80個\nメモ");
  });

  it("請求は仕入先の列（空は —）、支払は列なし。軽減税率の列は無い（Items_have_supplier_column_hyphen_when_hidden_and_no_reduced_rate_column）", () => {
    const hidden = build({ side: "payable", ...withLine("仕入先A") });
    expect(labels(hidden)).not.toContain("仕入先");
    expect(JSON.stringify(hidden.tables)).not.toContain("仕入先A");
    expect(labels(hidden).some((l) => l.startsWith("軽減税率"))).toBe(false);

    const shown = build(withLine(""));
    expect(labels(shown)[1]).toBe("仕入先");
    expect(shown.tables[0].rows[0].supplier).toBe("—");
    expect(build(withLine("仕入先A")).tables[0].rows[0].supplier).toBe("仕入先A");
  });

  it("列の見出しと税ごと計算の見出し（Headers_are_centered_and_amount_value_is_right_aligned の値）", () => {
    const doc = build({ ...minimal(0), lines: [line()] });
    expect(labels(doc)).toEqual([
      "日付",
      "仕入先",
      "内容",
      "数量",
      "単位",
      "単価（税抜）",
      "税率",
      "金額（税抜）",
      "備考",
    ]);
    expect(build(minimal(0)).tax.headers).toEqual(["税率区分", "金額（税込）", "消費税"]);
    expect(doc.bank?.dueDate).toBe("2026年9月5日");
  });

  it("明細のメモ・付帯・伝票のヘッダメモ・軽減税率（Line_memo_and_auxiliaries_are_in_line_remarks_column）", () => {
    const doc = build({
      ...minimal(0, { unit: { memo: "請求メモです" } }),
      ...withLine("仕入先A", "明細メモ", "販売ヘッダ"),
    });
    expect(labels(doc).at(-2)).toBe("金額（税抜）");
    expect(labels(doc).at(-1)).toBe("備考");
    const row = doc.tables[0].rows[0];
    expect(row).toEqual({
      date: "2026/08/10",
      supplier: "仕入先A",
      name: "紅はるか：2L※",
      quantity: "10",
      unit: "kg",
      unitPrice: "150",
      taxRate: "8%",
      amount: "1,500",
      remarks: "12枚\n80個\n明細メモ",
    });
    expect(doc.remarks).toBe("S-202608-001：販売ヘッダ\n請求メモです");
    expect(doc.reducedNote).toBe("※は軽減税率（8%）対象");
    expect(doc.tax).toEqual({
      headers: ["税率区分", "金額（税抜）", "消費税"],
      rows: [{ label: "8%対象", base: "¥1,500", tax: "¥120" }],
    });
  });

  it("8% の行が無ければ軽減税率の注記なし", () => {
    expect(build({ lines: [line()] }).reducedNote).toBeNull();
  });

  it("未確定の行は金額「未確定」・単価「—」", () => {
    const doc = build({ lines: [line({ amountUnconfirmed: true, unitPrice: "150.0000" })] });
    expect(doc.tables[0].rows[0]).toMatchObject({ unitPrice: "—", amount: "未確定" });
  });

  it("単価は紙（SettlementPrintLayout.ItemCells）のとおり丸めず・カンマなしで末尾の 0 を落とす。金額は N0", () => {
    const doc = build({
      lines: [
        line({ unitPrice: "1500.0000", amountExcludingTax: 1500000 }),
        line({ unitPrice: "1234.5000", amountExcludingTax: 12345 }),
        line({ unitPrice: "0.0000", amountExcludingTax: 0 }),
        line({ kind: "merge", unitPrice: "167.0000", amountExcludingTax: 501 }),
        line({ unitPrice: "12.3456" }),
      ],
    });
    expect(doc.tables[0].rows.map((r) => [r.unitPrice, r.amount])).toEqual([
      ["1500", "1,500,000"],
      ["1234.5", "12,345"],
      ["0", "0"],
      ["167", "501"],
      ["12.3456", "100"],
    ]);
  });

  it("日付の無い行は —", () => {
    expect(build({ lines: [line({ date: null })] }).tables[0].rows[0].date).toBe("—");
  });

  it("調整行は表の末尾で、符号の名前を付ける", () => {
    const doc = build({
      lines: [line({ name: "A" })],
      adjustments: [line({ kind: "adjustment", name: "値引", signLabel: "－", documentNumber: null })],
    });
    expect(doc.tables).toHaveLength(1);
    expect(doc.tables[0].rows.map((r) => r.name)).toEqual(["A", "－ 値引"]);
  });

  it("外税だけなら小見出しなし・税抜の見出し（Html_exclusive_only_item_table_omits_section_title）", () => {
    const doc = build({ lines: [line({ unitPriceTaxMode: "exclusive" })] });
    expect(doc.tables).toHaveLength(1);
    expect(doc.tables[0].title).toBeNull();
    expect(labels(doc)).toContain("単価（税抜）");
    expect(labels(doc)).toContain("金額（税抜）");
    expect(labels(doc)).not.toContain("単価（税込）");
  });

  it("内税だけなら小見出しなし・税込の見出し（Html_inclusive_only_item_table_uses_inclusive_headers）", () => {
    const doc = build({ lines: [line({ unitPriceTaxMode: "inclusive" })] });
    expect(doc.tables).toHaveLength(1);
    expect(doc.tables[0].title).toBeNull();
    expect(labels(doc)).toContain("単価（税込）");
    expect(labels(doc)).toContain("金額（税込）");
    expect(labels(doc)).not.toContain("単価（税抜）");
  });

  it("外税と内税があれば外税 → 内税の 2 つの表に小見出し（Html_mixed_item_tables_show_exclusive_and_inclusive_section_titles）", () => {
    const doc = build({
      lines: [
        line({ name: "内税", unitPriceTaxMode: "inclusive" }),
        line({ name: "外税", unitPriceTaxMode: "exclusive" }),
      ],
    });
    expect(doc.tables.map((t) => t.title)).toEqual(["外税", "内税"]);
    expect(doc.tables[0].rows.map((r) => r.name)).toEqual(["外税"]);
    expect(labels(doc, 0)).toEqual(expect.arrayContaining(["単価（税抜）", "金額（税抜）"]));
    expect(labels(doc, 1)).toEqual(expect.arrayContaining(["単価（税込）", "金額（税込）"]));
  });

  it("調整行の単価税区分でも表を分ける", () => {
    const doc = build({
      lines: [line({ unitPriceTaxMode: "exclusive" })],
      adjustments: [line({ kind: "adjustment", name: "値引", unitPriceTaxMode: "inclusive" })],
    });
    expect(doc.tables.map((t) => t.title)).toEqual(["外税", "内税"]);
  });

  it("マージの行は 1 行で出し、nested は出さない（Review Focus 1）", () => {
    const doc = build({
      lines: [
        line({ kind: "merge", name: "紅はるか", quantity: "20", amountExcludingTax: 3000 }),
        line({ kind: "nested", name: "内訳A" }),
        line({ kind: "nested", name: "内訳B", taxRatePercent: "8" }),
      ],
    });
    expect(doc.tables[0].rows.map((r) => r.name)).toEqual(["紅はるか"]);
    expect(doc.reducedNote).toBeNull();
  });

  it("明細が 1 行も無ければ「対象取引の明細はありません。」と税ごと計算は空（Review Focus 3）", () => {
    const doc = build();
    expect(doc.tables).toEqual([]);
    expect(doc.emptyItems?.message).toBe("対象取引の明細はありません。");
    expect(doc.emptyItems?.columns.map((c) => c.label)).toEqual([
      "日付",
      "仕入先",
      "内容",
      "数量",
      "単位",
      "単価（税抜）",
      "税率",
      "金額（税抜）",
      "備考",
    ]);
    expect(doc.tax.rows).toEqual([]);
    expect(build({ lines: [line()] }).emptyItems).toBeNull();
  });

  it("調整行だけの請求は表を出し、明細なしの文は出さない（Review Focus 3）", () => {
    const doc = build({ adjustments: [line({ kind: "adjustment", name: "値引" })] });
    expect(doc.tables).toHaveLength(1);
    expect(doc.emptyItems).toBeNull();
  });
});

describe("税ごと計算と合計", () => {
  const bucket = { taxCategoryId: ID, name: "軽減", ratePercent: "8" } as const;

  it("外税だけなら税抜の金額（Html_exclusive_only_shows_tax_excluded_column）", () => {
    const doc = build({
      lines: [line({ unitPriceTaxMode: "exclusive", taxRatePercent: "8" })],
      taxBuckets: [{ ...bucket, taxExcluded: 1500, taxIncluded: 1620, taxAmount: 120 }],
    });
    expect(doc.tax.headers[1]).toBe("金額（税抜）");
    expect(doc.tax.rows[0].base).toBe("¥1,500");
  });

  it("内税だけなら税込の金額（Html_inclusive_only_shows_tax_included_column）", () => {
    const doc = build({
      lines: [line({ unitPriceTaxMode: "inclusive", taxRatePercent: "8" })],
      taxBuckets: [{ ...bucket, taxExcluded: 1500, taxIncluded: 1620, taxAmount: 120 }],
    });
    expect(doc.tax.headers[1]).toBe("金額（税込）");
    expect(doc.tax.rows[0].base).toBe("¥1,620");
  });

  it("混在なら税込の金額（Html_mixed_shows_tax_included_column）", () => {
    const doc = build({
      lines: [line({ unitPriceTaxMode: "exclusive" }), line({ unitPriceTaxMode: "inclusive" })],
      taxBuckets: [{ ...bucket, taxExcluded: 2000, taxIncluded: 2200, taxAmount: 200 }],
    });
    expect(doc.tax.headers[1]).toBe("金額（税込）");
    expect(doc.tax.rows[0].base).toBe("¥2,200");
  });

  it("明細は外税・調整は内税なら混在（調整行の区分も見る）", () => {
    const doc = build({
      lines: [line({ unitPriceTaxMode: "exclusive" })],
      adjustments: [line({ kind: "adjustment", unitPriceTaxMode: "inclusive" })],
    });
    expect(doc.tax.headers[1]).toBe("金額（税込）");
  });

  it("税バケットは税率の降順 → 名称の序数順", () => {
    const b = (name: string, ratePercent: string, taxAmount: number) => ({
      taxCategoryId: ID,
      name,
      ratePercent,
      taxExcluded: 0,
      taxAmount,
      taxIncluded: 0,
    });
    const doc = build({
      taxBuckets: [
        b("軽減", "8", 3),
        b("標準b", "10", 2),
        b("非課税", "0", 4),
        b("標準B", "10", 1),
        b("標準", "10.0", 5),
      ],
    });
    // 序数順: "標準" < "標準B" < "標準b"。10 と 10.0 は同じ率
    expect(doc.tax.rows.map((r) => [r.label, r.tax])).toEqual([
      ["10%対象", "¥5"],
      ["10%対象", "¥1"],
      ["10%対象", "¥2"],
      ["8%対象", "¥3"],
      ["0%対象", "¥4"],
    ]);
  });

  it("小計 = 伝票 + 調整、消費税、合計 = 清算額（版の金額をそのまま）", () => {
    const doc = build({
      amounts: { documentsTotal: 1500, adjustmentsTotal: -100, taxTotal: 112, clearingAmount: 1512 },
    });
    expect(doc.totals).toEqual([
      { label: "小計", value: "¥1,400" },
      { label: "消費税", value: "¥112" },
      { label: "合計", value: "¥1,512", final: true },
    ]);
  });

  it("要清算でも版の金額で印刷する（Needs_settlement_still_prints_current_amounts）", () => {
    const doc = build({ amounts: { documentsTotal: 1500, taxTotal: 150, clearingAmount: 1650, targetAmount: 1650 } });
    expect(doc.totals.at(-1)?.value).toBe("¥1,650");
    expect(doc.amount.value).toBe("¥1,650");
  });
});

describe("備考", () => {
  it("空でも欄は出す。メモがあれば入る（Remarks_are_always_full_width_below_totals の値）", () => {
    expect(build(minimal(0)).remarks).toBe("");
    expect(build(minimal(0, { unit: { memo: "請求メモです" } })).remarks).toBe("請求メモです");
  });

  it("伝票のヘッダメモ → メモ → 相殺の文。内部メモは出さない（Receivable_snapshot_excludes_internal_memo_and_includes_company_bank）", () => {
    const doc = build({
      company: fullCompany,
      unit: { memo: "請求メモ" },
      internalMemo: "社内メモは出さない",
      documents: [
        {
          documentNumber: "S-202608-001",
          date: "2026-08-10",
          amountExcludingTax: 1500,
          amountUnconfirmed: false,
          memo: "販売ヘッダメモ",
        },
      ],
      lines: [
        line({
          memo: "公開メモ",
          taxRatePercent: "8",
          auxiliaries: [
            { name: "パレット", quantity: "12", unitName: "枚" },
            { name: "箱", quantity: "80", unitName: "個" },
            { name: "空", quantity: "0", unitName: "枚" },
          ],
        }),
      ],
      offsetCounterpartNumbers: ["PAY-202608-002", "PAY-202608-001"],
    });
    expect(doc.title).toBe("請求書");
    expect(metaValue(doc, "登録番号")).toBe("T1234567890123");
    expect(doc.bank?.account?.line).toBe("鹿児島銀行 本店 普通口座 1234567");
    expect(keys(doc)).toContain("supplier");
    expect(doc.tables[0].rows[0].remarks).toBe("12枚\n80個\n公開メモ");
    expect(doc.remarks).toBe(
      "S-202608-001：販売ヘッダメモ\n請求メモ\n支払明細書 PAY-202608-002、PAY-202608-001 と相殺しています。",
    );
    expect(JSON.stringify(doc)).not.toContain("社内");
  });
});

describe("印鑑（SettlementPrintSealTests）", () => {
  const seals = {
    roundSealPath: "seal/company.png",
    roundSealSizeMm: "24",
    squareSealPath: "seal/company-square.png",
    squareSealSizeMm: "22",
  };

  it.each(["receivable", "payable"] as const)(
    "丸印は請求・支払の両方に出す（Round_seal_is_carried_to_both_document_kinds %s）",
    (side) => {
      const doc = build({ side, unit: { sealChoice: "round" }, company: seals });
      expect(doc.company.seal).toEqual({ path: "seal/company.png", sizeMm: 24 });
    },
  );

  it("角印を選べば角印（Square_seal_is_selected_when_unit_chooses_square）", () => {
    expect(build({ unit: { sealChoice: "square" }, company: seals }).company.seal).toEqual({
      path: "seal/company-square.png",
      sizeMm: 22,
    });
  });

  it("なしを選べば出さない（No_seal_when_unit_chooses_none）", () => {
    expect(build({ unit: { sealChoice: "none" }, company: seals }).company.seal).toBeNull();
  });

  it("選んだ種類の画像が無ければ出さない（No_seal_when_chosen_kind_is_not_registered）", () => {
    const doc = build({
      unit: { sealChoice: "square" },
      company: { roundSealPath: "seal/company.png", roundSealSizeMm: "24" },
    });
    expect(doc.company.seal).toBeNull();
  });

  it("大きさが未設定なら既定 20（Seal_size_falls_back_to_default_when_unset）", () => {
    const doc = build({ unit: { sealChoice: "round" }, company: { roundSealPath: "seal/company.png" } });
    expect(doc.company.seal?.sizeMm).toBe(20);
  });

  it("大きさは範囲に丸める（Seal_size_is_clamped_to_allowed_range）", () => {
    const doc = build({
      unit: { sealChoice: "round" },
      company: { roundSealPath: "seal/company.png", roundSealSizeMm: "999" },
    });
    expect(doc.company.seal?.sizeMm).toBe(40);
  });

  it("パスが無ければ出さない（No_seal_when_path_is_not_registered）", () => {
    const doc = build({ unit: { sealChoice: "round" }, company: { roundSealPath: null, roundSealSizeMm: "20" } });
    expect(doc.company.seal).toBeNull();
  });

  it("normalizeSealSizeMm: 既定 20・10〜40 に丸める", () => {
    expect(normalizeSealSizeMm(null)).toBe(20);
    expect(normalizeSealSizeMm("abc")).toBe(20);
    expect(normalizeSealSizeMm("5")).toBe(10);
    expect(normalizeSealSizeMm("10")).toBe(10);
    expect(normalizeSealSizeMm("40")).toBe(40);
    expect(normalizeSealSizeMm("41")).toBe(40);
    expect(normalizeSealSizeMm("24")).toBe(24);
  });
});
