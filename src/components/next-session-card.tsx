"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { ChevronRight } from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import { getKasAthletes, getUpcomingSessions } from "@/lib/firebase/kas";
import { divisionsLabel } from "@/lib/team-schedule";
import { jakartaDateString } from "@/lib/jakarta-date";

type Upcoming = Awaited<ReturnType<typeof getUpcomingSessions>>[number];

const CITY_DOT: Record<string, string> = { Bandung: "bg-info", Jakarta: "bg-warning", Gabungan: "bg-primary" };

function dayLabel(date: string): string {
  const today = jakartaDateString();
  if (date === today) return "Hari ini";
  const tomorrow = new Date(`${today}T00:00:00Z`);
  tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);
  if (date === tomorrow.toISOString().slice(0, 10)) return "Besok";
  return new Date(`${date}T00:00:00`).toLocaleDateString("id-ID", { weekday: "long", day: "numeric", month: "short" });
}

/** The next sessions the signed-in athlete trains in (their city and division), led by the shirt to wear. */
export function NextSessionCard() {
  const { user, isAdmin } = useAuth();
  const [sessions, setSessions] = useState<Upcoming[] | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const athletes = await getKasAthletes();
        const email = user?.email?.toLowerCase();
        const self = athletes.find((a) => (user && a.id === user.uid) || (email && a.email?.toLowerCase() === email));
        // Admins and people not on the roster see every session.
        const list = await getUpcomingSessions(self && !isAdmin ? self : undefined, 3);
        if (!cancelled) setSessions(list);
      } catch {
        if (!cancelled) setFailed(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [user, isAdmin]);

  if (failed) return null;

  const next = sessions?.[0];
  const later = sessions?.slice(1) ?? [];

  return (
    <section aria-label="Latihan berikutnya" className="shield overflow-hidden">
      {sessions === null ? (
        <div className="h-[168px] animate-pulse bg-card" />
      ) : !next ? (
        <div className="p-5">
          <p className="text-sm text-muted-foreground">Latihan berikutnya</p>
          <p className="display mt-1 text-4xl text-foreground">Belum ada jadwal</p>
          <p className="mt-2 text-sm text-muted-foreground">Jadwal 45 hari ke depan masih kosong.</p>
        </div>
      ) : (
        <>
          <div className="relative p-5 pl-7">
            <span aria-hidden className="absolute inset-y-0 left-0 w-2" style={{ backgroundColor: next.shirt.hex }} />
            <p className="text-sm text-muted-foreground">Latihan berikutnya</p>
            <div className="mt-1 flex flex-wrap items-baseline gap-x-4">
              <p className="display text-5xl text-foreground md:text-6xl">{dayLabel(next.date)}</p>
              <p className="display text-5xl text-primary md:text-6xl">{next.timeStart}</p>
            </div>
            <div className="mt-3 flex flex-wrap gap-1.5">
              <span className="pill text-foreground">
                <span className="h-3 w-3 rounded-full ring-1 ring-white/25" style={{ backgroundColor: next.shirt.hex }} />
                Kaos {next.shirt.name.toLowerCase()}
              </span>
              <span className="pill text-foreground">
                <span className={`h-2 w-2 rounded-full ${CITY_DOT[next.city] ?? "bg-primary"}`} />
                {next.city}
              </span>
              {divisionsLabel(next.divisions) && <span className="pill text-foreground">{divisionsLabel(next.divisions)}</span>}
              {next.status === "tambahan" && <span className="pill text-foreground">Tambahan</span>}
            </div>
          </div>
          {later.length > 0 && (
            <ul className="divide-y divide-border border-t border-border">
              {later.map((s) => (
                <li key={s.id} className="flex items-center gap-3 px-5 py-2.5 text-sm">
                  <span className="h-2.5 w-2.5 shrink-0 rounded-full ring-1 ring-white/25" style={{ backgroundColor: s.shirt.hex }} aria-hidden />
                  <span className="flex-1 text-foreground">{dayLabel(s.date)}</span>
                  <span className="text-muted-foreground">{s.city}</span>
                  <span className="num w-12 text-right text-foreground">{s.timeStart}</span>
                </li>
              ))}
            </ul>
          )}
          <Link
            href="/dashboard/jadwal"
            className="tap flex items-center justify-between border-t border-border px-5 py-3 text-sm font-medium text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
          >
            Buka jadwal lengkap
            <ChevronRight className="h-4 w-4 text-subtle" aria-hidden />
          </Link>
        </>
      )}
    </section>
  );
}
