// 責務: 請求書・支払明細書の紙面（Server Component）。値は PrintDocument の書式済みの文字列をそのまま出し、ここで書式・計算をしない。
//       構成と順は WinUI SettlementPrintHtml.Build、寸法・寄せ・罫線は紙の正 SettlementPrintLayout（XAML）に合わせる。見た目は globals.css の .print-sheet
import type { ReactNode } from "react";

import type { PrintDocument } from "../rules/print-document";

type Images = { logo: string | null; seal: string | null };
type Row = { label: string; value: string; final?: true };

/** 見出しが濃色・値が白の 2 列の積み重ね（XAML KvRow。上下に密着し、外の四隅だけ丸める） */
function KvTable({
  rows,
  wide = false,
  valueRight = false,
}: {
  rows: { label: string; value: ReactNode }[];
  wide?: boolean;
  valueRight?: boolean;
}) {
  return (
    <table className={wide ? "ps-table ps-kv ps-kv--wide" : "ps-table ps-kv"}>
      <tbody>
        {rows.map((r) => (
          <tr key={r.label}>
            <th scope="row">{r.label}</th>
            <td className={valueRight ? "ps-num" : undefined}>{r.value}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** 合計・相殺の表（XAML BuildTotalsGrid。見出し 96・値 92、最後の行の値は太字） */
function TotalsTable({ rows }: { rows: Row[] }) {
  return (
    <table className="ps-table ps-totals">
      <tbody>
        {rows.map((r) => (
          <tr key={r.label}>
            <th scope="row">{r.label}</th>
            <td className={r.final ? "ps-num ps-final" : "ps-num"}>{r.value}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function PrintSheet({ document: doc, images }: { document: PrintDocument; images: Images }) {
  const receivable = doc.side === "receivable";
  const p = doc.partner;
  const c = doc.company;
  const seal = images.seal && c.seal ? { src: images.seal, sizeMm: c.seal.sizeMm } : null;
  return (
    <div className="print-sheet">
      <div id="print-sheet-body" className="ps-body">
        <header className="ps-head">
          <div className="ps-doc-header">
            {/* ロゴは URL があるときだけ。無いときは場所を取らない（XAML でロゴ未登録のとき） */}
            {/* eslint-disable-next-line @next/next/no-img-element -- 帳票の画像は紙に原寸で出す。next/image の最適化は通さない */}
            {images.logo && <img className="ps-logo" src={images.logo} alt="" />}
            <h1 className="ps-title">{doc.title}</h1>
          </div>
          <div className="ps-top">
            <div className="ps-left">
              <div className="ps-partner">
                <div className="ps-partner-name">{p.honorific}</div>
                {p.postal && <div>{p.postal}</div>}
                {p.address && <div>{p.address}</div>}
                {p.tel && <div>{p.tel}</div>}
                {p.registrationLine && <div>{p.registrationLine}</div>}
              </div>
              <div className="ps-lead">
                <p className="ps-intro">{doc.intro}</p>
                {doc.previous && <KvTable rows={doc.previous.rows} wide valueRight />}
                <div className="ps-amount">
                  <div className="ps-amount-label">{doc.amount.label}</div>
                  <div className="ps-amount-value">{doc.amount.value}</div>
                </div>
                {doc.bank && (
                  <>
                    <KvTable
                      rows={[
                        ...(doc.bank.account
                          ? [
                              {
                                label: "振込先",
                                value: (
                                  <>
                                    <div>{doc.bank.account.line}</div>
                                    {doc.bank.account.holder && <div>{doc.bank.account.holder}</div>}
                                  </>
                                ),
                              },
                            ]
                          : []),
                        { label: "振込期日", value: doc.bank.dueDate },
                      ]}
                    />
                    {doc.bank.note && <p className="ps-note">{doc.bank.note}</p>}
                  </>
                )}
              </div>
            </div>
            <div className="ps-right">
              <dl className="ps-meta">
                {doc.meta.map((m) => (
                  <div key={m.label} className="ps-meta-row">
                    <dt>{m.label}</dt>
                    <dd>{m.value}</dd>
                  </div>
                ))}
              </dl>
              <div className="ps-company-row">
                <div className="ps-company">
                  {c.name && <div className="ps-company-name">{c.name}</div>}
                  {c.postal && <div>{c.postal}</div>}
                  {c.address && <div>{c.address}</div>}
                  {c.tel && <div>{c.tel}</div>}
                </div>
                {/* 印鑑は URL があるときだけ描く（XAML で画像が無いときは何も描かない） */}
                {seal && (
                  // eslint-disable-next-line @next/next/no-img-element -- 帳票の画像は紙に原寸で出す。next/image の最適化は通さない
                  <img
                    className="ps-seal"
                    src={seal.src}
                    alt=""
                    style={{ width: `${seal.sizeMm}mm`, height: `${seal.sizeMm}mm` }}
                  />
                )}
              </div>
            </div>
          </div>
        </header>

        {doc.tables.map((t) => (
          <section key={t.columns.map((col) => col.label).join("|")} className="ps-items-section">
            {/* XAML は 1 表のときも高さ 0 の見出しを積む（間隔だけ空く）ので、空の要素で同じ間隔にする */}
            {t.title ? <h2 className="ps-section-title">{t.title}</h2> : <div aria-hidden />}
            <table className={receivable ? "ps-table ps-items ps-items--fit" : "ps-table ps-items"}>
              <thead>
                <tr>
                  {t.columns.map((col) => (
                    <th key={col.key} scope="col" className={`ps-c-${col.key}`}>
                      {col.label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {t.rows.map((r, i) => (
                  <tr key={i}>
                    {t.columns.map((col) => (
                      <td key={col.key} className={`ps-c-${col.key}`}>
                        {r[col.key] ?? ""}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        ))}

        {/* 明細が無いときは見出しの行を出さず、枠と文言だけ（XAML EmptyItemsRow） */}
        {doc.emptyItems && <p className="ps-empty">{doc.emptyItems.message}</p>}
        {doc.reducedNote && <p className="ps-reduced">{doc.reducedNote}</p>}

        <div className="ps-below">
          <table className="ps-table ps-tax">
            <thead>
              <tr>
                {doc.tax.headers.map((h) => (
                  <th key={h} scope="col">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {doc.tax.rows.length === 0 ? (
                // XAML は区分が無いとき「—」と空の 2 セルの行を出す
                <tr>
                  <td>—</td>
                  <td />
                  <td />
                </tr>
              ) : (
                // 同じ税率で名称の違うバケットは label が重なるので順番で
                doc.tax.rows.map((r, i) => (
                  <tr key={i}>
                    <td>{r.label}</td>
                    <td className="ps-num">{r.base}</td>
                    <td className="ps-num">{r.tax}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
          <div className="ps-totals-col">
            <TotalsTable rows={doc.totals} />
            {doc.offsetTotals && doc.offsetTotals.length > 0 && <TotalsTable rows={doc.offsetTotals} />}
          </div>
        </div>

        <section className="ps-memo">
          <h2 className="ps-section-title">備考</h2>
          <div className="ps-memo-body">{doc.remarks}</div>
        </section>
      </div>
    </div>
  );
}
