"use client";

import { useCallback, useEffect, useState, useMemo } from "react";
import { PageHeader } from "@/components/app-shell";
import { useAuth } from "@/lib/auth-context";
import { bearerHeaders } from "@/lib/client-auth";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { ShieldAlert, CheckCircle2, XCircle, Users, UserPlus, Trash2, Edit2, Check, X, Plus, Filter, Clock, MapPin, IdCard } from "lucide-react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { db } from "@/lib/firebase";
import { collection, onSnapshot, addDoc, deleteDoc, updateDoc, doc, query, orderBy, limit } from "firebase/firestore";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { getAllKasRecords } from "@/lib/firebase/kas";
import type { IcaRow } from "@/lib/ica";
import { formatDateId } from "@/lib/invoice";
import { IcaTab, type IcaAction } from "@/components/ica/ica-tab";
import { arrearsByAthlete as arrearsByAthleteOf } from "@/lib/arrears";
import { summarizeAttendance, type AttendanceSummary } from "@/lib/attendance";

type FirebaseUser = {
  uid: string;
  email: string;
  displayName: string;
  photoURL: string;
  disabled: boolean;
  role?: string;
  creationTime: string;
  lastSignInTime: string;
  lastLoginCrown: string;
};

type Gender = "L" | "P" | "";
type AthleteRole = "athlete" | "coach";

type Athlete = {
  id: string;
  name: string;
  divisions: string[];
  kasExempt?: boolean;
  coachFeeExempt?: boolean;
  vakum?: boolean;
  gender?: Gender;
  city?: string;
  role?: AthleteRole;
};

const DIVISIONS = ["All Girl", "Coed", "C4"] as const;

// Per-division styling. Tailwind needs literal class strings, so no interpolation here.
// Divisions are labels, not colours: one neutral style, gold only for the active filter or choice.
const NEUTRAL_DIV = {
  pill: "border border-border text-foreground",
  sel: "bg-primary/15 text-foreground border-primary/60",
  card: "border-border bg-card hover:bg-secondary",
  avatar: "text-foreground ring-1 ring-border",
  stat: "border-primary/60 bg-primary/10",
  num: "text-foreground",
};
const DIV_META: Record<string, { abbr: string; pill: string; sel: string; card: string; avatar: string; stat: string; num: string }> = {
  "All Girl": { abbr: "AG", ...NEUTRAL_DIV },
};
const DIV_UNSET = { abbr: "—", ...NEUTRAL_DIV, pill: "border border-border text-muted-foreground", sel: "", stat: "" };
const MULTI = { card: NEUTRAL_DIV.card, avatar: NEUTRAL_DIV.avatar };
const divMeta = (d: string) => DIV_META[d] ?? DIV_UNSET;

type LoginLog = {
  id: string;
  email: string;
  name: string;
  city: string;
  coords: { lat: number; lng: number; accuracy: number | null } | null;
  loginAt: Date | null;
};

const formatLoginTime = (d: Date | null) =>
  d
    ? d.toLocaleString("id-ID", {
        day: "2-digit",
        month: "short",
        hour: "2-digit",
        minute: "2-digit",
      })
    : "—";

function DivisionPills({ divisions, size = "sm" }: { divisions: string[]; size?: "sm" | "xs" }) {
  if (!divisions || divisions.length === 0) return (
    <span className={`inline-flex items-center rounded-full bg-slate-500/20 text-muted-foreground border border-slate-500/20 font-medium ${size === "xs" ? "text-[10px] px-1.5 py-0.5" : "text-xs px-2 py-0.5"}`}>
      —
    </span>
  );
  return (
    <div className="flex items-center gap-1 flex-wrap">
      {divisions.map(div => (
        <span key={div} className={`inline-flex items-center rounded-full font-medium ${divMeta(div).pill} ${size === "xs" ? "text-[10px] px-1.5 py-0.5" : "text-xs px-2 py-0.5"}`}>
          {divMeta(div).abbr}
        </span>
      ))}
    </div>
  );
}

function KasArrearsBadge({
  athleteId,
  kasExempt,
  vakum,
  loaded,
  arrears,
}: {
  athleteId: string;
  kasExempt?: boolean;
  vakum?: boolean;
  loaded: boolean;
  arrears: Map<string, { amount: number; sessions: number }>;
}) {
  // Belum dimuat: jangan tampilkan apa-apa supaya tidak ada badge "Lunas" palsu.
  // Atlet yang bebas kas sudah punya badge "Bebas Kas" sendiri.
  if (!loaded || kasExempt || vakum) return null;
  const a = arrears.get(athleteId);
  if (a) {
    return (
      <span className="mt-1 inline-flex items-center text-[9px] px-1.5 py-0.5 rounded-full border border-ribbon/40 text-[#F0606E] font-medium">
        Tunggakan Rp {a.amount.toLocaleString("id-ID")}
        {a.sessions > 1 ? ` · ${a.sessions}×` : ""}
      </span>
    );
  }
  return (
    <span className="mt-1 inline-flex items-center text-[9px] px-1.5 py-0.5 rounded-full border border-success/30 text-success font-medium">
      Lunas
    </span>
  );
}

// Persentase kehadiran sejak Okt 2026 (dari baris kas harian): hadir = datang
// latihan (termasuk telat), izin = izin dari jadwal, alpa = sisanya.
function AttendanceLine({
  athleteId,
  loaded,
  attendance,
}: {
  athleteId: string;
  loaded: boolean;
  attendance: Map<string, AttendanceSummary>;
}) {
  if (!loaded) return null;
  const a = attendance.get(athleteId);
  if (!a || a.total === 0) return null;
  return (
    <span className="mt-1 block text-[10px] text-muted-foreground leading-tight">
      Kehadiran {a.hadirPct}% · Izin {a.izinPct}% · Alpa {a.alpaPct}%{" "}
      <span className="text-subtle">({a.total} sesi sejak Okt 2026)</span>
    </span>
  );
}

export default function AthletesDashboardPage() {
  const { user, isAdmin } = useAuth();
  const [usersList, setUsersList] = useState<FirebaseUser[]>([]);
  const [isLoadingUsers, setIsLoadingUsers] = useState(false);
  const [actionLoading, setActionLoading] = useState<string | null>(null);
  const [crownAthletes, setCrownAthletes] = useState<Athlete[]>([]);
  const [newAthleteName, setNewAthleteName] = useState("");
  const [newAthleteDivisions, setNewAthleteDivisions] = useState<string[]>(["All Girl"]);
  const [newAthleteGender, setNewAthleteGender] = useState<Gender>("");
  const [newAthleteCity, setNewAthleteCity] = useState("Bandung");
  const [newAthleteRole, setNewAthleteRole] = useState<AthleteRole>("athlete");
  const [editingAthleteId, setEditingAthleteId] = useState<string | null>(null);
  const [editingAthleteName, setEditingAthleteName] = useState("");
  const [editingAthleteDivisions, setEditingAthleteDivisions] = useState<string[]>([]);
  const [editingAthleteGender, setEditingAthleteGender] = useState<Gender>("");
  const [editingAthleteCity, setEditingAthleteCity] = useState("");
  const [editingAthleteRole, setEditingAthleteRole] = useState<AthleteRole>("athlete");
  const [filterDivision, setFilterDivision] = useState<string>("all");
  const [filterCity, setFilterCity] = useState<string>("all");
  const [showAddForm, setShowAddForm] = useState(false);
  const [kasRows, setKasRows] = useState<Awaited<ReturnType<typeof getAllKasRecords>>>([]);
  // Same rule as the Kas page and the bot: kasExempt and vakum athletes have no arrears.
  const arrearsByAthlete = useMemo(() => arrearsByAthleteOf(kasRows, crownAthletes), [kasRows, crownAthletes]);
  const [attendanceByAthlete, setAttendanceByAthlete] = useState<Map<string, AttendanceSummary>>(new Map());
  const [kasLoaded, setKasLoaded] = useState(false);
  const [filterArrearsOnly, setFilterArrearsOnly] = useState(false);
  const [loginLogs, setLoginLogs] = useState<LoginLog[]>([]);
  const [gpsShared, setGpsShared] = useState(false);
  const [gpsError, setGpsError] = useState("");

  const [icaRows, setIcaRows] = useState<IcaRow[] | null>(null);
  const [icaError, setIcaError] = useState("");
  const icaByUid = useMemo(() => new Map((icaRows ?? []).filter((r) => r.status === "verified").map((r) => [r.uid, r])), [icaRows]);

  const loadIca = useCallback(async () => {
    const res = await fetch("/api/ica/admin", { headers: await bearerHeaders(user) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || "Gagal memuat data ID ICA.");
    setIcaRows(data.rows);
  }, [user]);

  useEffect(() => {
    if (!isAdmin) return;
    loadIca().catch((e: Error) => setIcaError(e.message));
  }, [isAdmin, loadIca]);

  const handleIcaAction = async (uid: string, action: IcaAction) => {
    const res = await fetch("/api/ica/admin", { method: "POST", headers: await bearerHeaders(user), body: JSON.stringify({ uid, action }) });
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || "Gagal memproses.");
    await loadIca();
  };

  useEffect(() => {
    setGpsShared(!!localStorage.getItem("crown-share-gps-coords"));
  }, []);

  useEffect(() => {
    // Hanya admin yang berlangganan. Menyembunyikan tabel di UI saja tidak
    // cukup — tanpa guard ini setiap anggota tetap mengunduh log semua orang
    // dan bisa membacanya lewat DevTools.
    if (!isAdmin) {
      setLoginLogs([]);
      return;
    }
    const q = query(collection(db, "crown-logins"), orderBy("loginAt", "desc"), limit(100));
    const unsub = onSnapshot(q, (snap) => {
      setLoginLogs(
        snap.docs.map((d) => {
          const data = d.data() as any;
          return {
            id: d.id,
            email: data.email || "",
            name: data.name || "",
            city: data.city || "",
            coords: data.coords ?? null,
            loginAt: data.loginAt?.toDate?.() ?? null,
          };
        })
      );
    });
    return () => unsub();
  }, [isAdmin]);

  useEffect(() => {
    const unsub = onSnapshot(collection(db, "crown-athletes"), (snap) => {
      setCrownAthletes(snap.docs.map(d => {
        const data = d.data() as any;
        // Support both old "division" (string) and new "divisions" (array)
        let divisions: string[] = [];
        if (Array.isArray(data.divisions)) {
          divisions = data.divisions;
        } else if (data.division) {
          divisions = [data.division];
        }
        return { id: d.id, name: data.name || "", divisions, kasExempt: !!data.kasExempt, coachFeeExempt: !!data.coachFeeExempt, vakum: !!data.vakum, gender: data.gender || "", city: data.city || "Bandung", role: data.role || "athlete" };
      }));
    });
    return () => unsub();
  }, []);

  // Tunggakan kas per atlit (untuk badge di kartu + filter bersih-bersih).
  // Dimuat sekali saat halaman dibuka; sumbernya sama dengan menu kas
  // (getAllKasRecords + kasOutstanding), jadi angkanya konsisten.
  useEffect(() => {
    if (!isAdmin) return;
    let cancelled = false;
    getAllKasRecords()
      .then((records) => {
        if (cancelled) return;
        setKasRows(records);
        setAttendanceByAthlete(summarizeAttendance(records));
        setKasLoaded(true);
      })
      .catch((e) => console.error("Failed to load kas arrears", e));
    return () => {
      cancelled = true;
    };
  }, [isAdmin]);

  const filteredAthletes = useMemo(() => {
    const sorted = [...crownAthletes].sort((a, b) => a.name.localeCompare(b.name));
    return sorted.filter((a) => (filterDivision === "all" || a.divisions.includes(filterDivision)) && (filterCity === "all" || a.city === filterCity) && (!filterArrearsOnly || arrearsByAthlete.has(a.id)));
  }, [crownAthletes, filterDivision, filterCity, filterArrearsOnly, arrearsByAthlete]);

  const divisionCounts = useMemo(() => {
    const counts: Record<string, number> = { all: crownAthletes.length };
    for (const div of DIVISIONS) counts[div] = crownAthletes.filter(a => a.divisions.includes(div)).length;
    counts.unset = crownAthletes.filter(a => a.divisions.length === 0).length;
    return counts;
  }, [crownAthletes]);

  const handleAddAthlete = async () => {
    if (!newAthleteName.trim()) return;
    await addDoc(collection(db, "crown-athletes"), { 
      name: newAthleteName.trim(), 
      divisions: newAthleteDivisions,
      gender: newAthleteGender,
      city: newAthleteCity.trim(),
      role: newAthleteRole,
    });
    setNewAthleteName("");
    setNewAthleteDivisions(["All Girl"]);
    setNewAthleteGender("");
    setNewAthleteCity("Bandung");
    setNewAthleteRole("athlete");
    setShowAddForm(false);
  };

  const handleUpdateAthlete = async (id: string) => {
    if (!editingAthleteName.trim()) return;
    try {
      await updateDoc(doc(db, "crown-athletes", id), { 
        name: editingAthleteName.trim(), 
        divisions: editingAthleteDivisions,
        gender: editingAthleteGender,
        city: editingAthleteCity.trim(),
        role: editingAthleteRole,
      });
      setEditingAthleteId(null);
      setEditingAthleteName("");
      setEditingAthleteDivisions([]);
      setEditingAthleteGender("");
      setEditingAthleteRole("athlete");
    } catch (e) {
      console.error(e);
    }
  };

  const handleDeleteAthlete = async (id: string) => {
    if (window.confirm("Hapus atlit ini dari daftar?")) {
      await deleteDoc(doc(db, "crown-athletes", id));
    }
  };

  const handleToggleKasExempt = async (id: string, currentValue: boolean) => {
    try {
      await updateDoc(doc(db, "crown-athletes", id), { kasExempt: !currentValue });
    } catch (e) {
      console.error(e);
    }
  };

  const handleToggleCoachExempt = async (id: string, currentValue: boolean) => {
    try {
      await updateDoc(doc(db, "crown-athletes", id), { coachFeeExempt: !currentValue });
    } catch (e) {
      console.error(e);
    }
  };

  const handleToggleVakum = async (id: string, currentValue: boolean) => {
    try {
      await updateDoc(doc(db, "crown-athletes", id), { vakum: !currentValue });
    } catch (e) {
      console.error(e);
    }
  };

  useEffect(() => {
    if (isAdmin) {
      fetchUsers();
    }
  }, [isAdmin]);

  const handleRoleChange = async (uid: string, action: "make_admin" | "remove_admin" | "make_viewer" | "remove_viewer") => {
    setActionLoading(uid + action);
    try {
      const res = await fetch("/api/admin/users/role", {
        method: "POST",
        headers: await bearerHeaders(user),
        body: JSON.stringify({ uid, action }),
      });
      if (res.ok) fetchUsers();
    } catch (error) {
      console.error(error);
    } finally {
      setActionLoading(null);
    }
  };

  const fetchUsers = async () => {
    try {
      setIsLoadingUsers(true);
      const res = await fetch("/api/admin/users", { headers: await bearerHeaders(user) });
      const data = await res.json();
      if (data.users) {
        setUsersList(data.users);
      }
    } catch (error) {
      console.error("Failed to fetch users", error);
    } finally {
      setIsLoadingUsers(false);
    }
  };

  const handleUserAction = async (uid: string, action: "block" | "unblock" | "delete") => {
    if (action === "delete" && !window.confirm("Apakah kamu yakin ingin MENGHAPUS akun ini permanen? Akun ini akan terhapus dari SELURUH project Gorillatix!")) {
      return;
    }

    try {
      setActionLoading(`${action}-${uid}`);
      const res = await fetch("/api/admin/users/action", {
        method: "POST",
        headers: await bearerHeaders(user),
        body: JSON.stringify({ uid, action }),
      });
      
      if (res.ok) {
        if (action === "delete") {
          setUsersList(usersList.filter(u => u.uid !== uid));
        } else {
          setUsersList(usersList.map(u => 
            u.uid === uid ? { ...u, disabled: action === "block" } : u
          ));
        }
      }
    } catch (error) {
      console.error("Failed to perform action", error);
      alert("Gagal memproses aksi.");
    } finally {
      setActionLoading(null);
    }
  };

  if (!isAdmin) {
    return (
      <main className="min-h-screen p-4 text-foreground flex items-center justify-center">
        <p className="text-subtle">Akses ditolak. Halaman ini hanya untuk Administrator.</p>
      </main>
    );
  }

  return (
    <main className="page">
      <div className="space-y-6">
        
        <PageHeader title="Atlet" description="Daftar atlet latihan, pengguna aplikasi dan ID ICA." />

        <Tabs defaultValue="athletes" className="w-full">
          <TabsList className="mb-4 grid h-auto w-full grid-cols-2 border border-border bg-card p-1 sm:grid-cols-4">
            <TabsTrigger value="athletes" className="flex-1 data-[state=active]:bg-secondary data-[state=active]:text-foreground text-muted-foreground text-xs sm:text-sm py-2">
              <UserPlus className="h-3.5 w-3.5 mr-1.5" />
              Daftar Atlit
            </TabsTrigger>
            <TabsTrigger value="users" className="flex-1 data-[state=active]:bg-secondary data-[state=active]:text-foreground text-muted-foreground text-xs sm:text-sm py-2">
              <Users className="h-3.5 w-3.5 mr-1.5" />
              Pengguna App
            </TabsTrigger>
            <TabsTrigger value="logins" className="flex-1 data-[state=active]:bg-secondary data-[state=active]:text-foreground text-muted-foreground text-xs sm:text-sm py-2">
              <Clock className="h-3.5 w-3.5 mr-1.5" />
              Aktivitas
            </TabsTrigger>
            <TabsTrigger value="ica" className="flex-1 data-[state=active]:bg-secondary data-[state=active]:text-foreground text-muted-foreground text-xs sm:text-sm py-2">
              <IdCard className="h-3.5 w-3.5 mr-1.5" />
              ID ICA
            </TabsTrigger>
          </TabsList>

          <TabsContent value="athletes" className="mt-0">
            <div className="space-y-4">

              <div className="grid grid-cols-4 gap-2 sm:gap-3">
                <button
                  onClick={() => setFilterDivision("all")}
                  className={`rounded-xl border p-3 sm:p-4 text-center transition-all ${
                    filterDivision === "all"
                      ? "border-primary/60 bg-primary/10"
                      : "border-border bg-card hover:bg-secondary"
                  }`}
                >
                  <p className="num text-3xl text-foreground">{divisionCounts.all}</p>
                  <p className="text-[10px] sm:text-xs text-muted-foreground mt-0.5">Total</p>
                </button>
                {DIVISIONS.map(div => (
                  <button
                    key={div}
                    onClick={() => setFilterDivision(div)}
                    className={`rounded-xl border p-3 sm:p-4 text-center transition-all ${
                      filterDivision === div
                        ? divMeta(div).stat
                        : "border-border bg-card hover:bg-secondary"
                    }`}
                  >
                    <p className={`num text-3xl ${divMeta(div).num}`}>{divisionCounts[div]}</p>
                    <p className="text-[10px] sm:text-xs text-muted-foreground mt-0.5">{div}</p>
                  </button>
                ))}
              </div>

              <div className="flex items-center justify-between rounded-xl border border-border bg-card p-3">
                <span className="text-xs font-medium text-muted-foreground">Filter kota atlet</span>
                <select value={filterCity} onChange={(e) => setFilterCity(e.target.value)} aria-label="Filter kota atlet" className="rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground">
                  <option value="all">Semua kota</option><option value="Bandung">Bandung</option><option value="Jakarta">Jakarta</option>
                </select>
              </div>

              {/* Filter tunggakan — untuk bersih-bersih atlit yang sudah tidak latihan */}
              <button
                onClick={() => setFilterArrearsOnly((v) => !v)}
                className={`w-full rounded-xl border p-3 flex items-center justify-between text-xs font-medium transition-all ${
                  filterArrearsOnly
                    ? "border-ribbon/50 bg-ribbon/10 text-foreground"
                    : "border-border bg-card text-muted-foreground hover:bg-secondary"
                }`}
              >
                <span>Hanya yang ada tunggakan kas</span>
                <span>{kasLoaded ? `${arrearsByAthlete.size} atlit` : "memuat…"}</span>
              </button>

              {!showAddForm ? (
                <button
                  onClick={() => setShowAddForm(true)}
                  className="w-full rounded-xl border-2 border-dashed border-border hover:border-primary/40 bg-transparent hover:bg-primary/5 p-4 flex items-center justify-center gap-2 text-muted-foreground hover:text-primary-hover transition-all"
                >
                  <Plus className="h-4 w-4" />
                  <span className="text-sm font-medium">Tambah Atlit Baru</span>
                </button>
              ) : (
                <div className="rounded-xl border border-primary/40 bg-primary/5 p-4 space-y-3 animate-in fade-in slide-in-from-top-2 duration-200">
                  <div className="flex items-center justify-between">
                    <h3 className="text-sm font-semibold text-primary-hover">Tambah Atlit Baru</h3>
                    <button onClick={() => setShowAddForm(false)} className="text-subtle hover:text-foreground p-1 rounded-lg hover:bg-secondary transition">
                      <X className="h-4 w-4" />
                    </button>
                  </div>
                  <Input
                    placeholder="Nama lengkap atlit..."
                    value={newAthleteName}
                    onChange={(e) => setNewAthleteName(e.target.value)}
                    onKeyDown={(e) => { if (e.key === "Enter") handleAddAthlete(); }}
                    className="bg-background border-border text-foreground h-11 text-sm"
                    autoFocus
                  />
                  <div className="flex gap-2">
                    {DIVISIONS.map(div => {
                      const isSelected = newAthleteDivisions.includes(div);
                      return (
                        <button
                          key={div}
                          onClick={() => setNewAthleteDivisions(prev => 
                            isSelected ? prev.filter(d => d !== div) : [...prev, div]
                          )}
                          className={`flex-1 py-2.5 rounded-lg text-sm font-medium border transition-all ${
                            isSelected
                              ? divMeta(div).sel
                              : "bg-background text-muted-foreground border-border hover:bg-secondary"
                          }`}
                        >
                          {div}
                        </button>
                      );
                    })}
                  </div>
                  <div className="space-y-1.5">
                    <p className="text-[11px] text-subtle font-medium ">Gender</p>
                    <div className="flex gap-2">
                      {([["L", "♂ Laki-laki", "sky"], ["P", "♀ Perempuan", "pink"]] as const).map(([val, label, color]) => (
                        <button
                          key={val}
                          onClick={() => setNewAthleteGender(newAthleteGender === val ? "" : val)}
                          className={`flex-1 py-2 rounded-lg text-sm font-medium border transition-all ${
                            newAthleteGender === val
                              ? "bg-primary/15 text-foreground border-primary/60"
                              : "bg-background text-muted-foreground border-border hover:bg-secondary"
                          }`}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  </div>
                  <select value={newAthleteCity} onChange={(e) => setNewAthleteCity(e.target.value)} className="h-9 w-full rounded-md border border-border bg-background px-3 text-sm text-foreground"><option value="">Pilih kota</option><option value="Bandung">Bandung</option><option value="Jakarta">Jakarta</option></select>
                  <div className="space-y-1.5">
                    <p className="text-[11px] text-subtle font-medium ">Role</p>
                    <div className="flex gap-2">
                      {([["athlete", "🏃 Atlet"], ["coach", "🎓 Coach"]] as const).map(([val, label]) => (
                        <button
                          key={val}
                          onClick={() => setNewAthleteRole(val)}
                          className={`flex-1 py-2 rounded-lg text-sm font-medium border transition-all ${
                            newAthleteRole === val
                              ? val === "coach"
                                ? "bg-warning/15 text-warning border-amber-500/40"
                                : "bg-success/15 text-success border-emerald-500/40"
                              : "bg-background text-muted-foreground border-border hover:bg-secondary"
                          }`}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  </div>
                  <Button 
                    onClick={handleAddAthlete} 
                    disabled={!newAthleteName.trim()}
                    className="w-full bg-primary hover:bg-primary-hover text-primary-foreground h-11 font-medium disabled:opacity-40"
                  >
                    <Plus className="h-4 w-4 mr-1.5" />
                    Tambah Atlit
                  </Button>
                </div>
              )}

              {filteredAthletes.length === 0 ? (
                <div className="rounded-xl border border-border bg-card p-8 text-center">
                  <Users className="h-8 w-8 text-subtle mx-auto mb-2" />
                  <p className="text-sm text-subtle">
                    {filterDivision === "all" ? "Belum ada atlit. Tambahkan atlit pertama!" : `Belum ada atlit di divisi ${filterDivision}.`}
                  </p>
                </div>
              ) : (
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-2 sm:gap-3">
                  {filteredAthletes.map((ath) => (
                    <div 
                      key={ath.id} 
                      className={`group relative rounded-xl border overflow-hidden transition-all ${
                        editingAthleteId === ath.id
                          ? "border-primary/50 bg-primary/5 col-span-2 sm:col-span-3 md:col-span-2"
                          : ath.divisions.length > 1
                            ? MULTI.card
                            : divMeta(ath.divisions[0]).card
                      }`}
                    >
                      {editingAthleteId === ath.id ? (
                        /* Edit Mode */
                        <div className="p-3 space-y-2.5">
                          <Input 
                            value={editingAthleteName} 
                            onChange={(e) => setEditingAthleteName(e.target.value)}
                            onKeyDown={(e) => { 
                              if (e.key === "Enter") handleUpdateAthlete(ath.id); 
                              if (e.key === "Escape") setEditingAthleteId(null); 
                            }}
                            className="bg-background border-border text-foreground h-9 text-sm"
                            autoFocus
                          />
                          <div className="flex gap-1.5">
                            {DIVISIONS.map(div => {
                              const isSelected = editingAthleteDivisions.includes(div);
                              return (
                                <button
                                  key={div}
                                  onClick={() => setEditingAthleteDivisions(prev => 
                                    isSelected ? prev.filter(d => d !== div) : [...prev, div]
                                  )}
                                  className={`flex-1 py-1.5 rounded-lg text-xs font-medium border transition-all ${
                                    isSelected
                                      ? divMeta(div).sel
                                      : "bg-background text-subtle border-border"
                                  }`}
                                >
                                  {div}
                                </button>
                              );
                            })}
                          </div>
                          <div className="flex gap-1.5">
                            {([["L", "♂ L", "sky"], ["P", "♀ P", "pink"]] as const).map(([val, label, color]) => (
                              <button
                                key={val}
                                onClick={() => setEditingAthleteGender(editingAthleteGender === val ? "" : val)}
                                className={`flex-1 py-1.5 rounded-lg text-xs font-medium border transition-all ${
                                  editingAthleteGender === val
                                    ? "bg-primary/15 text-foreground border-primary/60"
                                    : "bg-background text-subtle border-border"
                                }`}
                              >
                                {label}
                              </button>
                            ))}
                          </div>
                          <select value={editingAthleteCity} onChange={(e) => setEditingAthleteCity(e.target.value)} className="h-8 w-full rounded-md border border-border bg-background px-2 text-xs text-foreground"><option value="">Pilih kota</option><option value="Bandung">Bandung</option><option value="Jakarta">Jakarta</option></select>
                          <div className="flex gap-1.5">
                            {([["athlete", "🏃 Atlet"], ["coach", "🎓 Coach"]] as const).map(([val, label]) => (
                              <button
                                key={val}
                                onClick={() => setEditingAthleteRole(val)}
                                className={`flex-1 py-1.5 rounded-lg text-xs font-medium border transition-all ${
                                  editingAthleteRole === val
                                    ? val === "coach"
                                      ? "bg-warning/15 text-warning border-amber-500/40"
                                      : "bg-success/15 text-success border-emerald-500/40"
                                    : "bg-background text-subtle border-border"
                                }`}
                              >
                                {label}
                              </button>
                            ))}
                          </div>
                          <div className="flex gap-1.5">
                            <Button 
                              onClick={() => handleUpdateAthlete(ath.id)} 
                              size="sm" 
                              className="flex-1 bg-primary hover:bg-primary-hover text-primary-foreground h-8 text-xs"
                            >
                              <Check className="h-3 w-3 mr-1" />
                              Simpan
                            </Button>
                            <Button 
                              onClick={() => setEditingAthleteId(null)} 
                              size="sm" 
                              variant="outline" 
                              className="h-8 text-xs border-border text-muted-foreground hover:text-foreground hover:bg-secondary px-3"
                            >
                              Batal
                            </Button>
                          </div>
                        </div>
                      ) : (
                        /* Display Mode — Compact Card */
                        <div className="p-3 flex flex-col items-center text-center">
                          <div className={`h-11 w-11 rounded-full flex items-center justify-center text-base font-bold mb-2 ${
                            ath.divisions.length > 1
                              ? MULTI.avatar
                              : divMeta(ath.divisions[0]).avatar
                          }`}>
                            {ath.name.charAt(0).toUpperCase()}
                          </div>
                          
                          <p className="text-xs font-medium text-foreground truncate w-full leading-tight" title={icaByUid.get(ath.id)?.icaName || ath.name}>{icaByUid.get(ath.id)?.icaName || ath.name}</p>
                          {icaByUid.get(ath.id)?.icaName && icaByUid.get(ath.id)?.icaName !== ath.name && <p className="w-full truncate text-[10px] text-subtle" title={ath.name}>{ath.name}</p>}
                          {icaByUid.get(ath.id)?.birthDate && <p className="text-[10px] text-muted-foreground">Lahir {formatDateId(icaByUid.get(ath.id)!.birthDate)}</p>}
                          {icaRows && !icaByUid.has(ath.id) && <p className="text-[10px] text-amber-300/80">Belum isi ID ICA</p>}
                          
                          <div className="mt-1.5 flex items-center gap-1 flex-wrap justify-center">
                            <DivisionPills divisions={ath.divisions} size="xs" />
                            {ath.gender && (
                              <span className={`inline-flex items-center rounded-full font-medium text-[10px] px-1.5 py-0.5 border ${
                                ath.gender === "L"
                                  ? "border-border text-muted-foreground"
                                  : "border-border text-muted-foreground"
                              }`}>
                                {ath.gender === "L" ? "♂" : "♀"}
                              </span>
                            )}
                            {ath.city && <span className="inline-flex items-center rounded-full border border-border bg-card px-1.5 py-0.5 text-[10px] text-foreground/80">{ath.city}</span>}
                          </div>

                          {ath.role === "coach" && (
                            <span className="mt-1 inline-flex items-center text-[9px] px-1.5 py-0.5 rounded-full bg-amber-500/15 text-warning border border-warning/25 font-medium">
                              🎓 Coach
                            </span>
                          )}

                          {ath.kasExempt && (
                            <span className="mt-1 inline-flex items-center text-[9px] px-1.5 py-0.5 rounded-full bg-amber-500/15 text-warning border border-warning/25 font-medium">
                              Bebas Kas
                            </span>
                          )}

                          {ath.vakum && (
                            <span className="mt-1 inline-flex items-center text-[9px] px-1.5 py-0.5 rounded-full bg-violet-500/15 text-violet-300 border border-violet-500/30 font-medium">
                              Vakum
                            </span>
                          )}

                          <KasArrearsBadge athleteId={ath.id} kasExempt={ath.kasExempt} vakum={ath.vakum} loaded={kasLoaded} arrears={arrearsByAthlete} />
                          <AttendanceLine athleteId={ath.id} loaded={kasLoaded} attendance={attendanceByAthlete} />

                          {ath.coachFeeExempt && (
                            <span className="mt-1 inline-flex items-center text-[9px] px-1.5 py-0.5 rounded-full bg-cyan-500/15 text-primary border border-primary/30 font-medium">
                              Bebas Iuran Pelatih
                            </span>
                          )}

                          {/* Actions — show on hover (desktop), always on mobile */}
                          <div className="flex items-center gap-0.5 mt-2 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity">
                            <button 
                              onClick={() => handleToggleKasExempt(ath.id, !!ath.kasExempt)}
                              title={ath.kasExempt ? "Aktifkan kas" : "Bebaskan dari kas"}
                              className={`h-7 w-7 rounded-md flex items-center justify-center active:scale-95 transition-all ${
                                ath.kasExempt 
                                  ? "text-warning bg-warning/10 hover:bg-amber-500/20" 
                                  : "text-subtle hover:text-amber-300 hover:bg-amber-500/10"
                              }`}
                            >
                              <span className="text-[9px] font-bold leading-none">Kas</span>
                            </button>
                            <button 
                              onClick={() => handleToggleCoachExempt(ath.id, !!ath.coachFeeExempt)}
                              title={ath.coachFeeExempt ? "Wajib Iuran Pelatih" : "Bebas Iuran Pelatih"}
                              className={`h-7 w-7 rounded-md flex items-center justify-center active:scale-95 transition-all ${
                                ath.coachFeeExempt 
                                  ? "text-primary bg-primary/10 hover:bg-primary/15" 
                                  : "text-subtle hover:text-primary-hover hover:bg-primary/10"
                              }`}
                            >
                              <span className="text-[9px] font-bold leading-none">Iuran</span>
                            </button>
                            <button 
                              onClick={() => handleToggleVakum(ath.id, !!ath.vakum)}
                              title={ath.vakum ? "Aktifkan lagi (tagih kas & iuran)" : "Vakum: berhenti tagih kas & iuran pelatih"}
                              className={`h-7 w-7 rounded-md flex items-center justify-center active:scale-95 transition-all ${
                                ath.vakum 
                                  ? "text-violet-400 bg-violet-500/10 hover:bg-violet-500/20" 
                                  : "text-subtle hover:text-violet-300 hover:bg-violet-500/10"
                              }`}
                            >
                              <span className="text-[9px] font-bold leading-none">Vakum</span>
                            </button>
                            <button 
                              onClick={() => { 
                                setEditingAthleteId(ath.id); 
                                setEditingAthleteName(ath.name); 
                                setEditingAthleteDivisions(ath.divisions.length > 0 ? [...ath.divisions] : ["All Girl"]); 
                                setEditingAthleteGender(ath.gender || "");
                                setEditingAthleteCity(ath.city || "");
                                setEditingAthleteRole(ath.role || "athlete");
                              }} 
                              className="h-7 w-7 rounded-md flex items-center justify-center text-subtle hover:text-primary-hover hover:bg-primary/10 active:scale-95 transition-all"
                            >
                              <Edit2 className="h-3 w-3" />
                            </button>
                            <button 
                              onClick={() => handleDeleteAthlete(ath.id)} 
                              className="h-7 w-7 rounded-md flex items-center justify-center text-subtle hover:text-rose-300 hover:bg-ribbon/10 active:scale-95 transition-all"
                            >
                              <Trash2 className="h-3 w-3" />
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}

              {filteredAthletes.length > 0 && (
                <p className="text-center text-[11px] text-subtle pb-4">
                  {filteredAthletes.length} dari {crownAthletes.length} atlit
                </p>
              )}
            </div>
          </TabsContent>

          <TabsContent value="ica" className="mt-0">
            <IcaTab rows={icaRows} error={icaError} onAction={handleIcaAction} />
          </TabsContent>

          <TabsContent value="users" className="mt-0">
            <Card className="border-border bg-card text-foreground">
              <CardHeader className="pb-3 border-b border-border px-4 sm:px-6">
                <div className="flex items-center justify-between">
                  <div>
                    <CardTitle className="text-base text-foreground flex items-center gap-2">
                      <Users className="h-4 w-4 text-[#F0606E]" />
                      Pengguna Aplikasi
                    </CardTitle>
                    <CardDescription className="text-subtle mt-1 text-xs">
                      Aksi Block/Delete berpengaruh ke akun Gorillatix
                    </CardDescription>
                  </div>
                  <Badge className="bg-secondary text-foreground/80 border border-border">
                    {isLoadingUsers ? "..." : `${usersList.length}`}
                  </Badge>
                </div>
              </CardHeader>
              <CardContent className="p-0">
                <div className="divide-y divide-border">
                  {isLoadingUsers ? (
                    <div className="p-8 text-center text-sm text-subtle">Memuat data...</div>
                  ) : usersList.length === 0 ? (
                    <div className="p-8 text-center text-sm text-subtle">Belum ada pengguna.</div>
                  ) : (
                    usersList.map((usr) => (
                      <div key={usr.uid} className="p-4 sm:px-6 space-y-3">
                        <div className="flex items-center gap-3">
                          {usr.photoURL ? (
                            <img src={usr.photoURL} alt="" className="h-10 w-10 rounded-full border border-border shrink-0" referrerPolicy="no-referrer" />
                          ) : (
                            <div className="h-10 w-10 rounded-full bg-secondary flex items-center justify-center text-sm font-bold text-muted-foreground shrink-0">
                              {usr.displayName?.[0]?.toUpperCase() || usr.email?.[0]?.toUpperCase()}
                            </div>
                          )}
                          <div className="flex-1 min-w-0">
                            <div className="flex items-center gap-2">
                              <p className="text-sm font-medium text-foreground truncate">
                                {usr.displayName || "No Name"}
                              </p>
                              {usr.email === "darmawanbayu1@gmail.com" && (
                                <span className="shrink-0 text-[10px] bg-ribbon/15 text-[#F0606E] px-1.5 py-0.5 rounded-full border border-ribbon/30 font-medium">OWNER</span>
                              )}
                              {usr.role === "admin" && usr.email !== "darmawanbayu1@gmail.com" && (
                                <span className="shrink-0 text-[10px] bg-primary/15 text-primary px-1.5 py-0.5 rounded-full border border-primary/30 font-medium">ADMIN</span>
                              )}
                            </div>
                            <p className="text-[11px] text-subtle truncate">{usr.email}</p>
                          </div>
                          {usr.disabled ? (
                            <span className="shrink-0 h-2 w-2 rounded-full bg-rose-500" title="Diblokir" />
                          ) : (
                            <span className="shrink-0 h-2 w-2 rounded-full bg-primary" title="Aktif" />
                          )}
                        </div>

                        <div className="flex items-center justify-between pl-[52px]">
                          <div className="text-[11px] text-subtle space-y-0.5">
                            <p>Join {new Date(usr.creationTime).toLocaleDateString('id-ID')}</p>
                            <p className="text-emerald-500/70">
                              Login {usr.lastLoginCrown ? new Date(usr.lastLoginCrown).toLocaleDateString('id-ID') : "baru saja"}
                            </p>
                          </div>
                          {usr.email !== "darmawanbayu1@gmail.com" && (
                            <div className="flex items-center gap-1.5">
                              <button
                                onClick={() => handleRoleChange(usr.uid, usr.role === "admin" ? "remove_admin" : "make_admin")}
                                disabled={actionLoading !== null}
                                className={`px-2.5 py-1.5 rounded-lg text-[11px] font-medium transition-all active:scale-95 border ${
                                  usr.role === "admin" 
                                    ? "text-primary border-primary/30 hover:bg-primary/10" 
                                    : "text-muted-foreground border-border hover:bg-secondary"
                                }`}
                              >
                                {usr.role === "admin" ? "Cabut Admin" : "Jadikan Admin"}
                              </button>
                              <button
                                onClick={() => handleRoleChange(usr.uid, usr.role === "viewer" ? "remove_viewer" : "make_viewer")}
                                disabled={actionLoading !== null}
                                className="px-2.5 py-1.5 rounded-lg text-[11px] font-medium text-violet-300 border border-violet-500/20 hover:bg-violet-500/10 transition-all active:scale-95"
                              >
                                {usr.role === "viewer" ? "Cabut Viewer" : "Jadikan Viewer"}
                              </button>
                              <button
                                onClick={() => handleUserAction(usr.uid, usr.disabled ? "unblock" : "block")}
                                disabled={actionLoading !== null}
                                className={`px-2.5 py-1.5 rounded-lg text-[11px] font-medium transition-all active:scale-95 border ${
                                  usr.disabled 
                                    ? "text-success border-success/25 hover:bg-emerald-500/10" 
                                    : "text-warning border-warning/25 hover:bg-amber-500/10"
                                }`}
                              >
                                {usr.disabled ? "Unblock" : "Block"}
                              </button>
                              <button
                                onClick={() => handleUserAction(usr.uid, "delete")}
                                disabled={actionLoading !== null}
                                className="px-2.5 py-1.5 rounded-lg text-[11px] font-medium text-[#F0606E] border border-ribbon/30 hover:bg-ribbon/10 transition-all active:scale-95"
                              >
                                Hapus
                              </button>
                            </div>
                          )}
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="logins" className="mt-0">
            <div className="space-y-4">
              <div className="rounded-xl border border-border bg-card p-4 space-y-2">
                <div className="flex items-start gap-2">
                  <MapPin className="h-4 w-4 text-success mt-0.5 shrink-0" />
                  <div className="space-y-1">
                    <p className="text-sm text-foreground font-medium">Lokasi presisi (opsional)</p>
                    <p className="text-xs text-muted-foreground">
                      Aktivitas login otomatis mencatat kota berdasarkan jaringan.
                      Kalau kamu ingin lokasimu tercatat lebih detail, kamu bisa
                      mengizinkan GPS. Sepenuhnya opsional dan bisa dimatikan kapan saja.
                    </p>
                  </div>
                </div>
                <div className="flex gap-2 pt-1">
                  {gpsShared ? (
                    <button
                      onClick={() => {
                        localStorage.removeItem("crown-share-gps-coords");
                        setGpsShared(false);
                        setGpsError("");
                      }}
                      className="px-3 py-2 rounded-lg text-xs font-medium text-[#F0606E] border border-ribbon/40 hover:bg-ribbon/10 transition-all"
                    >
                      Matikan berbagi GPS
                    </button>
                  ) : (
                    <button
                      onClick={() => {
                        setGpsError("");
                        if (!navigator.geolocation) {
                          setGpsError("Perangkat ini tidak mendukung GPS.");
                          return;
                        }
                        navigator.geolocation.getCurrentPosition(
                          (pos) => {
                            localStorage.setItem(
                              "crown-share-gps-coords",
                              JSON.stringify({
                                lat: pos.coords.latitude,
                                lng: pos.coords.longitude,
                                accuracy: pos.coords.accuracy,
                              })
                            );
                            setGpsShared(true);
                          },
                          () => setGpsError("Izin lokasi ditolak atau tidak tersedia.")
                        );
                      }}
                      className="px-3 py-2 rounded-lg text-xs font-medium text-success border border-success/30 hover:bg-emerald-500/10 transition-all"
                    >
                      Izinkan GPS
                    </button>
                  )}
                </div>
                {gpsError ? <p className="text-xs text-[#F0606E]">{gpsError}</p> : null}
              </div>

              {isAdmin ? (
                <Card className="bg-card border-border">
                  <CardHeader>
                    <CardTitle className="text-foreground text-base flex items-center gap-2">
                      <Clock className="h-4 w-4 text-success" />
                      Aktivitas Login Terakhir
                    </CardTitle>
                    <CardDescription className="text-muted-foreground text-xs">
                      100 kunjungan terakhir. Satu catatan per sesi.
                    </CardDescription>
                  </CardHeader>
                  <CardContent>
                    {loginLogs.length === 0 ? (
                      <p className="text-sm text-subtle py-6 text-center">Belum ada aktivitas tercatat.</p>
                    ) : (
                      <div className="space-y-2">
                        {loginLogs.map((log) => (
                          <div
                            key={log.id}
                            className="flex items-center justify-between gap-3 rounded-lg border border-white/8 bg-background px-3 py-2"
                          >
                            <div className="min-w-0">
                              <p className="text-sm text-foreground truncate">{log.name || log.email || "—"}</p>
                              <p className="text-[11px] text-muted-foreground truncate">{log.email}</p>
                            </div>
                            <div className="text-right shrink-0">
                              <p className="text-xs text-foreground/80">{formatLoginTime(log.loginAt)}</p>
                              <p className="text-[11px] text-subtle">
                                {log.city || "Lokasi tidak diketahui"}
                                {log.coords ? (
                                  <a
                                    href={`https://www.google.com/maps?q=${log.coords.lat},${log.coords.lng}`}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="ml-1.5 text-success hover:underline"
                                  >
                                    peta
                                  </a>
                                ) : null}
                              </p>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </CardContent>
                </Card>
              ) : (
                <p className="text-sm text-subtle py-6 text-center">
                  Daftar aktivitas hanya bisa dilihat admin.
                </p>
              )}
            </div>
          </TabsContent>
        </Tabs>
      </div>
    </main>
  );
}
