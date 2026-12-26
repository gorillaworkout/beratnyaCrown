"use client";

import Image from "next/image";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Calculator,
  CalendarDays,
  ClipboardCheck,
  FileText,
  Footprints,
  GraduationCap,
  HeartPulse,
  Home,
  LayoutGrid,
  LogOut,
  PiggyBank,
  Scale,
  Users,
  type LucideIcon,
} from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import { cn } from "@/lib/utils";

export type NavItem = { label: string; href: string; icon: LucideIcon };
export type NavGroup = { title: string; items: NavItem[] };

const HOME: NavItem = { label: "Beranda", href: "/dashboard", icon: Home };
const JADWAL: NavItem = { label: "Jadwal", href: "/dashboard/jadwal", icon: CalendarDays };
const KAS: NavItem = { label: "Kas", href: "/dashboard/kas", icon: Calculator };
const ATLET: NavItem = { label: "Atlet", href: "/dashboard/athletes", icon: Users };
const LARI: NavItem = { label: "Lari", href: "/dashboard/lari", icon: Footprints };
const LAINNYA: NavItem = { label: "Lainnya", href: "/dashboard/lainnya", icon: LayoutGrid };

/** Everything the signed-in person can open, grouped the way the Lainnya page and the desktop rail show it. */
export function navGroups(isAdmin: boolean, isCoach: boolean): NavGroup[] {
  const groups: NavGroup[] = [
    { title: "Utama", items: [HOME, JADWAL, KAS, ...(isAdmin ? [ATLET] : [])] },
    {
      title: "Tim",
      items: [
        { label: "Catatan lari", href: "/dashboard/lari", icon: Footprints },
        { label: "Absensi", href: "/dashboard/absensi", icon: ClipboardCheck },
        { label: "P3K Crown", href: "/dashboard/p3k", icon: HeartPulse },
        { label: "Berat flyer", href: "/dashboard/berat-flyer", icon: Scale },
      ],
    },
    {
      title: "Keuangan",
      items: [
        { label: "Tabungan atlet", href: "/dashboard/savings", icon: PiggyBank },
        ...(isAdmin || isCoach ? [{ label: "Uang pelatih", href: "/dashboard/uang-pelatih", icon: GraduationCap }] : []),
        ...(isAdmin ? [{ label: "Invoice", href: "/dashboard/invoice", icon: FileText }] : []),
      ],
    },
  ];
  return groups.filter((g) => g.items.length > 0);
}

/** The five bottom-bar destinations: admins get Atlet, everyone else gets Lari. */
function primaryItems(isAdmin: boolean): NavItem[] {
  return [HOME, JADWAL, KAS, isAdmin ? ATLET : LARI, LAINNYA];
}

function isActive(pathname: string, href: string) {
  return href === "/dashboard" ? pathname === "/dashboard" : pathname.startsWith(href);
}

function CrownMark({ size = 32 }: { size?: number }) {
  return (
    <Image
      src="/logo-crown-new.png"
      alt="Crown Allstar"
      width={size}
      height={size}
      className="shrink-0 rounded-md"
      priority
    />
  );
}

function MobileTopBar() {
  return (
    <header className="sticky top-0 z-40 flex h-14 items-center gap-2.5 border-b border-border bg-background/95 px-4 backdrop-blur supports-[backdrop-filter]:bg-background/80 md:hidden print:hidden">
      <CrownMark size={30} />
      <span className="display text-xl text-foreground">Crown Allstar</span>
    </header>
  );
}

function BottomBar({ isAdmin }: { isAdmin: boolean }) {
  const pathname = usePathname();
  const items = primaryItems(isAdmin);
  // "Lainnya" stays lit for every page that only lives in that menu.
  const inPrimary = items.slice(0, 4).some((item) => isActive(pathname, item.href));
  return (
    <nav
      aria-label="Navigasi utama"
      className="fixed inset-x-0 bottom-0 z-40 border-t border-border bg-background/95 pb-[env(safe-area-inset-bottom)] backdrop-blur md:hidden print:hidden"
    >
      <ul className="mx-auto grid max-w-md grid-cols-5">
        {items.map((item) => {
          const active = item === LAINNYA ? !inPrimary : isActive(pathname, item.href);
          const Icon = item.icon;
          return (
            <li key={item.href}>
              <Link
                href={item.href}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "relative flex h-16 flex-col items-center justify-center gap-1 text-[11px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  active ? "text-primary" : "text-muted-foreground hover:text-foreground",
                )}
              >
                {active && <span className="absolute top-0 h-0.5 w-8 rounded-b bg-primary" aria-hidden />}
                <Icon className="h-[22px] w-[22px]" strokeWidth={active ? 2.2 : 1.75} aria-hidden />
                {item.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

function DesktopRail({ isAdmin, isCoach }: { isAdmin: boolean; isCoach: boolean }) {
  const pathname = usePathname();
  const { user, signOut } = useAuth();
  const name = user?.displayName || user?.email || "Atlet";
  return (
    <aside className="fixed inset-y-0 left-0 z-40 hidden w-60 flex-col border-r border-border bg-background md:flex print:hidden">
      <div className="flex items-center gap-3 px-5 pb-6 pt-6">
        <CrownMark size={36} />
        <div className="leading-tight">
          <p className="display text-xl text-foreground">Crown Allstar</p>
          <p className="text-xs text-muted-foreground">CrownHub</p>
        </div>
      </div>
      <nav aria-label="Navigasi" className="flex-1 space-y-6 overflow-y-auto px-3">
        {navGroups(isAdmin, isCoach).map((group) => (
          <div key={group.title}>
            {group.title !== "Utama" && <p className="px-3 pb-1.5 text-xs font-medium text-subtle">{group.title}</p>}
            <ul className="space-y-0.5">
              {group.items.map((item) => {
                const active = isActive(pathname, item.href);
                const Icon = item.icon;
                return (
                  <li key={item.href}>
                    <Link
                      href={item.href}
                      aria-current={active ? "page" : undefined}
                      className={cn(
                        "relative flex items-center gap-3 rounded-md px-3 py-2 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                        active ? "bg-secondary font-semibold text-foreground" : "text-muted-foreground hover:bg-secondary hover:text-foreground",
                      )}
                    >
                      {active && <span className="absolute inset-y-1.5 left-0 w-0.5 rounded-r bg-primary" aria-hidden />}
                      <Icon className={cn("h-[18px] w-[18px]", active && "text-primary")} strokeWidth={1.75} aria-hidden />
                      {item.label}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </nav>
      <div className="flex items-center gap-3 border-t border-border px-4 py-4">
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-secondary text-sm font-semibold text-foreground">
          {name[0]?.toUpperCase()}
        </span>
        <p className="min-w-0 flex-1 truncate text-sm text-foreground">{name}</p>
        <button
          type="button"
          onClick={() => signOut()}
          className="rounded-md p-2 text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          aria-label="Keluar"
          title="Keluar"
        >
          <LogOut className="h-4 w-4" aria-hidden />
        </button>
      </div>
    </aside>
  );
}

/** Dashboard frame: top bar + bottom bar on phones, a grouped rail on wider screens. */
export function AppShell({ children }: { children: React.ReactNode }) {
  const { isAdmin, role } = useAuth();
  const isCoach = role === "coach";
  return (
    <div className="min-h-screen bg-background">
      <DesktopRail isAdmin={isAdmin} isCoach={isCoach} />
      <MobileTopBar />
      <div className="min-w-0 pb-20 md:pb-0 md:pl-60 print:pb-0 print:pl-0">{children}</div>
      <BottomBar isAdmin={isAdmin} />
    </div>
  );
}

/** One title row for every page: condensed display title, optional one-line context, actions on the right. */
export function PageHeader({ title, description, actions, className }: { title: string; description?: React.ReactNode; actions?: React.ReactNode; className?: string }) {
  return (
    <div className={cn("mb-6 flex flex-wrap items-end justify-between gap-3", className)}>
      <div className="min-w-0">
        <h1 className="display text-4xl text-foreground md:text-5xl">{title}</h1>
        {description && <p className="mt-1.5 max-w-prose text-sm text-muted-foreground">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}
