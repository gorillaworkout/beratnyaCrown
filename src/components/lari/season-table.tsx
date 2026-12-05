import type { SeasonRow as Row } from "@/lib/strava-season";

export type SeasonRow = Row;

const km = (m: number) => `${(m / 1000).toLocaleString("id-ID", { maximumFractionDigits: 1, minimumFractionDigits: 1 })} km`;
const pace = (s: number | null) => (s === null ? "—" : `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, "0")} /km`);

export function SeasonTable({ rows }: { rows: SeasonRow[] }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead className="whitespace-nowrap text-left text-xs text-slate-400">
          <tr><th className="py-2 pr-2">#</th><th className="pr-2">Pelari</th><th className="whitespace-nowrap pr-2 text-right">Total jarak</th><th className="whitespace-nowrap pr-2 text-right">Lari</th><th className="whitespace-nowrap pr-2 text-right">Minggu aktif</th><th className="whitespace-nowrap pr-2 text-right">Terjauh</th><th className="whitespace-nowrap pr-2 text-right">Pace rata²</th><th className="whitespace-nowrap pr-2 text-right">Elev.</th></tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.key} className="border-t border-white/5">
              <td className="py-2 pr-2">{r.rank <= 3 ? ["🥇", "🥈", "🥉"][r.rank - 1] : r.rank}</td>
              <td className="min-w-[8rem] pr-2">{r.crownName ?? r.name}{r.crownName && r.crownName !== r.name && <span className="ml-1 text-xs text-slate-500">({r.name})</span>}</td>
              <td className="whitespace-nowrap pr-2 text-right font-semibold">{km(r.distanceM)}</td><td className="whitespace-nowrap pr-2 text-right">{r.runs}</td>
              <td className="whitespace-nowrap pr-2 text-right">{r.weeks}</td><td className="whitespace-nowrap pr-2 text-right">{km(r.longestM)}</td>
              <td className="whitespace-nowrap pr-2 text-right">{pace(r.avgPaceSPerKm)}</td><td className="whitespace-nowrap pr-2 text-right">{r.elevationM.toLocaleString("id-ID")} m</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
