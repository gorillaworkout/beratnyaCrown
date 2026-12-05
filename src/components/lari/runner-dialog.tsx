"use client";

import { seasonWeekNumber, type SeasonRow } from "@/lib/strava-season";
import { weekRange } from "@/lib/strava-week";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { km, pace } from "./season-table";

/** At ~6 km/h and slower the week was most likely mostly walking. Only a hint: Strava gives weekly averages, not activities. */
const WALK_PACE_S_PER_KM = 600;

const fmtDay = (date: string, year: boolean) =>
  new Date(`${date}T00:00:00Z`).toLocaleDateString("id-ID", { day: "numeric", month: "short", ...(year ? { year: "numeric" } : {}), timeZone: "UTC" });

function weekLabel(weekKey: string) {
  const n = seasonWeekNumber(weekKey);
  const { start, end } = weekRange(weekKey);
  return { title: n >= 1 ? `Minggu ke-${n}` : weekKey, dates: `${fmtDay(start, false)} – ${fmtDay(end, true)}` };
}

function PaceHint({ s }: { s: number | null }) {
  if (s === null) return null;
  const walk = s >= WALK_PACE_S_PER_KM;
  return (
    <span className={walk ? "rounded-full bg-amber-500/15 px-2 py-0.5 text-xs font-medium text-amber-200" : "rounded-full bg-emerald-500/15 px-2 py-0.5 text-xs font-medium text-emerald-200"}>
      {walk ? "Banyak jalan" : "Lari"}
    </span>
  );
}

export function RunnerDialog({ row, onClose }: { row: SeasonRow | null; onClose: () => void }) {
  return (
    <Dialog open={row !== null} onOpenChange={(open) => !open && onClose()}>
      {row && (
        <DialogContent className="theme-dark max-h-[85vh] w-[calc(100vw-2rem)] max-w-lg overflow-y-auto border-border bg-card text-foreground">
          <DialogHeader className="text-left">
            <DialogTitle className="pr-6">{row.crownName ?? row.name}</DialogTitle>
            <DialogDescription>
              {row.crownName && row.crownName.toLowerCase() !== row.name.toLowerCase() ? `Strava: ${row.name} · ` : ""}
              Peringkat {row.rank} · {km(row.distanceM)} dalam {row.runs} lari · {row.weeks} minggu
            </DialogDescription>
          </DialogHeader>

          <ol className="divide-y divide-border">
            {[...row.history].reverse().map((h) => {
              const w = weekLabel(h.weekKey);
              return (
                <li key={h.weekKey} className="py-3">
                  <div className="flex items-baseline justify-between gap-3">
                    <div className="min-w-0">
                      <p className="font-medium">{w.title}</p>
                      <p className="text-xs text-muted-foreground">{w.dates} · peringkat {h.rank}</p>
                    </div>
                    <p className="shrink-0 text-base font-bold tabular-nums">{km(h.distanceM)}</p>
                  </div>
                  <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                    <span>{h.runs} lari</span>
                    <span>terjauh {km(h.longestM)}</span>
                    <span>pace {pace(h.avgPaceSPerKm)}</span>
                    {h.elevationM > 0 && <span>elevasi {h.elevationM.toLocaleString("id-ID")} m</span>}
                    <PaceHint s={h.avgPaceSPerKm} />
                  </div>
                </li>
              );
            })}
          </ol>

          <p className="text-xs text-muted-foreground">
            Lari atau jalan ditebak dari pace rata-rata seminggu (10:00 /km atau lebih lambat = banyak jalan), jadi hanya perkiraan.
            Strava hanya memberi total mingguan club, tanpa daftar aktivitas atau jenis olahraganya.
          </p>
        </DialogContent>
      )}
    </Dialog>
  );
}
