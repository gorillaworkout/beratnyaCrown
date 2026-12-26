"use client";

import Link from "next/link";
import { ChevronRight, LogOut } from "lucide-react";
import { navGroups, PageHeader } from "@/components/app-shell";
import { useAuth } from "@/lib/auth-context";

const ROLE_LABEL: Record<string, string> = { admin: "Admin", coach: "Pelatih", viewer: "Viewer", athlete: "Atlet" };

export default function LainnyaPage() {
  const { user, isAdmin, role, signOut } = useAuth();
  const name = user?.displayName || user?.email || "Atlet";
  // The bottom bar already holds Beranda, Jadwal, Kas and Atlet/Lari; list the rest here.
  const groups = navGroups(isAdmin, role === "coach").filter((g) => g.title !== "Utama");

  return (
    <main className="page max-w-xl">
      <PageHeader title="Lainnya" />

      <section className="surface mb-8 flex items-center gap-4 p-4">
        <span className="display flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-secondary text-2xl text-primary">
          {name[0]?.toUpperCase()}
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate font-semibold text-foreground">{name}</p>
          <p className="truncate text-sm text-muted-foreground">{ROLE_LABEL[role] ?? "Atlet"}{user?.email ? ` · ${user.email}` : ""}</p>
        </div>
      </section>

      <div className="space-y-8">
        {groups.map((group) => (
          <section key={group.title} aria-labelledby={`grp-${group.title}`}>
            <h2 id={`grp-${group.title}`} className="display mb-2 text-2xl text-foreground">{group.title}</h2>
            <ul className="surface divide-y divide-border overflow-hidden">
              {group.items.map((item) => {
                const Icon = item.icon;
                return (
                  <li key={item.href}>
                    <Link href={item.href} className="tap flex min-h-[52px] items-center gap-3 px-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
                      <Icon className="h-5 w-5 text-muted-foreground" strokeWidth={1.75} aria-hidden />
                      <span className="flex-1 text-[15px] text-foreground">{item.label}</span>
                      <ChevronRight className="h-4 w-4 text-subtle" aria-hidden />
                    </Link>
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
      </div>

      <button
        type="button"
        onClick={() => signOut()}
        className="mt-10 flex w-full items-center justify-center gap-2 rounded-lg border border-border py-3 text-sm font-medium text-ribbon transition-colors hover:bg-ribbon/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <LogOut className="h-4 w-4" aria-hidden />
        Keluar
      </button>
    </main>
  );
}
