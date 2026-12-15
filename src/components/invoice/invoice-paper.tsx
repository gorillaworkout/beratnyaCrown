import { formatDateId, formatRupiah, invoiceTotals, lineTotal, terbilang, type Invoice, type InvoiceSettings } from "@/lib/invoice";

// Lembar invoice putih (A4). Dipakai untuk preview di layar dan untuk Cetak / PDF.
export function InvoicePaper({ invoice, settings }: { invoice: Invoice; settings: InvoiceSettings }) {
  const totals = invoiceTotals(invoice);
  const paidOff = totals.total > 0 && totals.paid >= totals.total;

  return (
    <div className="invoice-paper relative mx-auto w-full max-w-[210mm] bg-white p-6 text-[13px] leading-relaxed text-slate-800 shadow-xl sm:p-10 print:max-w-none print:p-0 print:shadow-none">
      {invoice.cancelled && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
          <span className="-rotate-12 rounded-lg border-4 border-rose-500/60 px-6 py-2 text-5xl font-black tracking-widest text-rose-500/60">DIBATALKAN</span>
        </div>
      )}
      {!invoice.cancelled && paidOff && (
        <div className="pointer-events-none absolute right-8 top-40 -rotate-12 rounded-lg border-4 border-emerald-600/60 px-4 py-1 text-3xl font-black tracking-widest text-emerald-600/70">LUNAS</div>
      )}

      <header className="flex flex-col gap-4 border-b-2 border-slate-900 pb-5 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex items-start gap-3">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/logo-crown-new.png" alt="" className="h-14 w-14 object-contain" />
          <div>
            <p className="text-lg font-bold text-slate-900">{settings.orgName}</p>
            {settings.address && <p className="whitespace-pre-line text-xs text-slate-600">{settings.address}</p>}
            <p className="text-xs text-slate-600">{[settings.phone, settings.email].filter(Boolean).join(" · ")}</p>
          </div>
        </div>
        <div className="sm:text-right">
          <p className="text-2xl font-black tracking-wide text-slate-900">INVOICE</p>
          <p className="font-mono text-sm font-semibold">{invoice.number}</p>
        </div>
      </header>

      <section className="mt-5 grid gap-4 sm:grid-cols-2">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">Ditagihkan kepada</p>
          <p className="font-semibold text-slate-900">{invoice.client.name}</p>
          {invoice.client.organization && <p>{invoice.client.organization}</p>}
          {invoice.client.address && <p className="whitespace-pre-line text-slate-600">{invoice.client.address}</p>}
          <p className="text-slate-600">{[invoice.client.phone, invoice.client.email].filter(Boolean).join(" · ")}</p>
        </div>
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 sm:justify-self-end">
          <dt className="text-slate-500">Tanggal</dt>
          <dd className="font-medium">{formatDateId(invoice.issueDate)}</dd>
          <dt className="text-slate-500">Jatuh tempo</dt>
          <dd className="font-medium">{formatDateId(invoice.dueDate)}</dd>
        </dl>
      </section>

      <div className="mt-6 overflow-x-auto">
        <table className="w-full min-w-[480px] border-collapse">
          <thead>
            <tr className="bg-slate-900 text-left text-[11px] uppercase tracking-wider text-white print:bg-slate-900">
              <th className="w-8 px-2 py-2">No</th>
              <th className="px-2 py-2">Deskripsi</th>
              <th className="px-2 py-2 text-right">Qty</th>
              <th className="px-2 py-2 text-right">Harga</th>
              <th className="px-2 py-2 text-right">Jumlah</th>
            </tr>
          </thead>
          <tbody>
            {invoice.items.map((item, i) => (
              <tr key={i} className="border-b border-slate-200 align-top">
                <td className="px-2 py-2 text-slate-500">{i + 1}</td>
                <td className="whitespace-pre-line px-2 py-2">{item.description}</td>
                <td className="px-2 py-2 text-right">{item.qty.toLocaleString("id-ID")}</td>
                <td className="whitespace-nowrap px-2 py-2 text-right">{formatRupiah(item.unitPrice)}</td>
                <td className="whitespace-nowrap px-2 py-2 text-right font-medium">{formatRupiah(lineTotal(item))}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <section className="mt-4 flex justify-end">
        <dl className="grid w-full max-w-xs grid-cols-[1fr_auto] gap-x-6 gap-y-1">
          <dt className="text-slate-500">Subtotal</dt>
          <dd className="text-right">{formatRupiah(totals.subtotal)}</dd>
          {totals.discount > 0 && (
            <>
              <dt className="text-slate-500">Diskon</dt>
              <dd className="text-right">-{formatRupiah(totals.discount)}</dd>
            </>
          )}
          <dt className="border-t border-slate-900 pt-1 font-bold text-slate-900">Total</dt>
          <dd className="border-t border-slate-900 pt-1 text-right font-bold text-slate-900">{formatRupiah(totals.total)}</dd>
          {totals.paid > 0 && (
            <>
              <dt className="text-slate-500">Sudah dibayar</dt>
              <dd className="text-right">-{formatRupiah(totals.paid)}</dd>
              <dt className="font-semibold">Sisa tagihan</dt>
              <dd className="text-right font-semibold">{formatRupiah(totals.remaining)}</dd>
            </>
          )}
        </dl>
      </section>
      <p className="mt-2 text-right text-xs italic text-slate-600">Terbilang: {terbilang(totals.total)}</p>

      {invoice.payments.length > 0 && (
        <section className="mt-5">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">Riwayat pembayaran</p>
          <ul className="mt-1 space-y-0.5 text-xs">
            {invoice.payments.map((p) => (
              <li key={p.id} className="flex justify-between gap-4">
                <span>{formatDateId(p.date)}{p.note ? ` · ${p.note}` : ""}</span>
                <span>{formatRupiah(p.amount)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="mt-6 grid gap-6 sm:grid-cols-[1fr_auto] print:grid-cols-[1fr_auto]">
        <div className="space-y-3">
          <div className="rounded-lg border border-slate-300 p-3">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">Pembayaran via transfer</p>
            <p className="font-semibold text-slate-900">{invoice.account.bank}</p>
            <p className="font-mono text-base font-bold tracking-wide text-slate-900">{invoice.account.number}</p>
            <p>a.n. {invoice.account.holder}</p>
          </div>
          {invoice.notes && (
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">Catatan</p>
              <p className="whitespace-pre-line text-xs text-slate-700">{invoice.notes}</p>
            </div>
          )}
        </div>
        {settings.signerName && (
          <div className="text-center sm:min-w-[180px]">
            <p className="text-xs text-slate-500">Hormat kami,</p>
            <div className="h-20" />
            <p className="border-t border-slate-400 pt-1 font-semibold">{settings.signerName}</p>
            {settings.signerTitle && <p className="text-xs text-slate-500">{settings.signerTitle}</p>}
          </div>
        )}
      </section>
    </div>
  );
}
