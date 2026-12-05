"use client";

import { useState } from "react";
import { ChevronRight } from "lucide-react";
import type { SeasonRow as SeasonRowType } from "@/lib/strava-season";
import { cn } from "@/lib/utils";
import { RunnerDialog } from "./runner-dialog";

export type SeasonRow = SeasonRowType;

export type WeekEntry = {
  rank: number; name: string; distanceM: number; runs: number; longestM: number;
  avgPaceSPerKm: number | null; elevationM: number; crownAthleteId: string | null; crownName: string | null;
};

export const km = (m: number) => `${(m / 1000).toLocaleString("id-ID", { maximumFractionDigits: 1, minimumFractionDigits: 1 })} km`;
export const pace = (s: number | null) => (s === null ? "—" : `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, "0")} /km`);

const MEDAL = ["bg-amber-400 text-amber-950", "bg-slate-300 text-slate-900", "bg-orange-300 text-orange-950"];

export function RankBadge({ rank }: { rank: number }) {
  return (
    <span
      role="img"
      aria-label={`Peringkat ${rank}`}
      className={cn(
        "inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-sm font-bold tabular-nums",
        rank <= 3 ? MEDAL[rank - 1] : "bg-muted text-muted-foreground",
      )}
    >
      {rank}
    </span>
  );
}

function RunnerName({ crownName, name }: { crownName: string | null; name: string }) {
  const title = crownName ?? name;
  const alias = crownName && crownName.toLowerCase() !== name.toLowerCase() ? name : null;
  return (
    <div className="min-w-0">
      <p className="truncate font-medium">{title}</p>
      {alias && <p className="truncate text-xs text-muted-foreground">Strava: {alias}</p>}
    </div>
  );
}

type Item = { key: string; rank: number; name: string; crownName: string | null; distanceM: number; runs: number; longestM: number; avgPaceSPerKm: number | null; elevationM: number; weeks?: number };

function Row({ clickable, onClick, label, children }: { clickable: boolean; onClick: () => void; label: string; children: React.ReactNode }) {
  const cls = "flex w-full items-center gap-3 px-1 py-3 text-left";
  if (!clickable) return <div className={cls}>{children}</div>;
  return (
    <button type="button" aria-label={label} onClick={onClick} className={cn(cls, "min-h-[44px] rounded-md transition-colors hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring")}>
      {children}
    </button>
  );
}

function Board({ items, showWeeks, onSelect }: { items: Item[]; showWeeks: boolean; onSelect?: (key: string) => void }) {
  return (
    <>
      {/* phone: one card row per runner, no sideways scrolling */}
      <ol className="divide-y divide-border md:hidden">
        {items.map((r) => (
          <li key={r.key}>
            <Row clickable={!!onSelect} onClick={() => onSelect?.(r.key)} label={`Lihat riwayat ${r.crownName ?? r.name}`}>
              <RankBadge rank={r.rank} />
              <div className="min-w-0 flex-1">
                <RunnerName crownName={r.crownName} name={r.name} />
                <p className="mt-0.5 text-xs text-muted-foreground">
                  {r.runs} lari{showWeeks && r.weeks ? ` · ${r.weeks} minggu` : ""} · {pace(r.avgPaceSPerKm)}
                </p>
              </div>
              <p className="shrink-0 text-right text-base font-bold tabular-nums">{km(r.distanceM)}</p>
              {onSelect && <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />}
            </Row>
          </li>
        ))}
      </ol>

      <div className="hidden md:block">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-border text-left text-xs font-medium uppercase tracking-wide text-muted-foreground">
              <th className="w-14 py-2.5 pl-2">#</th>
              <th className="py-2.5">Pelari</th>
              <th className="py-2.5 text-right">Jarak</th>
              <th className="py-2.5 text-right">Lari</th>
              {showWeeks && <th className="py-2.5 text-right">Minggu</th>}
              <th className="py-2.5 text-right">Terjauh</th>
              <th className="py-2.5 text-right">Pace</th>
              <th className="py-2.5 pr-2 text-right">Elevasi</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {items.map((r) => (
              <tr key={r.key} className={cn("transition-colors hover:bg-muted/50", onSelect && "cursor-pointer")} onClick={onSelect ? () => onSelect(r.key) : undefined}>
                <td className="py-2.5 pl-2"><RankBadge rank={r.rank} /></td>
                <td className="max-w-[18rem] py-2.5 pr-4">
                  {onSelect ? (
                    <button type="button" className="block max-w-full rounded text-left hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" onClick={(e) => { e.stopPropagation(); onSelect(r.key); }}>
                      <RunnerName crownName={r.crownName} name={r.name} />
                    </button>
                  ) : <RunnerName crownName={r.crownName} name={r.name} />}
                </td>
                <td className="whitespace-nowrap py-2.5 text-right font-semibold tabular-nums">{km(r.distanceM)}</td>
                <td className="py-2.5 text-right tabular-nums">{r.runs}</td>
                {showWeeks && <td className="py-2.5 text-right tabular-nums">{r.weeks}</td>}
                <td className="whitespace-nowrap py-2.5 text-right tabular-nums">{km(r.longestM)}</td>
                <td className="whitespace-nowrap py-2.5 text-right tabular-nums">{pace(r.avgPaceSPerKm)}</td>
                <td className="whitespace-nowrap py-2.5 pr-2 text-right tabular-nums">{r.elevationM.toLocaleString("id-ID")} m</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

export function SeasonTable({ rows }: { rows: SeasonRow[] }) {
  const [selected, setSelected] = useState<string | null>(null);
  return (
    <>
      <Board items={rows} showWeeks onSelect={setSelected} />
      <RunnerDialog row={rows.find((r) => r.key === selected) ?? null} onClose={() => setSelected(null)} />
    </>
  );
}

export function WeekTable({ entries }: { entries: WeekEntry[] }) {
  return <Board items={entries.map((e) => ({ ...e, key: `${e.rank}-${e.name}` }))} showWeeks={false} />;
}
