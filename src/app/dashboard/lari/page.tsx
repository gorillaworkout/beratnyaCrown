"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { ChevronLeft, ChevronRight, Footprints, Link2, Unlink } from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import { bearerHeaders } from "@/lib/client-auth";

type Entry = {
  key: string; rank: number; name: string; source: "strava_api" | "manual"; crownAthleteId: string | null;
  distanceM: number; runs: number; longestM: number; elevationM: number; avgPaceSPerKm: number | null;
};
type Weekly = { week: string; weekEnd: string; timezone: string; entries: Entry[]; connectedCount: number; manualSavedAt: string | null; finalizedAt: string | null; stravaConfigured: boolean };
type Me = { configured: boolean; isAdmin: boolean; connection: { displayName: string; shareConsent: boolean } | null };
type PreviewRow = { rank: number; name: string; distanceM: number; runs: number; longestM: number; avgPaceSPerKm: number | null; elevationM: number; crownAthleteId: string | null; crownName: string | null };

const km = (m: number) => `${(m / 1000).toLocaleString("id-ID", { maximumFractionDigits: 1, minimumFractionDigits: 1 })} km`;
const pace = (s: number | null) => (s === null ? "—" : `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, "0")} /km`);
const shift = (date: string, days: number) => {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
};
const fmtDate = (date: string) => new Date(`${date}T00:00:00Z`).toLocaleDateString("id-ID", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const STATUS: Record<string, string> = {
  connected: "Strava berhasil terhubung.", denied: "Kamu membatalkan izin Strava.", scope: "Izin 'lihat aktivitas' wajib dicentang di Strava.",
  invalid: "Link Strava kedaluwarsa, coba lagi.", error: "Gagal menghubungkan Strava, coba lagi.", not_configured: "Strava belum dikonfigurasi admin.",
};

export default function LariPage() {
  const { user } = useAuth();
  const [week, setWeek] = useState<string | null>(null);
  const [data, setData] = useState<Weekly | null>(null);
  const [me, setMe] = useState<Me | null>(null);
  const [consent, setConsent] = useState(false);
  const [msg, setMsg] = useState<string>("");
  const [busy, setBusy] = useState(false);
  const [paste, setPaste] = useState("");
  const [pasteWeek, setPasteWeek] = useState("");
  const [preview, setPreview] = useState<PreviewRow[] | null>(null);
  const [skipped, setSkipped] = useState<string[]>([]);

  useEffect(() => {
    const s = new URLSearchParams(window.location.search).get("strava");
    if (s && STATUS[s]) setMsg(STATUS[s]);
  }, []);

  const load = useCallback(async () => {
    if (!user) return;
    const headers = await bearerHeaders(user);
    const [w, m] = await Promise.all([
      fetch(`/api/strava/weekly${week ? `?week=${week}` : ""}`, { headers }).then((r) => r.json()),
      fetch("/api/strava/me", { headers }).then((r) => r.json()),
    ]);
    if (w?.week) { setData(w); if (!week) setWeek(w.week); if (!pasteWeek) setPasteWeek(shift(w.week, -7)); }
    else setMsg(w?.error ?? "Gagal memuat leaderboard.");
    if (m && "configured" in m) setMe(m);
  }, [user, week, pasteWeek]);

  useEffect(() => { load().catch(() => setMsg("Gagal memuat leaderboard.")); }, [load]);

  const call = async (url: string, method: string, body: unknown) => {
    setBusy(true);
    try {
      const res = await fetch(url, { method, headers: await bearerHeaders(user), body: JSON.stringify(body) });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json?.error ?? "Gagal.");
      return json;
    } finally {
      setBusy(false);
    }
  };

  const connect = async () => {
    try { const { url } = await call("/api/strava/connect", "POST", { consent }); window.location.href = url; }
    catch (e) { setMsg(e instanceof Error ? e.message : "Gagal."); }
  };
  const patchMe = async (body: unknown, ok: string) => {
    try { await call("/api/strava/me", "PATCH", body); setMsg(ok); await load(); }
    catch (e) { setMsg(e instanceof Error ? e.message : "Gagal."); }
  };
  const doPreview = async () => {
    try { const r = await call("/api/strava/manual-snapshot", "POST", { text: paste, week: pasteWeek }); setPreview(r.rows); setSkipped(r.skipped ?? []); }
    catch (e) { setMsg(e instanceof Error ? e.message : "Gagal."); }
  };
  const doSave = async () => {
    try {
      const r = await call("/api/strava/manual-snapshot", "POST", { text: paste, week: pasteWeek, save: true });
      setMsg(`Snapshot minggu ${fmtDate(r.week)} tersimpan (${r.saved} pelari).`);
      setPaste(""); setPreview(null); setWeek(r.week);
    } catch (e) { setMsg(e instanceof Error ? e.message : "Gagal."); }
  };

  const totals = useMemo(() => (data?.entries ?? []).reduce((a, e) => a + e.distanceM, 0), [data]);

  return (
    <div className="space-y-6 p-4 md:p-8">
      <div className="flex items-center gap-3">
        <Footprints className="h-6 w-6" />
        <div>
          <h1 className="text-2xl font-bold">Catatan Lari</h1>
          <p className="text-sm text-slate-400">Arsip leaderboard mingguan club Strava (Senin–Minggu, WIB) supaya tidak hilang saat reset.</p>
        </div>
      </div>

      {msg && <div className="rounded-lg border border-white/10 bg-white/5 px-4 py-2 text-sm">{msg}</div>}

      <section className="rounded-xl border border-white/10 bg-black/40 p-4">
        {!me ? <p className="text-sm text-slate-400">Memuat…</p> : !me.configured ? (
          <p className="text-sm text-slate-400">Koneksi Strava belum aktif. Leaderboard tetap terisi dari snapshot yang ditempel admin.</p>
        ) : me.connection ? (
          <div className="flex flex-wrap items-center gap-3 text-sm">
            <span>Terhubung sebagai <b>{me.connection.displayName}</b>.</span>
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={me.connection.shareConsent} disabled={busy}
                onChange={(e) => patchMe({ shareConsent: e.target.checked }, e.target.checked ? "Data lari kamu ditampilkan." : "Data lari kamu disembunyikan.")} />
              Tampilkan data lari saya ke anggota Crown
            </label>
            <button className="ml-auto flex items-center gap-1 rounded-lg border border-white/10 px-3 py-1.5" disabled={busy}
              onClick={() => patchMe({ disconnect: true }, "Strava diputus.")}><Unlink className="h-4 w-4" />Putuskan</button>
          </div>
        ) : (
          <div className="space-y-3 text-sm">
            <label className="flex items-start gap-2">
              <input type="checkbox" className="mt-1" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
              <span>Saya setuju aktivitas lari saya (jarak, waktu, elevasi) disimpan dan ditampilkan ke anggota Crown di halaman ini. Bisa dicabut kapan saja.</span>
            </label>
            <button className="flex items-center gap-2 rounded-lg bg-[#FC4C02] px-4 py-2 font-semibold text-white disabled:opacity-50" disabled={busy || !consent} onClick={connect}>
              <Link2 className="h-4 w-4" />Hubungkan Strava
            </button>
          </div>
        )}
      </section>

      <section className="rounded-xl border border-white/10 bg-black/40 p-4">
        <div className="mb-3 flex items-center gap-2">
          <button aria-label="Minggu sebelumnya" className="rounded-lg border border-white/10 p-1.5" onClick={() => week && setWeek(shift(week, -7))}><ChevronLeft className="h-4 w-4" /></button>
          <div className="text-sm font-semibold">{data ? `${fmtDate(data.week)} – ${fmtDate(data.weekEnd)}` : "…"}</div>
          <button aria-label="Minggu berikutnya" className="rounded-lg border border-white/10 p-1.5" onClick={() => week && setWeek(shift(week, 7))}><ChevronRight className="h-4 w-4" /></button>
          <span className="ml-auto text-xs text-slate-400">{data?.finalizedAt ? "Final" : "Berjalan"} · total {km(totals)}</span>
        </div>
        {data && data.entries.length === 0 ? <p className="text-sm text-slate-400">Belum ada data untuk minggu ini.</p> : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-xs text-slate-400">
                <tr><th className="py-2 pr-2">#</th><th className="pr-2">Pelari</th><th className="pr-2 text-right">Jarak</th><th className="pr-2 text-right">Lari</th><th className="pr-2 text-right">Terjauh</th><th className="pr-2 text-right">Pace</th><th className="pr-2 text-right">Elev.</th><th className="text-right">Sumber</th></tr>
              </thead>
              <tbody>
                {data?.entries.map((e) => (
                  <tr key={e.key} className="border-t border-white/5">
                    <td className="py-2 pr-2">{e.rank}</td><td className="pr-2">{e.name}</td>
                    <td className="pr-2 text-right">{km(e.distanceM)}</td><td className="pr-2 text-right">{e.runs}</td>
                    <td className="pr-2 text-right">{km(e.longestM)}</td><td className="pr-2 text-right">{pace(e.avgPaceSPerKm)}</td>
                    <td className="pr-2 text-right">{Math.round(e.elevationM)} m</td>
                    <td className="text-right"><span className={`rounded px-1.5 py-0.5 text-xs ${e.source === "strava_api" ? "bg-[#FC4C02]/20 text-[#FC4C02]" : "bg-white/10"}`}>{e.source === "strava_api" ? "Strava" : "Manual"}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {me?.isAdmin && (
        <section className="space-y-3 rounded-xl border border-white/10 bg-black/40 p-4">
          <h2 className="font-semibold">Tempel leaderboard Strava (admin)</h2>
          <p className="text-xs text-slate-400">Buka club Strava → Leaderboard → tab &quot;Last Week&quot;, blok tabelnya, salin, lalu tempel di sini. Pelari yang terhubung Strava (dan setuju) otomatis pakai data API.</p>
          <div className="flex items-center gap-2 text-sm">
            <span>Minggu (Senin):</span>
            <input type="date" value={pasteWeek} onChange={(e) => setPasteWeek(e.target.value)} className="rounded-lg border border-white/10 bg-black px-2 py-1" />
          </div>
          <textarea value={paste} onChange={(e) => { setPaste(e.target.value); setPreview(null); }} rows={8} className="w-full rounded-lg border border-white/10 bg-black p-2 font-mono text-xs" placeholder={"1\tBayu D.\t42.5 km\t5\t12.3 km\t5:32 /km\t120 m"} />
          <div className="flex gap-2">
            <button className="rounded-lg border border-white/10 px-3 py-1.5 text-sm" disabled={busy || !paste.trim()} onClick={doPreview}>Cek dulu</button>
            <button className="rounded-lg bg-white px-3 py-1.5 text-sm font-semibold text-black disabled:opacity-50" disabled={busy || !preview?.length} onClick={doSave}>Simpan snapshot</button>
          </div>
          {preview && (
            <div className="text-xs">
              <p className="mb-1">{preview.length} baris terbaca{skipped.length ? `, ${skipped.length} teks dilewati` : ""}.</p>
              <ul className="space-y-0.5">
                {preview.map((r) => (
                  <li key={`${r.rank}-${r.name}`}>{r.rank}. {r.name} — {km(r.distanceM)}, {r.runs}x, terjauh {km(r.longestM)}, {pace(r.avgPaceSPerKm)}, {r.elevationM} m · {r.crownName ? `→ ${r.crownName}` : <span className="text-amber-400">tidak cocok ke atlet (disimpan apa adanya)</span>}</li>
                ))}
              </ul>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
