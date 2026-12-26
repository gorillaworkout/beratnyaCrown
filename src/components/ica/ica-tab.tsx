"use client";

import { useState } from "react";
import { nameLooksDifferent, type IcaRow } from "@/lib/ica";
import { formatDateId } from "@/lib/invoice";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

export type IcaAction = "approve" | "revoke" | "dismiss";
type Filter = "all" | "attention" | "none" | "verified";

const isSuspicious = (r: IcaRow) => r.source === "ica" && r.status === "verified" && nameLooksDifferent(r.icaName, [r.crownName, r.gmailName, r.email]);
const needsAttention = (r: IcaRow) => r.status === "pending" || r.disputedBy.length > 0 || isSuspicious(r);

const STATUS = {
  verified: ["Terverifikasi", "border-success/30 bg-success/10 text-success"],
  pending: ["Menunggu persetujuan", "border-warning/30 bg-warning/10 text-warning"],
  revoked: ["Akses dicabut", "border-ribbon/40 bg-ribbon/10 text-[#F0606E]"],
  none: ["Belum isi ID", "border-border bg-card text-muted-foreground"],
} as const;

export function IcaTab({ rows, error, onAction }: { rows: IcaRow[] | null; error: string; onAction: (uid: string, action: IcaAction) => Promise<void> }) {
  const [filter, setFilter] = useState<Filter>("all");
  const [search, setSearch] = useState("");
  const [busy, setBusy] = useState("");
  const [actionError, setActionError] = useState("");

  if (error) return <p className="rounded-lg border border-ribbon/40 bg-ribbon/10 p-3 text-sm text-[#F0606E]">{error}</p>;
  if (!rows) return <p className="text-sm text-subtle">Memuat...</p>;

  const filters: [Filter, string, (r: IcaRow) => boolean][] = [
    ["all", "Semua", () => true],
    ["attention", "Perlu dicek", needsAttention],
    ["none", "Belum isi", (r) => r.status === "none" || r.status === "revoked"],
    ["verified", "Terverifikasi", (r) => r.status === "verified"],
  ];
  const q = search.trim().toLowerCase();
  const match = filters.find(([key]) => key === filter)![2];
  const shown = rows
    .filter(match)
    .filter((r) => !q || [r.email, r.gmailName, r.crownName, r.icaName, r.claimedName, r.memberCode].some((v) => v.toLowerCase().includes(q)))
    .sort((a, b) => Number(needsAttention(b)) - Number(needsAttention(a)) || (a.icaName || a.crownName || a.claimedName).localeCompare(b.icaName || b.crownName || b.claimedName));

  const act = async (row: IcaRow, action: IcaAction) => {
    if (action === "revoke" && !window.confirm(`Tutup akses ${row.email}? Kas, absensi, dan data lainnya tetap tersimpan.`)) return;
    setBusy(row.uid);
    setActionError("");
    try {
      await onAction(row.uid, action);
    } catch (e) {
      setActionError(e instanceof Error ? e.message : "Gagal memproses.");
    } finally {
      setBusy("");
    }
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        {filters.map(([key, label, test]) => (
          <button key={key} aria-pressed={filter === key} onClick={() => setFilter(key)} className={`rounded-lg border px-3 py-1.5 text-xs font-medium ${filter === key ? "border-primary/50 bg-cyan-500/15 text-primary-hover" : "border-border bg-card text-muted-foreground hover:bg-secondary"}`}>
            {label} ({rows.filter(test).length})
          </button>
        ))}
      </div>
      <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Cari nama, Gmail, atau nomor ID..." className="border-border bg-black/40" />
      {actionError && <p role="alert" className="rounded-lg border border-ribbon/40 bg-ribbon/10 p-3 text-sm text-[#F0606E]">{actionError}</p>}
      {shown.length === 0 && <p className="p-6 text-center text-sm text-subtle">Tidak ada akun di sini.</p>}
      <ul className="space-y-2">
        {shown.map((r) => {
          const [label, style] = STATUS[r.status];
          return (
            <li key={r.uid} className="rounded-xl border border-border bg-card p-3 sm:p-4">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="break-words font-semibold text-foreground">{r.icaName || r.claimedName || r.crownName || r.gmailName || "Tanpa nama"}</p>
                  <p className="break-all text-xs text-muted-foreground">{r.email}</p>
                </div>
                <span className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold ${style}`}>{label}{r.status === "verified" && r.source !== "ica" ? " (manual)" : ""}</span>
              </div>
              <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1 text-xs sm:grid-cols-4">
                {([["Nama di Crown", r.crownName], ["Nama Gmail", r.gmailName], ["ID ICA", r.memberCode], ["Tanggal lahir", r.birthDate && formatDateId(r.birthDate)]] as const).map(([term, value]) => (
                  <div key={term} className="min-w-0"><dt className="text-subtle">{term}</dt><dd className="break-words text-foreground">{value || "-"}</dd></div>
                ))}
              </dl>
              {isSuspicious(r) && <p className="mt-2 text-xs text-warning">Nama ICA tidak mirip dengan nama akunnya. Pastikan ini orangnya.</p>}
              {r.disputedBy.length > 0 && <p className="mt-2 break-words text-xs text-[#F0606E]">Diklaim juga oleh {r.disputedBy.join(", ")} sebagai ID miliknya.</p>}
              <div className="mt-3 flex flex-wrap gap-2">
                {r.status === "pending" && <Button size="sm" disabled={busy === r.uid} onClick={() => void act(r, "approve")} className="bg-primary hover:bg-primary-hover">Setujui</Button>}
                {r.disputedBy.length > 0 && <Button size="sm" variant="outline" disabled={busy === r.uid} onClick={() => void act(r, "dismiss")} className="border-border bg-transparent">Abaikan laporan</Button>}
                {(r.status === "verified" || r.status === "pending") && <Button size="sm" variant="outline" disabled={busy === r.uid} onClick={() => void act(r, "revoke")} className="border-ribbon/40 bg-transparent text-[#F0606E]">{r.status === "pending" ? "Tolak" : "Cabut akses"}</Button>}
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
