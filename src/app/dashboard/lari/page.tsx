"use client";

import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, ChevronLeft, ChevronRight, Footprints, Trophy } from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import { bearerHeaders } from "@/lib/client-auth";
import { shiftWeekKey, weekRange } from "@/lib/strava-week";
import { SeasonTable, type SeasonRow } from "@/components/lari/season-table";

type Entry = { rank: number; name: string; distanceM: number; runs: number; longestM: number; avgPaceSPerKm: number | null; elevationM: number; crownAthleteId: string | null; crownName: string | null };
type Totals = { distanceM: number; runs: number; runners: number };
type WeekSummary = { weekKey: string; weekStart: string; weekEnd: string; totals?: Totals; revision?: number; pastedAt: string | null; pastedBy: string | null };
type ListResp = { weeks: WeekSummary[]; lastWeek: string; status: { week: string; missing: boolean; remind: boolean; daysLeft: number }; isEditor: boolean };
type WeekResp = { exists: boolean; weekKey: string; weekStart?: string; weekEnd?: string; entries?: Entry[]; totals?: Totals; revision?: number; pastedBy?: string | null; pastedAt?: string | null };
type SeasonResp = { startWeek: string; endWeek: string | null; currentWeek: string; rows: SeasonRow[]; totals: Totals; countedWeeks: string[]; missingWeeks: string[]; kejurnas: { week: string; date: string; name: string; daysLeft: number } | null };
type Preview = { weekKey: string; start: string; end: string; entries: Entry[]; totals: Totals; skipped: string[]; exists: boolean; existingRevision: number; athletes: { id: string; name: string }[] };

const km = (m: number) => `${(m / 1000).toLocaleString("id-ID", { maximumFractionDigits: 1, minimumFractionDigits: 1 })} km`;
const pace = (s: number | null) => (s === null ? "—" : `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, "0")} /km`);
const fmt = (date?: string) => (date ? new Date(`${date}T00:00:00Z`).toLocaleDateString("id-ID", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }) : "");
const fmtTime = (iso?: string | null) => (iso ? new Date(iso).toLocaleString("id-ID", { timeZone: "Asia/Jakarta", dateStyle: "medium", timeStyle: "short" }) + " WIB" : "");
const weekLabel = (key: string) => { const r = weekRange(key); return `${key} · ${fmt(r.start)} – ${fmt(r.end)}`; };

function Table({ entries, editable, athletes, overrides, setOverride }: {
  entries: Entry[]; editable?: boolean; athletes?: { id: string; name: string }[];
  overrides?: Record<string, string | null>; setOverride?: (name: string, id: string | null) => void;
}) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead className="text-left text-xs text-slate-400">
          <tr><th className="py-2 pr-2">#</th><th className="pr-2">Pelari</th><th className="pr-2 text-right">Jarak</th><th className="pr-2 text-right">Lari</th><th className="pr-2 text-right">Terjauh</th><th className="pr-2 text-right">Pace</th><th className="pr-2 text-right">Elev.</th><th className="pl-2">Atlet Crown</th></tr>
        </thead>
        <tbody>
          {entries.map((e) => (
            <tr key={`${e.rank}-${e.name}`} className="border-t border-white/5">
              <td className="py-2 pr-2">{e.rank}</td><td className="pr-2">{e.name}</td>
              <td className="pr-2 text-right">{km(e.distanceM)}</td><td className="pr-2 text-right">{e.runs}</td>
              <td className="pr-2 text-right">{km(e.longestM)}</td><td className="pr-2 text-right">{pace(e.avgPaceSPerKm)}</td>
              <td className="pr-2 text-right">{e.elevationM} m</td>
              <td className="pl-2">
                {editable && athletes && setOverride ? (
                  <select className="max-w-[12rem] rounded border border-white/10 bg-black px-1 py-0.5 text-xs"
                    value={(overrides && e.name in overrides ? overrides[e.name] : e.crownAthleteId) ?? ""}
                    onChange={(ev) => setOverride(e.name, ev.target.value || null)}>
                    <option value="">— tidak dicocokkan —</option>
                    {athletes.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                  </select>
                ) : <span className="text-xs text-slate-400">{e.crownName ?? "—"}</span>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default function CatatanLariPage() {
  const { user } = useAuth();
  const [list, setList] = useState<ListResp | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [week, setWeek] = useState<WeekResp | null>(null);
  const [season, setSeason] = useState<SeasonResp | null>(null);
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const [text, setText] = useState("");
  const [pasteWeek, setPasteWeek] = useState("");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [overrides, setOverrides] = useState<Record<string, string | null>>({});

  const api = useCallback(async (url: string, init?: RequestInit) => {
    const res = await fetch(url, { ...init, headers: await bearerHeaders(user) });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(json?.error ?? "Gagal memuat.");
    return json;
  }, [user]);

  const loadList = useCallback(async () => {
    const l: ListResp = await api("/api/strava/weekly");
    setList(l);
    setPasteWeek((w) => w || l.lastWeek);
    setSelected((s) => s ?? l.weeks[0]?.weekKey ?? null);
    setSeason(await api("/api/strava/weekly?view=season"));
  }, [api]);

  useEffect(() => { if (user) loadList().catch((e) => setMsg(e.message)); }, [user, loadList]);
  useEffect(() => {
    if (!user || !selected) return;
    api(`/api/strava/weekly?week=${selected}`).then(setWeek).catch((e) => setMsg(e.message));
  }, [user, selected, api]);

  const runPreview = async (ov = overrides) => {
    setBusy(true);
    try { setPreview(await api("/api/strava/manual-snapshot", { method: "POST", body: JSON.stringify({ text, weekKey: pasteWeek, overrides: ov }) })); }
    catch (e) { setMsg(e instanceof Error ? e.message : "Gagal."); }
    finally { setBusy(false); }
  };
  const save = async () => {
    if (preview?.exists && !confirm(`Minggu ${preview.weekKey} sudah tersimpan (versi ${preview.existingRevision}). Timpa? Versi lama tetap disimpan sebagai riwayat.`)) return;
    setBusy(true);
    try {
      const r = await api("/api/strava/manual-snapshot", { method: "POST", body: JSON.stringify({ text, weekKey: pasteWeek, overrides, save: true }) });
      setMsg(`Tersimpan: ${r.weekKey} (${r.saved} pelari, versi ${r.revision}).`);
      setText(""); setPreview(null); setOverrides({}); setSelected(r.weekKey);
      await loadList();
      setWeek(await api(`/api/strava/weekly?week=${r.weekKey}`));
    } catch (e) { setMsg(e instanceof Error ? e.message : "Gagal."); }
    finally { setBusy(false); }
  };
  const setOverride = (name: string, id: string | null) => {
    const ov = { ...overrides, [name]: id };
    setOverrides(ov);
    runPreview(ov);
  };

  const isEditor = list?.isEditor ?? false;

  return (
    <div className="space-y-6 p-4 md:p-8">
      <div className="flex items-center gap-3">
        <Footprints className="h-6 w-6" />
        <div>
          <h1 className="text-2xl font-bold">Catatan Lari</h1>
          <p className="text-sm text-slate-400">Leaderboard club Strava Crown di-reset tiap Minggu 23:59 WIB. Di sini tiap minggu diarsipkan dan dijumlah sampai Kejurnas.</p>
        </div>
      </div>

      {msg && <div className="rounded-lg border border-white/10 bg-white/5 px-4 py-2 text-sm">{msg}</div>}

      {isEditor && list?.status.missing && (
        <div className="flex items-start gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-sm text-amber-200">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>Leaderboard <b>{weekLabel(list.status.week)}</b> belum disimpan. Tab &quot;Last Week&quot; di Strava hanya ada sampai reset Minggu 23:59 WIB (sisa {list.status.daysLeft} hari).</span>
        </div>
      )}

      <section className="rounded-xl border border-white/10 bg-black/40 p-4">
        <div className="mb-1 flex flex-wrap items-center gap-2">
          <Trophy className="h-5 w-5 text-amber-400" />
          <h2 className="font-semibold">Leaderboard Total</h2>
          {season?.kejurnas && <span className="ml-auto rounded-full border border-violet-500/40 bg-violet-500/10 px-2 py-0.5 text-xs text-violet-200">{season.kejurnas.daysLeft >= 0 ? `${season.kejurnas.daysLeft} hari lagi ke ${season.kejurnas.name}` : `${season.kejurnas.name} selesai`} · {fmt(season.kejurnas.date)}</span>}
        </div>
        {!season ? <p className="text-sm text-slate-400">Memuat…</p> : (
          <>
            <p className="mb-3 text-xs text-slate-400">
              Sejak {weekLabel(season.startWeek)}{season.kejurnas ? ` sampai minggu ${season.kejurnas.name} (${season.kejurnas.week})` : " · tanggal Kejurnas belum diisi di Jadwal, jadi belum ada batas akhir"}.
              {" "}{season.countedWeeks.length} minggu terhitung · {season.totals.runners} pelari · total {km(season.totals.distanceM)} · {season.totals.runs} lari.
              {" "}Minggu berjalan ({season.currentWeek}) masuk setelah ditempel.
            </p>
            {season.missingWeeks.length > 0 && (
              <div className="mb-3 flex items-start gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>Total belum lengkap. Minggu belum ditempel: {season.missingWeeks.join(", ")}.</span>
              </div>
            )}
            {season.rows.length ? <SeasonTable rows={season.rows} /> : <p className="text-sm text-slate-400">Belum ada data. Leaderboard total terisi setelah minggu pertama ({season.startWeek}) ditempel.</p>}
          </>
        )}
      </section>

      {isEditor && (
        <section className="space-y-3 rounded-xl border border-white/10 bg-black/40 p-4">
          <h2 className="font-semibold">Tempel leaderboard (editor)</h2>
          <p className="text-xs text-slate-400">Strava → club Crown → Leaderboard → tab &quot;Last Week&quot; (minggu lalu, bisa diambil sampai reset Minggu 23:59 WIB berikutnya) → blok tabel dari peringkat 1 sampai terakhir → salin → tempel di sini → Cek dulu → Simpan. Boleh juga tempel tab &quot;This Week&quot; sebelum reset dengan memilih minggu berjalan; menempel ulang minggu yang sama menimpa angkanya dan versi lama tetap tersimpan.</p>
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span>Minggu:</span>
            <button aria-label="Minggu sebelumnya" className="rounded-lg border border-white/10 p-1" onClick={() => { setPasteWeek(shiftWeekKey(pasteWeek, -1)); setPreview(null); }} disabled={!pasteWeek}><ChevronLeft className="h-4 w-4" /></button>
            <span className="font-mono">{pasteWeek ? weekLabel(pasteWeek) : "…"}</span>
            <button aria-label="Minggu berikutnya" className="rounded-lg border border-white/10 p-1" onClick={() => { setPasteWeek(shiftWeekKey(pasteWeek, 1)); setPreview(null); }} disabled={!pasteWeek}><ChevronRight className="h-4 w-4" /></button>
            {list && pasteWeek !== list.lastWeek && <button className="text-xs underline" onClick={() => { setPasteWeek(list.lastWeek); setPreview(null); }}>kembali ke minggu lalu</button>}
          </div>
          <textarea value={text} onChange={(e) => { setText(e.target.value); setPreview(null); }} rows={8}
            className="w-full rounded-lg border border-white/10 bg-black p-2 font-mono text-xs" placeholder={"1\tBayu D.\t42.5 km\t5\t12.3 km\t5:32 /km\t120 m"} />
          <div className="flex gap-2">
            <button className="rounded-lg border border-white/10 px-3 py-1.5 text-sm" disabled={busy || !text.trim()} onClick={() => runPreview()}>Cek dulu</button>
            <button className="rounded-lg bg-white px-3 py-1.5 text-sm font-semibold text-black disabled:opacity-50" disabled={busy || !preview?.entries.length} onClick={save}>Simpan {preview ? preview.weekKey : ""}</button>
          </div>
          {preview && (
            <div className="space-y-2 text-xs">
              <p>{preview.entries.length} pelari terbaca · total {km(preview.totals.distanceM)} · {preview.totals.runs} lari{preview.skipped.length ? ` · ${preview.skipped.length} teks dilewati` : ""}{preview.exists ? ` · minggu ini sudah ada (versi ${preview.existingRevision}), simpan = versi baru` : ""}</p>
              {preview.skipped.length > 0 && <p className="text-slate-500">Dilewati: {preview.skipped.slice(0, 10).join(" | ")}</p>}
              <Table entries={preview.entries} editable athletes={preview.athletes} overrides={overrides} setOverride={setOverride} />
            </div>
          )}
        </section>
      )}

      <section className="rounded-xl border border-white/10 bg-black/40 p-4">
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <h2 className="font-semibold">Riwayat mingguan</h2>
          <select className="ml-auto rounded-lg border border-white/10 bg-black px-2 py-1 text-sm" value={selected ?? ""} onChange={(e) => setSelected(e.target.value)}>
            {!list?.weeks.length && <option value="">Belum ada data</option>}
            {list?.weeks.map((w) => <option key={w.weekKey} value={w.weekKey}>{weekLabel(w.weekKey)}{w.totals ? ` · ${km(w.totals.distanceM)}` : ""}</option>)}
          </select>
        </div>
        {!week ? <p className="text-sm text-slate-400">{list && !list.weeks.length ? "Belum ada leaderboard tersimpan. Snapshot pertama: 2026-W49, ditempel Senin 7 Des 2026." : "Memuat…"}</p> : !week.exists ? (
          <p className="text-sm text-slate-400">Minggu ini belum tersimpan.</p>
        ) : (
          <>
            <p className="mb-2 text-xs text-slate-400">{week.totals?.runners} pelari · total {km(week.totals?.distanceM ?? 0)} · {week.totals?.runs} lari · sumber: tempel manual oleh {week.pastedBy ?? "admin"}, {fmtTime(week.pastedAt)}{(week.revision ?? 1) > 1 ? ` · versi ${week.revision}` : ""}</p>
            <Table entries={week.entries ?? []} />
          </>
        )}
      </section>
    </div>
  );
}
