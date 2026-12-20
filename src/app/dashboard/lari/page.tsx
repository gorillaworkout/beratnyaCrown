"use client";

import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, BellRing, CalendarClock, ChevronLeft, ChevronRight, ClipboardPaste, Footprints, Route, Trophy, Users } from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import { bearerHeaders } from "@/lib/client-auth";
import { shiftWeekKey, weekKeyOf, weekRange } from "@/lib/strava-week";
import { seasonWeekNumber } from "@/lib/strava-season";
import { stravaDeadline } from "@/lib/strava-reminder";
import { km, RankBadge, SeasonTable, WeekTable, type SeasonRow, type WeekEntry } from "@/components/lari/season-table";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

type Totals = { distanceM: number; runs: number; runners: number };
type WeekSummary = { weekKey: string; weekStart: string; weekEnd: string; totals?: Totals; revision?: number; pastedAt: string | null; pastedBy: string | null };
type ListResp = { weeks: WeekSummary[]; lastWeek: string; status: { week: string; missing: boolean; remind: boolean; daysLeft: number }; isEditor: boolean };
type WeekResp = { exists: boolean; weekKey: string; weekStart?: string; weekEnd?: string; entries?: WeekEntry[]; totals?: Totals; revision?: number; pastedBy?: string | null; pastedAt?: string | null };
type SeasonResp = { startWeek: string; endWeek: string | null; currentWeek: string; rows: SeasonRow[]; totals: Totals; countedWeeks: string[]; missingWeeks: string[]; kejurnas: { week: string; date: string; name: string; daysLeft: number } | null };
type Preview = { weekKey: string; start: string; end: string; entries: WeekEntry[]; totals: Totals; skipped: string[]; exists: boolean; existingRevision: number; athletes: { id: string; name: string }[] };

const fmt = (date?: string, year = true) => (date ? new Date(`${date}T00:00:00Z`).toLocaleDateString("id-ID", { day: "numeric", month: "short", ...(year ? { year: "numeric" } : {}), timeZone: "UTC" }) : "");
const fmtTime = (iso?: string | null) => (iso ? new Date(iso).toLocaleString("id-ID", { timeZone: "Asia/Jakarta", dateStyle: "medium", timeStyle: "short" }) + " WIB" : "");
const weekDates = (key: string) => { const r = weekRange(key); return `${fmt(r.start, false)} – ${fmt(r.end)}`; };
const weekNo = (key: string) => {
  const n = seasonWeekNumber(key);
  return n >= 1 ? `Minggu ke-${n}` : `Pra-musim (${key})`;
};

const field = "h-11 w-full rounded-md border border-input bg-background px-3 text-base sm:text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

function Stat({ icon: Icon, label, value, unit }: { icon: typeof Users; label: string; value: string; unit?: string }) {
  return (
    <Card className="shadow-none">
      <CardContent className="p-3 sm:p-4">
        <div className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground"><Icon className="h-3.5 w-3.5" aria-hidden />{label}</div>
        <p className="mt-1 whitespace-nowrap text-lg font-bold tabular-nums sm:text-2xl">{value}{unit && <span className="ml-1 text-xs font-medium text-muted-foreground sm:text-sm">{unit}</span>}</p>
      </CardContent>
    </Card>
  );
}

function Notice({ children }: { children: React.ReactNode }) {
  return (
    <div role="status" className="flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2.5 text-sm text-amber-100">
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
      <div>{children}</div>
    </div>
  );
}

function MissingWeekBanner({ week, daysLeft, onPaste }: { week: string; daysLeft: number; onPaste: () => void }) {
  const urgent = daysLeft <= 2;
  const deadline = new Date(`${stravaDeadline(week)}T00:00:00Z`).toLocaleDateString("id-ID", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });
  return (
    <div role="alert" className={`flex flex-col gap-3 rounded-xl border-2 p-4 sm:flex-row sm:items-center ${urgent ? "border-red-500/60 bg-red-500/15 text-red-50" : "border-amber-400/60 bg-amber-500/15 text-amber-50"}`}>
      <BellRing className={`h-7 w-7 shrink-0 ${urgent ? "text-red-400" : "text-amber-400"}`} aria-hidden />
      <div className="min-w-0 flex-1 space-y-1">
        <p className="text-base font-bold">Leaderboard {weekNo(week)} ({weekDates(week)}) belum disimpan</p>
        <p className="text-sm opacity-90">
          Tab &quot;Last Week&quot; di Strava hilang <b>{deadline} 23.59 WIB</b> ({daysLeft <= 1 ? "hari ini terakhir" : `${daysLeft} hari lagi`}). Setelah itu datanya tidak bisa diambil lagi.
        </p>
      </div>
      <Button type="button" className="h-11 shrink-0" onClick={onPaste}><ClipboardPaste className="mr-2 h-4 w-4" aria-hidden />Tempel sekarang</Button>
    </div>
  );
}

function Empty({ children }: { children: React.ReactNode }) {
  return <p className="rounded-lg border border-dashed border-border px-4 py-8 text-center text-sm text-muted-foreground">{children}</p>;
}

function WeekStepper({ label, sub, onPrev, onNext, prevDisabled, nextDisabled }: { label: string; sub: string; onPrev: () => void; onNext: () => void; prevDisabled?: boolean; nextDisabled?: boolean }) {
  return (
    <div className="flex items-center gap-2">
      <Button type="button" variant="outline" size="icon" className="h-11 w-11 shrink-0" aria-label="Minggu sebelumnya" onClick={onPrev} disabled={prevDisabled}><ChevronLeft className="h-5 w-5" /></Button>
      <div className="min-w-0 flex-1 text-center">
        <p className="font-semibold">{label}</p>
        <p className="truncate text-xs text-muted-foreground">{sub}</p>
      </div>
      <Button type="button" variant="outline" size="icon" className="h-11 w-11 shrink-0" aria-label="Minggu berikutnya" onClick={onNext} disabled={nextDisabled}><ChevronRight className="h-5 w-5" /></Button>
    </div>
  );
}

export default function CatatanLariPage() {
  const { user } = useAuth();
  const [list, setList] = useState<ListResp | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [week, setWeek] = useState<WeekResp | null>(null);
  const [weekReload, setWeekReload] = useState(0);
  const [season, setSeason] = useState<SeasonResp | null>(null);
  const [msg, setMsg] = useState<{ text: string; error?: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [text, setText] = useState("");
  const [pasteWeek, setPasteWeek] = useState("");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [overrides, setOverrides] = useState<Record<string, string | null>>({});
  const [tab, setTab] = useState("total");

  const api = useCallback(async (url: string, init?: RequestInit) => {
    const res = await fetch(url, { ...init, headers: await bearerHeaders(user) });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(json?.error ?? "Gagal memuat.");
    return json;
  }, [user]);
  const fail = (e: unknown) => setMsg({ text: e instanceof Error ? e.message : "Gagal.", error: true });

  const loadList = useCallback(async () => {
    // a failing season request must not hide the weekly history or the paste tab
    const [l, s] = await Promise.allSettled([api("/api/strava/weekly") as Promise<ListResp>, api("/api/strava/weekly?view=season") as Promise<SeasonResp>]);
    if (l.status === "fulfilled") {
      setList(l.value);
      setPasteWeek((w) => w || l.value.lastWeek);
      setSelected((cur) => cur ?? l.value.weeks[0]?.weekKey ?? null);
    }
    if (s.status === "fulfilled") setSeason(s.value);
    const failed = [l, s].find((r) => r.status === "rejected");
    if (failed) throw (failed as PromiseRejectedResult).reason;
  }, [api]);

  useEffect(() => { if (user) loadList().catch(fail); }, [user, loadList]);
  useEffect(() => {
    if (!user || !selected) return;
    let current = true; // ignore responses for a week that is no longer selected
    setWeek(null);
    api(`/api/strava/weekly?week=${selected}`)
      .then((w: WeekResp) => { if (current) setWeek(w); })
      .catch((e) => { if (current) fail(e); });
    return () => { current = false; };
  }, [user, selected, api, weekReload]);

  const runPreview = async (ov = overrides) => {
    setBusy(true);
    try { setPreview(await api("/api/strava/manual-snapshot", { method: "POST", body: JSON.stringify({ text, weekKey: pasteWeek, overrides: ov }) })); }
    catch (e) { fail(e); }
    finally { setBusy(false); }
  };
  const save = async () => {
    if (preview?.exists && !confirm(`${weekNo(preview.weekKey)} sudah tersimpan (versi ${preview.existingRevision}). Timpa? Versi lama tetap disimpan sebagai riwayat.`)) return;
    setBusy(true);
    try {
      const r = await api("/api/strava/manual-snapshot", { method: "POST", body: JSON.stringify({ text, weekKey: pasteWeek, overrides, save: true }) });
      setMsg({ text: `Tersimpan: ${weekNo(r.weekKey)} (${r.saved} pelari, versi ${r.revision}).` });
      setText(""); setPreview(null); setOverrides({}); setSelected(r.weekKey); setWeekReload((n) => n + 1);
      await loadList();
    } catch (e) { fail(e); }
    finally { setBusy(false); }
  };
  const setOverride = (name: string, id: string | null) => {
    const ov = { ...overrides, [name]: id };
    setOverrides(ov);
    runPreview(ov);
  };

  const isEditor = list?.isEditor ?? false;
  const weeks = list?.weeks ?? [];
  const idx = selected ? weeks.findIndex((w) => w.weekKey === selected) : -1; // weeks are newest first; -1 = not in the list
  const currentWeek = weekKeyOf(new Date());

  return (
    <div className="theme-dark min-h-screen bg-[radial-gradient(circle_at_top,_#1a1a1a,_#050505_55%,_#000_100%)] text-foreground">
    <div className="mx-auto w-full max-w-5xl space-y-4 p-4 sm:space-y-6 sm:p-6">
      <header className="flex items-start gap-3">
        <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary"><Footprints className="h-6 w-6" aria-hidden /></div>
        <div className="min-w-0">
          <h1 className="text-2xl font-bold tracking-tight">Catatan Lari</h1>
          <p className="text-sm text-muted-foreground">Leaderboard club Strava Crown. Strava reset tiap Minggu 23.59 WIB, di sini semua minggu dijumlah sampai Kejurnas.</p>
        </div>
      </header>

      {msg && (
        <div role={msg.error ? "alert" : "status"} className={msg.error ? "rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2.5 text-sm text-destructive" : "rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2.5 text-sm text-emerald-100"}>
          {msg.text}
        </div>
      )}

      {isEditor && list?.status.missing && (
        <MissingWeekBanner week={list.status.week} daysLeft={list.status.daysLeft} onPaste={() => { setPasteWeek(list.status.week); setPreview(null); setTab("tempel"); document.getElementById("lari-tabs")?.scrollIntoView({ behavior: "smooth", block: "start" }); }} />
      )}

      <section aria-label="Ringkasan" className="grid grid-cols-3 gap-2 sm:gap-4">
        <Stat icon={Users} label="Pelari" value={season ? String(season.totals.runners) : "–"} />
        <Stat icon={Route} label="Total jarak" value={season ? (season.totals.distanceM / 1000).toLocaleString("id-ID", { maximumFractionDigits: 1, minimumFractionDigits: 1 }) : "–"} unit={season ? "km" : undefined} />
        <Stat icon={Footprints} label="Total lari" value={season ? String(season.totals.runs) : "–"} />
      </section>

      <div className="flex items-center gap-2 rounded-lg border border-border bg-card px-3 py-2.5 text-sm">
        <CalendarClock className="h-4 w-4 shrink-0 text-primary" aria-hidden />
        {season?.kejurnas ? (
          <span><b>{season.kejurnas.daysLeft >= 0 ? `${season.kejurnas.daysLeft} hari lagi` : "Selesai"}</b> ke {season.kejurnas.name} · {fmt(season.kejurnas.date)}</span>
        ) : (
          <span className="text-muted-foreground">Tanggal Kejurnas belum diisi di menu Jadwal. Leaderboard terus menjumlah sampai tanggalnya diisi.</span>
        )}
      </div>

      <Tabs id="lari-tabs" value={tab} onValueChange={setTab} className="scroll-mt-4 space-y-4">
        <TabsList className={`grid h-11 w-full ${isEditor ? "grid-cols-3" : "grid-cols-2"}`}>
          <TabsTrigger value="total" className="h-9">Total</TabsTrigger>
          <TabsTrigger value="mingguan" className="h-9">Mingguan</TabsTrigger>
          {isEditor && <TabsTrigger value="tempel" className="h-9">Tempel</TabsTrigger>}
        </TabsList>

        <TabsContent value="total" className="mt-0">
          <Card>
            <CardHeader className="p-4 pb-2 sm:p-6 sm:pb-3">
              <CardTitle className="flex items-center gap-2 text-lg"><Trophy className="h-5 w-5 text-amber-400" aria-hidden />Leaderboard Total</CardTitle>
              <CardDescription>
                {season ? <>Sejak {weekNo(season.startWeek)} ({weekDates(season.startWeek)}) · {season.countedWeeks.length} minggu tercatat. Minggu berjalan masuk setelah dicatat.</> : "Memuat…"}
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3 p-4 pt-0 sm:p-6 sm:pt-0">
              {season && season.missingWeeks.length > 0 && <Notice>Total belum lengkap. Belum dicatat: {season.missingWeeks.map(weekNo).join(", ")}.</Notice>}
              {!season ? <Empty>Memuat leaderboard…</Empty> : season.rows.length ? <SeasonTable rows={season.rows} /> : <Empty>Belum ada data. Leaderboard terisi setelah {weekNo(season.startWeek)} dicatat.</Empty>}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="mingguan" className="mt-0">
          <Card>
            <CardHeader className="space-y-3 p-4 pb-2 sm:p-6 sm:pb-3">
              <CardTitle className="text-lg">Riwayat mingguan</CardTitle>
              {weeks.length > 0 && selected && (
                <WeekStepper
                  label={weekNo(selected)} sub={weekDates(selected)}
                  onPrev={() => setSelected(weeks[idx + 1]?.weekKey ?? weeks[0].weekKey)} prevDisabled={idx >= weeks.length - 1}
                  onNext={() => setSelected(weeks[idx - 1].weekKey)} nextDisabled={idx <= 0}
                />
              )}
            </CardHeader>
            <CardContent className="space-y-3 p-4 pt-0 sm:p-6 sm:pt-0">
              {!list ? <Empty>Memuat…</Empty> : !weeks.length ? <Empty>Belum ada minggu yang dicatat.</Empty> : !week ? <Empty>Memuat…</Empty> : !week.exists ? <Empty>Minggu ini belum dicatat.</Empty> : (
                <>
                  <p className="text-xs text-muted-foreground">
                    {week.totals?.runners} pelari · {km(week.totals?.distanceM ?? 0)} · {week.totals?.runs} lari · dicatat {week.pastedBy ?? "admin"}, {fmtTime(week.pastedAt)}{(week.revision ?? 1) > 1 ? ` · versi ${week.revision}` : ""}
                  </p>
                  <WeekTable entries={week.entries ?? []} />
                </>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        {isEditor && (
          <TabsContent value="tempel" className="mt-0">
            <Card>
              <CardHeader className="p-4 pb-2 sm:p-6 sm:pb-3">
                <CardTitle className="flex items-center gap-2 text-lg"><ClipboardPaste className="h-5 w-5 text-primary" aria-hidden />Catat leaderboard</CardTitle>
                <CardDescription>Strava → club Crown → Leaderboard → tab &quot;Last Week&quot; → blok tabel dari peringkat 1 sampai terakhir → salin → tempel di bawah. Tab &quot;This Week&quot; juga boleh sebelum reset; mencatat ulang minggu yang sama menyimpan versi baru.</CardDescription>
              </CardHeader>
              <CardContent className="space-y-4 p-4 pt-0 sm:p-6 sm:pt-0">
                {pasteWeek && (
                  <div className="space-y-1.5">
                    <WeekStepper
                      label={weekNo(pasteWeek)} sub={weekDates(pasteWeek)}
                      onPrev={() => { setPasteWeek(shiftWeekKey(pasteWeek, -1)); setPreview(null); }}
                      onNext={() => { setPasteWeek(shiftWeekKey(pasteWeek, 1)); setPreview(null); }} nextDisabled={pasteWeek >= currentWeek}
                    />
                    {list && pasteWeek !== list.lastWeek && (
                      <button type="button" className="mx-auto block min-h-[44px] text-sm font-medium text-primary underline-offset-4 hover:underline" onClick={() => { setPasteWeek(list.lastWeek); setPreview(null); }}>Kembali ke minggu lalu</button>
                    )}
                  </div>
                )}
                <label className="block space-y-1.5">
                  <span className="text-sm font-medium">Teks leaderboard</span>
                  <textarea value={text} onChange={(e) => { setText(e.target.value); setPreview(null); setOverrides({}); }} rows={7}
                    className="w-full rounded-md border border-input bg-background p-3 font-mono text-base sm:text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    placeholder={"1\tNama Pelari\t42.5 km\t5\t12.3 km\t5:32 /km\t120 m"} />
                </label>
                <div className="grid grid-cols-2 gap-2 sm:flex">
                  <Button type="button" variant="outline" className="h-11" disabled={busy || !text.trim()} onClick={() => runPreview()}>Cek dulu</Button>
                  <Button type="button" className="h-11" disabled={busy || !preview?.entries.length} onClick={save}>{busy ? "Memproses…" : "Simpan"}</Button>
                </div>

                {preview && (
                  <div className="space-y-3 border-t border-border pt-4">
                    <p className="text-sm">
                      <b>{preview.entries.length} pelari</b> terbaca · {km(preview.totals.distanceM)} · {preview.totals.runs} lari
                      {preview.exists ? ` · minggu ini sudah ada (versi ${preview.existingRevision}), simpan = versi baru` : ""}
                    </p>
                    {preview.skipped.length > 0 && <Notice>{preview.skipped.length} teks dilewati: {preview.skipped.slice(0, 10).join(" | ")}</Notice>}
                    <p className="text-xs text-muted-foreground">Cocokkan nama ke atlet Crown kalau perlu. Pelari yang tidak ada di data atlet tetap tercatat dengan nama Strava.</p>
                    <ul className="divide-y divide-border">
                      {preview.entries.map((e) => (
                        <li key={`${e.rank}-${e.name}`} className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center">
                          <div className="flex min-w-0 flex-1 items-center gap-3">
                            <RankBadge rank={e.rank} />
                            <div className="min-w-0">
                              <p className="truncate font-medium">{e.name}</p>
                              <p className="text-xs text-muted-foreground">{km(e.distanceM)} · {e.runs} lari</p>
                            </div>
                          </div>
                          <select aria-label={`Atlet Crown untuk ${e.name}`} className={`${field} sm:w-64`}
                            value={(e.name in overrides ? overrides[e.name] : e.crownAthleteId) ?? ""}
                            onChange={(ev) => setOverride(e.name, ev.target.value || null)} disabled={busy}>
                            <option value="">Nama Strava saja</option>
                            {preview.athletes.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                          </select>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </CardContent>
            </Card>
          </TabsContent>
        )}
      </Tabs>
    </div>
    </div>
  );
}
