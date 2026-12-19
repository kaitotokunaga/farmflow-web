// 責務: E2E の後片付け。E2E が作ったデータ（名前が `E2E` で始まる・端数処理の世代・単価の改定は 2099 年以降・E2E の仕入先の仕入・E2E の品目の収穫・E2E の区分の下書き・E2E の取引先・区分・品目の受注・E2E の取引先と品目の販売・E2E の取引先の入出金と充当・相殺・繰越・請求／支払・E2E の規格と仕入先の在庫の調整）を開発用 DB から消す（ADR 012 / F-021）
// 向け先は preview と同じ Hyperdrive の手元の接続。手元（localhost）の、旧データ（postgres）でない DB だけに流す
import postgres from "postgres";

const URL_ENV = "CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE";

export default async function globalTeardown() {
  const url = process.env[URL_ENV];
  if (!url) return;
  const { hostname, pathname } = new URL(url);
  if (!["localhost", "127.0.0.1"].includes(hostname) || pathname === "/postgres") {
    console.warn(`E2E の後片付けを飛ばした（${URL_ENV} が手元の開発用 DB ではない）`);
    return;
  }
  const sql = postgres(url, { max: 1, onnotice: () => {} });
  try {
    await sql.begin(async (tx) => {
      // 組織情報の行が E2E のものなら消し、自社取引先を行が無いときの形に戻す
      await tx`with d as (delete from company_profile where organization_name like 'E2E%' returning 1)
        update partners set name = '自社', postal_code = null, address = null, phone = null
        where is_system_company and exists (select 1 from d)`;
      const categories = tx`select id from item_categories where name like 'E2E%'`;
      const items = tx`select id from items where name like 'E2E%' or category_id in (${categories})`;
      // E2E の仕入先の仕入（明細・付帯は連鎖で消える）。版の表は追記だけ（guard_append_only が削除を拒む）なので、
      // このトランザクションの中で版を消す間だけそのトリガーを外す（表の持ち主で足りる。superuser は要らない）
      // 収穫は仕入先が自社なので、E2E の品目の明細を持つ伝票も消す
      const purchases = tx`select id from purchase_documents where partner_id in (select id from partners where name like 'E2E%')
        or id in (select document_id from purchase_lines where spec_id in (select id from specs where item_id in (${items})))`;
      // 下書きは区分・仕入先・品目・仕上げ先の仕入を指すので先に消す
      await tx`delete from purchase_drafts where category_id in (${categories}) or item_id in (${items})
        or partner_id in (select id from partners where name like 'E2E%') or completed_purchase_id in (${purchases})`;
      // 販売（明細・付帯・紐づけは連鎖で消える）。画面で作った販売は版を持つので、仕入と同じく版を消す間だけトリガーを外す
      const sales = tx`select id from sales_documents where customer_id in (select id from partners where name like 'E2E%')
        or id in (select document_id from sales_lines where source_partner_id in (select id from partners where name like 'E2E%')
          or spec_id in (select id from specs where item_id in (${items})))`;
      // 受注は得意先・区分・規格・済みにした販売を指す（どれも restrict）ので、販売・取引先・規格より先に消す
      await tx`delete from sales_orders where category_id in (${categories}) or spec_id in (select id from specs where item_id in (${items}))
        or partner_id in (select id from partners where name like 'E2E%') or completed_sales_document_id in (${sales})`;
      await tx`alter table sales_document_versions disable trigger guard_append_only`;
      await tx`delete from sales_document_versions where document_id in (${sales})`;
      await tx`alter table sales_document_versions enable trigger guard_append_only`;
      await tx`delete from sales_documents where id in (${sales})`;
      await tx`alter table purchase_document_versions disable trigger guard_append_only`;
      await tx`delete from purchase_document_versions where document_id in (${purchases})`;
      await tx`alter table purchase_document_versions enable trigger guard_append_only`;
      await tx`delete from purchase_documents where id in (${purchases})`;
      // 棚卸などの調整（付帯は連鎖で消える）。E2E の規格・仕入先を指すので先に消す
      await tx`delete from inventory_adjustments where spec_id in (select id from specs where item_id in (${items}))
        or partner_id in (select id from partners where name like 'E2E%')`;
      // E2E の取引先の請求／支払（調整行は連鎖で消える。削除したものも行は残るので状態で絞らない）。伝票が指すので伝票の後に消す
      const units = tx`select id from settlement_units where partner_id in (select id from partners where name like 'E2E%')`;
      // 相殺（世代も）・入出金と充当（返金充当も）・繰越。FK が restrict なので請求／支払より先。どれも追記だけの表なので版と同じくトリガーを外す。
      // 外すのはこのトランザクションの中だけで、途中で落ちればロールバックでトリガーも戻る（中止したトランザクションでは finally の enable は流せない）
      const offsetIds = tx`select id from offsets where partner_id in (select id from partners where name like 'E2E%')`;
      const entries = tx`select id from cash_entries where partner_id in (select id from partners where name like 'E2E%')`;
      const appendOnly = [
        "offset_generations",
        "offsets",
        "cash_refund_allocations",
        "cash_allocations",
        "cash_entries",
        "carryovers",
      ];
      for (const t of appendOnly) await tx`alter table ${tx(t)} disable trigger guard_append_only`;
      await tx`delete from offset_generations where offset_id in (${offsetIds})`;
      await tx`delete from offsets where id in (${offsetIds})`;
      await tx`delete from cash_refund_allocations where source_entry_id in (${entries}) or refund_entry_id in (${entries})`;
      await tx`delete from cash_allocations where cash_entry_id in (${entries}) or settlement_unit_id in (${units})`;
      await tx`delete from cash_entries where id in (${entries})`;
      await tx`delete from carryovers where partner_id in (select id from partners where name like 'E2E%')`;
      for (const t of appendOnly) await tx`alter table ${tx(t)} enable trigger guard_append_only`;
      await tx`alter table settlement_unit_versions disable trigger guard_append_only`;
      await tx`delete from settlement_unit_versions where unit_id in (${units})`;
      await tx`alter table settlement_unit_versions enable trigger guard_append_only`;
      await tx`delete from settlement_units where id in (${units})`;
      await tx`delete from partners where name like 'E2E%'`;
      // 単価表の E2E の改定（2099 年以降）と、E2E の規格の単価
      await tx`delete from price_revision_lines where revision_id in (select id from price_revisions where effective_from >= '2099-01-01')
        or spec_id in (select id from specs where item_id in (${items}))`;
      await tx`delete from price_revisions where effective_from >= '2099-01-01'`;
      await tx`delete from specs where item_id in (${items})`;
      await tx`delete from items where id in (${items})`;
      await tx`delete from surcharge_types where item_category_id in (${categories})`;
      await tx`delete from auxiliary_quantity_types where item_category_id in (${categories})`;
      await tx`delete from item_categories where name like 'E2E%'`;
      await tx`delete from consumption_tax_rates where tax_category_id in (select id from tax_categories where name like 'E2E%')`;
      await tx`delete from tax_categories where name like 'E2E%'`;
      await tx`delete from units where name like 'E2E%'`;
      await tx`delete from rounding_rules where effective_from >= '2099-01-01'`;
    });
  } finally {
    await sql.end();
  }
}
