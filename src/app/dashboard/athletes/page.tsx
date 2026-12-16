"use client";

import { useCallback, useEffect, useState, useMemo } from "react";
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
import { summarizeArrears } from "@/lib/kas-payment";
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
const DIV_META: Record<string, { abbr: string; pill: string; sel: string; card: string; avatar: string; stat: string; num: string }> = {
  "All Girl": {
    abbr: "AG",
    pill: "bg-pink-500/15 text-pink-300 border border-pink-500/25",
    sel: "bg-pink-500/20 text-pink-300 border-pink-500/40 shadow-lg shadow-pink-500/5",
    card: "border-pink-500/15 bg-pink-500/[0.03] hover:bg-pink-500/[0.07] hover:border-pink-500/30",
    avatar: "bg-gradient-to-br from-pink-500/30 to-pink-600/20 text-pink-300 ring-1 ring-pink-500/20",
    stat: "border-pink-500/40 bg-pink-500/10 shadow-lg shadow-pink-500/5",
    num: "text-pink-300",
  },
  Coed: {
    abbr: "Coed",
    pill: "bg-sky-500/15 text-sky-300 border border-sky-500/25",
    sel: "bg-sky-500/20 text-sky-300 border-sky-500/40 shadow-lg shadow-sky-500/5",
    card: "border-sky-500/15 bg-sky-500/[0.03] hover:bg-sky-500/[0.07] hover:border-sky-500/30",
    avatar: "bg-gradient-to-br from-sky-500/30 to-sky-600/20 text-sky-300 ring-1 ring-sky-500/20",
    stat: "border-sky-500/40 bg-sky-500/10 shadow-lg shadow-sky-500/5",
    num: "text-sky-300",
  },
  C4: {
    abbr: "C4",
    pill: "bg-emerald-500/15 text-emerald-300 border border-emerald-500/25",
    sel: "bg-emerald-500/20 text-emerald-300 border-emerald-500/40 shadow-lg shadow-emerald-500/5",
    card: "border-emerald-500/15 bg-emerald-500/[0.03] hover:bg-emerald-500/[0.07] hover:border-emerald-500/30",
    avatar: "bg-gradient-to-br from-emerald-500/30 to-emerald-600/20 text-emerald-300 ring-1 ring-emerald-500/20",
    stat: "border-emerald-500/40 bg-emerald-500/10 shadow-lg shadow-emerald-500/5",
    num: "text-emerald-300",
  },
};
const DIV_UNSET = {
  abbr: "—",
  pill: "bg-slate-500/20 text-slate-400 border border-slate-500/20",
  sel: "",
  card: "border-white/8 bg-white/[0.03] hover:bg-white/[0.06] hover:border-white/15",
  avatar: "bg-gradient-to-br from-slate-500/30 to-slate-600/20 text-slate-400 ring-1 ring-slate-500/20",
  stat: "",
  num: "text-white",
};
const MULTI = {
  card: "border-purple-500/15 bg-purple-500/[0.03] hover:bg-purple-500/[0.07] hover:border-purple-500/30",
  avatar: "bg-gradient-to-br from-pink-500/30 to-sky-500/30 text-purple-300 ring-1 ring-purple-500/20",
};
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
    <span className={`inline-flex items-center rounded-full bg-slate-500/20 text-slate-400 border border-slate-500/20 font-medium ${size === "xs" ? "text-[10px] px-1.5 py-0.5" : "text-xs px-2 py-0.5"}`}>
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
  loaded,
  arrears,
}: {
  athleteId: string;
  kasExempt?: boolean;
  loaded: boolean;
  arrears: Map<string, { amount: number; sessions: number }>;
}) {
  // Belum dimuat: jangan tampilkan apa-apa supaya tidak ada badge "Lunas" palsu.
  // Atlet yang bebas kas sudah punya badge "Bebas Kas" sendiri.
  if (!loaded || kasExempt) return null;
  const a = arrears.get(athleteId);
  if (a) {
    return (
      <span className="mt-1 inline-flex items-center text-[9px] px-1.5 py-0.5 rounded-full bg-rose-500/15 text-rose-300 border border-rose-500/30 font-medium">
        Tunggakan Rp {a.amount.toLocaleString("id-ID")}
        {a.sessions > 1 ? ` · ${a.sessions}×` : ""}
      </span>
    );
  }
  return (
    <span className="mt-1 inline-flex items-center text-[9px] px-1.5 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-500/25 font-medium">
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
    <span className="mt-1 block text-[10px] text-slate-400 leading-tight">
      Kehadiran {a.hadirPct}% · Izin {a.izinPct}% · Alpa {a.alpaPct}%{" "}
      <span className="text-slate-500">({a.total} sesi sejak Okt 2026)</span>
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
  const [arrearsByAthlete, setArrearsByAthlete] = useState<Map<string, { amount: number; sessions: number }>>(new Map());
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
        setArrearsByAthlete(summarizeArrears(records));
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
      <main className="min-h-screen bg-[radial-gradient(ellipse_at_top,_var(--tw-gradient-stops))] from-slate-900 via-gray-900 to-black p-4 text-slate-100 flex items-center justify-center">
        <p className="text-slate-500">Akses ditolak. Halaman ini hanya untuk Administrator.</p>
      </main>
    );
  }

  return (
    <main className="min-h-screen bg-[radial-gradient(ellipse_at_top,_var(--tw-gradient-stops))] from-slate-900 via-gray-900 to-black p-3 text-slate-100 sm:p-6 lg:p-8">
      <div className="mx-auto max-w-5xl space-y-6">
        
        <div className="space-y-1 pt-2 pb-1">
          <div className="flex items-center gap-3">
            <div className="rounded-xl bg-gradient-to-br from-rose-500 to-rose-700 p-2.5 shadow-lg shadow-rose-500/20">
              <ShieldAlert className="h-5 w-5 text-white sm:h-6 sm:w-6" />
            </div>
            <h1 className="text-2xl font-bold tracking-tight text-white sm:text-3xl">
              Manajemen Athlete
            </h1>
          </div>
          <p className="text-xs text-slate-500 sm:text-sm pl-[52px]">
            Kelola pengguna aplikasi & daftar atlit latihan
          </p>
        </div>

        <Tabs defaultValue="athletes" className="w-full">
          <TabsList className="grid w-full grid-cols-2 sm:grid-cols-4 bg-black/40 border border-white/10 mb-4 p-1 h-auto">
            <TabsTrigger value="athletes" className="flex-1 data-[state=active]:bg-cyan-500/20 data-[state=active]:text-cyan-300 text-slate-400 text-xs sm:text-sm py-2">
              <UserPlus className="h-3.5 w-3.5 mr-1.5" />
              Daftar Atlit
            </TabsTrigger>
            <TabsTrigger value="users" className="flex-1 data-[state=active]:bg-rose-500/20 data-[state=active]:text-rose-300 text-slate-400 text-xs sm:text-sm py-2">
              <Users className="h-3.5 w-3.5 mr-1.5" />
              Pengguna App
            </TabsTrigger>
            <TabsTrigger value="logins" className="flex-1 data-[state=active]:bg-emerald-500/20 data-[state=active]:text-emerald-300 text-slate-400 text-xs sm:text-sm py-2">
              <Clock className="h-3.5 w-3.5 mr-1.5" />
              Aktivitas
            </TabsTrigger>
            <TabsTrigger value="ica" className="flex-1 data-[state=active]:bg-amber-500/20 data-[state=active]:text-amber-300 text-slate-400 text-xs sm:text-sm py-2">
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
                      ? "border-cyan-500/40 bg-cyan-500/10 shadow-lg shadow-cyan-500/5"
                      : "border-white/10 bg-white/5 hover:bg-white/10"
                  }`}
                >
                  <p className="text-2xl sm:text-3xl font-bold text-white">{divisionCounts.all}</p>
                  <p className="text-[10px] sm:text-xs text-slate-400 mt-0.5">Total</p>
                </button>
                {DIVISIONS.map(div => (
                  <button
                    key={div}
                    onClick={() => setFilterDivision(div)}
                    className={`rounded-xl border p-3 sm:p-4 text-center transition-all ${
                      filterDivision === div
                        ? divMeta(div).stat
                        : "border-white/10 bg-white/5 hover:bg-white/10"
                    }`}
                  >
                    <p className={`text-2xl sm:text-3xl font-bold ${divMeta(div).num}`}>{divisionCounts[div]}</p>
                    <p className="text-[10px] sm:text-xs text-slate-400 mt-0.5">{div}</p>
                  </button>
                ))}
              </div>

              <div className="flex items-center justify-between rounded-xl border border-white/10 bg-white/5 p-3">
                <span className="text-xs font-medium text-slate-400">Filter kota atlet</span>
                <select value={filterCity} onChange={(e) => setFilterCity(e.target.value)} aria-label="Filter kota atlet" className="rounded-lg border border-white/10 bg-black px-3 py-2 text-sm text-white">
                  <option value="all">Semua kota</option><option value="Bandung">Bandung</option><option value="Jakarta">Jakarta</option>
                </select>
              </div>

              {/* Filter tunggakan — untuk bersih-bersih atlit yang sudah tidak latihan */}
              <button
                onClick={() => setFilterArrearsOnly((v) => !v)}
                className={`w-full rounded-xl border p-3 flex items-center justify-between text-xs font-medium transition-all ${
                  filterArrearsOnly
                    ? "border-rose-500/40 bg-rose-500/10 text-rose-300"
                    : "border-white/10 bg-white/5 text-slate-400 hover:bg-white/10"
                }`}
              >
                <span>Hanya yang ada tunggakan kas</span>
                <span>{kasLoaded ? `${arrearsByAthlete.size} atlit` : "memuat…"}</span>
              </button>

              {!showAddForm ? (
                <button
                  onClick={() => setShowAddForm(true)}
                  className="w-full rounded-xl border-2 border-dashed border-white/10 hover:border-cyan-500/30 bg-transparent hover:bg-cyan-500/5 p-4 flex items-center justify-center gap-2 text-slate-400 hover:text-cyan-300 transition-all"
                >
                  <Plus className="h-4 w-4" />
                  <span className="text-sm font-medium">Tambah Atlit Baru</span>
                </button>
              ) : (
                <div className="rounded-xl border border-cyan-500/30 bg-cyan-500/5 p-4 space-y-3 animate-in fade-in slide-in-from-top-2 duration-200">
                  <div className="flex items-center justify-between">
                    <h3 className="text-sm font-semibold text-cyan-300">Tambah Atlit Baru</h3>
                    <button onClick={() => setShowAddForm(false)} className="text-slate-500 hover:text-slate-300 p-1 rounded-lg hover:bg-white/5 transition">
                      <X className="h-4 w-4" />
                    </button>
                  </div>
                  <Input
                    placeholder="Nama lengkap atlit..."
                    value={newAthleteName}
                    onChange={(e) => setNewAthleteName(e.target.value)}
                    onKeyDown={(e) => { if (e.key === "Enter") handleAddAthlete(); }}
                    className="bg-black/40 border-white/10 text-white h-11 text-sm"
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
                              : "bg-black/20 text-slate-400 border-white/10 hover:bg-white/5"
                          }`}
                        >
                          {div}
                        </button>
                      );
                    })}
                  </div>
                  <div className="space-y-1.5">
                    <p className="text-[11px] text-slate-500 font-medium uppercase tracking-wider">Gender</p>
                    <div className="flex gap-2">
                      {([["L", "♂ Laki-laki", "sky"], ["P", "♀ Perempuan", "pink"]] as const).map(([val, label, color]) => (
                        <button
                          key={val}
                          onClick={() => setNewAthleteGender(newAthleteGender === val ? "" : val)}
                          className={`flex-1 py-2 rounded-lg text-sm font-medium border transition-all ${
                            newAthleteGender === val
                              ? color === "sky"
                                ? "bg-sky-500/20 text-sky-300 border-sky-500/40"
                                : "bg-pink-500/20 text-pink-300 border-pink-500/40"
                              : "bg-black/20 text-slate-400 border-white/10 hover:bg-white/5"
                          }`}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  </div>
                  <select value={newAthleteCity} onChange={(e) => setNewAthleteCity(e.target.value)} className="h-9 w-full rounded-md border border-white/10 bg-black/40 px-3 text-sm text-white"><option value="">Pilih kota</option><option value="Bandung">Bandung</option><option value="Jakarta">Jakarta</option></select>
                  <div className="space-y-1.5">
                    <p className="text-[11px] text-slate-500 font-medium uppercase tracking-wider">Role</p>
                    <div className="flex gap-2">
                      {([["athlete", "🏃 Atlet"], ["coach", "🎓 Coach"]] as const).map(([val, label]) => (
                        <button
                          key={val}
                          onClick={() => setNewAthleteRole(val)}
                          className={`flex-1 py-2 rounded-lg text-sm font-medium border transition-all ${
                            newAthleteRole === val
                              ? val === "coach"
                                ? "bg-amber-500/20 text-amber-300 border-amber-500/40"
                                : "bg-emerald-500/20 text-emerald-300 border-emerald-500/40"
                              : "bg-black/20 text-slate-400 border-white/10 hover:bg-white/5"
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
                    className="w-full bg-cyan-600 hover:bg-cyan-500 text-white h-11 font-medium disabled:opacity-40"
                  >
                    <Plus className="h-4 w-4 mr-1.5" />
                    Tambah Atlit
                  </Button>
                </div>
              )}

              {filteredAthletes.length === 0 ? (
                <div className="rounded-xl border border-white/10 bg-white/5 p-8 text-center">
                  <Users className="h-8 w-8 text-slate-600 mx-auto mb-2" />
                  <p className="text-sm text-slate-500">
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
                          ? "border-cyan-500/40 bg-cyan-500/5 col-span-2 sm:col-span-3 md:col-span-2"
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
                            className="bg-black/40 border-white/10 text-white h-9 text-sm"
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
                                      : "bg-black/20 text-slate-500 border-white/10"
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
                                    ? color === "sky"
                                      ? "bg-sky-500/20 text-sky-300 border-sky-500/40"
                                      : "bg-pink-500/20 text-pink-300 border-pink-500/40"
                                    : "bg-black/20 text-slate-500 border-white/10"
                                }`}
                              >
                                {label}
                              </button>
                            ))}
                          </div>
                          <select value={editingAthleteCity} onChange={(e) => setEditingAthleteCity(e.target.value)} className="h-8 w-full rounded-md border border-white/10 bg-black/40 px-2 text-xs text-white"><option value="">Pilih kota</option><option value="Bandung">Bandung</option><option value="Jakarta">Jakarta</option></select>
                          <div className="flex gap-1.5">
                            {([["athlete", "🏃 Atlet"], ["coach", "🎓 Coach"]] as const).map(([val, label]) => (
                              <button
                                key={val}
                                onClick={() => setEditingAthleteRole(val)}
                                className={`flex-1 py-1.5 rounded-lg text-xs font-medium border transition-all ${
                                  editingAthleteRole === val
                                    ? val === "coach"
                                      ? "bg-amber-500/20 text-amber-300 border-amber-500/40"
                                      : "bg-emerald-500/20 text-emerald-300 border-emerald-500/40"
                                    : "bg-black/20 text-slate-500 border-white/10"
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
                              className="flex-1 bg-emerald-600 hover:bg-emerald-500 text-white h-8 text-xs"
                            >
                              <Check className="h-3 w-3 mr-1" />
                              Simpan
                            </Button>
                            <Button 
                              onClick={() => setEditingAthleteId(null)} 
                              size="sm" 
                              variant="outline" 
                              className="h-8 text-xs border-white/10 text-slate-400 hover:text-white hover:bg-white/5 px-3"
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
                          
                          <p className="text-xs font-medium text-white truncate w-full leading-tight" title={icaByUid.get(ath.id)?.icaName || ath.name}>{icaByUid.get(ath.id)?.icaName || ath.name}</p>
                          {icaByUid.get(ath.id)?.icaName && icaByUid.get(ath.id)?.icaName !== ath.name && <p className="w-full truncate text-[10px] text-slate-500" title={ath.name}>{ath.name}</p>}
                          {icaByUid.get(ath.id)?.birthDate && <p className="text-[10px] text-slate-400">Lahir {formatDateId(icaByUid.get(ath.id)!.birthDate)}</p>}
                          {icaRows && !icaByUid.has(ath.id) && <p className="text-[10px] text-amber-300/80">Belum isi ID ICA</p>}
                          
                          <div className="mt-1.5 flex items-center gap-1 flex-wrap justify-center">
                            <DivisionPills divisions={ath.divisions} size="xs" />
                            {ath.gender && (
                              <span className={`inline-flex items-center rounded-full font-medium text-[10px] px-1.5 py-0.5 border ${
                                ath.gender === "L"
                                  ? "bg-sky-500/15 text-sky-300 border-sky-500/25"
                                  : "bg-pink-500/15 text-pink-300 border-pink-500/25"
                              }`}>
                                {ath.gender === "L" ? "♂" : "♀"}
                              </span>
                            )}
                            {ath.city && <span className="inline-flex items-center rounded-full border border-white/10 bg-white/5 px-1.5 py-0.5 text-[10px] text-slate-300">{ath.city}</span>}
                          </div>

                          {ath.role === "coach" && (
                            <span className="mt-1 inline-flex items-center text-[9px] px-1.5 py-0.5 rounded-full bg-amber-500/15 text-amber-400 border border-amber-500/20 font-medium">
                              🎓 Coach
                            </span>
                          )}

                          {ath.kasExempt && (
                            <span className="mt-1 inline-flex items-center text-[9px] px-1.5 py-0.5 rounded-full bg-amber-500/15 text-amber-400 border border-amber-500/20 font-medium">
                              Bebas Kas
                            </span>
                          )}

                          {ath.vakum && (
                            <span className="mt-1 inline-flex items-center text-[9px] px-1.5 py-0.5 rounded-full bg-violet-500/15 text-violet-300 border border-violet-500/30 font-medium">
                              Vakum
                            </span>
                          )}

                          <KasArrearsBadge athleteId={ath.id} kasExempt={ath.kasExempt} loaded={kasLoaded} arrears={arrearsByAthlete} />
                          <AttendanceLine athleteId={ath.id} loaded={kasLoaded} attendance={attendanceByAthlete} />

                          {ath.coachFeeExempt && (
                            <span className="mt-1 inline-flex items-center text-[9px] px-1.5 py-0.5 rounded-full bg-cyan-500/15 text-cyan-400 border border-cyan-500/20 font-medium">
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
                                  ? "text-amber-400 bg-amber-500/10 hover:bg-amber-500/20" 
                                  : "text-slate-500 hover:text-amber-300 hover:bg-amber-500/10"
                              }`}
                            >
                              <span className="text-[9px] font-bold leading-none">Kas</span>
                            </button>
                            <button 
                              onClick={() => handleToggleCoachExempt(ath.id, !!ath.coachFeeExempt)}
                              title={ath.coachFeeExempt ? "Wajib Iuran Pelatih" : "Bebas Iuran Pelatih"}
                              className={`h-7 w-7 rounded-md flex items-center justify-center active:scale-95 transition-all ${
                                ath.coachFeeExempt 
                                  ? "text-cyan-400 bg-cyan-500/10 hover:bg-cyan-500/20" 
                                  : "text-slate-500 hover:text-cyan-300 hover:bg-cyan-500/10"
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
                                  : "text-slate-500 hover:text-violet-300 hover:bg-violet-500/10"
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
                              className="h-7 w-7 rounded-md flex items-center justify-center text-slate-500 hover:text-cyan-300 hover:bg-cyan-500/10 active:scale-95 transition-all"
                            >
                              <Edit2 className="h-3 w-3" />
                            </button>
                            <button 
                              onClick={() => handleDeleteAthlete(ath.id)} 
                              className="h-7 w-7 rounded-md flex items-center justify-center text-slate-500 hover:text-rose-300 hover:bg-rose-500/10 active:scale-95 transition-all"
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
                <p className="text-center text-[11px] text-slate-600 pb-4">
                  {filteredAthletes.length} dari {crownAthletes.length} atlit
                </p>
              )}
            </div>
          </TabsContent>

          <TabsContent value="ica" className="mt-0">
            <IcaTab rows={icaRows} error={icaError} onAction={handleIcaAction} />
          </TabsContent>

          <TabsContent value="users" className="mt-0">
            <Card className="border-white/10 bg-white/5 backdrop-blur-md shadow-xl text-slate-100">
              <CardHeader className="pb-3 border-b border-white/5 px-4 sm:px-6">
                <div className="flex items-center justify-between">
                  <div>
                    <CardTitle className="text-base text-white flex items-center gap-2">
                      <Users className="h-4 w-4 text-rose-400" />
                      Pengguna Aplikasi
                    </CardTitle>
                    <CardDescription className="text-slate-500 mt-1 text-xs">
                      Aksi Block/Delete berpengaruh ke akun Gorillatix
                    </CardDescription>
                  </div>
                  <Badge className="bg-white/10 text-slate-300 border border-white/10">
                    {isLoadingUsers ? "..." : `${usersList.length}`}
                  </Badge>
                </div>
              </CardHeader>
              <CardContent className="p-0">
                <div className="divide-y divide-white/5">
                  {isLoadingUsers ? (
                    <div className="p-8 text-center text-sm text-slate-500">Memuat data...</div>
                  ) : usersList.length === 0 ? (
                    <div className="p-8 text-center text-sm text-slate-500">Belum ada pengguna.</div>
                  ) : (
                    usersList.map((usr) => (
                      <div key={usr.uid} className="p-4 sm:px-6 space-y-3">
                        <div className="flex items-center gap-3">
                          {usr.photoURL ? (
                            <img src={usr.photoURL} alt="" className="h-10 w-10 rounded-full border border-white/10 shrink-0" referrerPolicy="no-referrer" />
                          ) : (
                            <div className="h-10 w-10 rounded-full bg-slate-800 flex items-center justify-center text-sm font-bold text-slate-400 shrink-0">
                              {usr.displayName?.[0]?.toUpperCase() || usr.email?.[0]?.toUpperCase()}
                            </div>
                          )}
                          <div className="flex-1 min-w-0">
                            <div className="flex items-center gap-2">
                              <p className="text-sm font-medium text-white truncate">
                                {usr.displayName || "No Name"}
                              </p>
                              {usr.email === "darmawanbayu1@gmail.com" && (
                                <span className="shrink-0 text-[10px] bg-rose-500/20 text-rose-400 px-1.5 py-0.5 rounded-full border border-rose-500/20 font-medium">OWNER</span>
                              )}
                              {usr.role === "admin" && usr.email !== "darmawanbayu1@gmail.com" && (
                                <span className="shrink-0 text-[10px] bg-cyan-500/20 text-cyan-400 px-1.5 py-0.5 rounded-full border border-cyan-500/20 font-medium">ADMIN</span>
                              )}
                            </div>
                            <p className="text-[11px] text-slate-500 truncate">{usr.email}</p>
                          </div>
                          {usr.disabled ? (
                            <span className="shrink-0 h-2 w-2 rounded-full bg-rose-500" title="Diblokir" />
                          ) : (
                            <span className="shrink-0 h-2 w-2 rounded-full bg-emerald-500" title="Aktif" />
                          )}
                        </div>

                        <div className="flex items-center justify-between pl-[52px]">
                          <div className="text-[11px] text-slate-500 space-y-0.5">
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
                                    ? "text-cyan-400 border-cyan-500/20 hover:bg-cyan-500/10" 
                                    : "text-slate-400 border-white/10 hover:bg-white/5"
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
                                    ? "text-emerald-400 border-emerald-500/20 hover:bg-emerald-500/10" 
                                    : "text-amber-400 border-amber-500/20 hover:bg-amber-500/10"
                                }`}
                              >
                                {usr.disabled ? "Unblock" : "Block"}
                              </button>
                              <button
                                onClick={() => handleUserAction(usr.uid, "delete")}
                                disabled={actionLoading !== null}
                                className="px-2.5 py-1.5 rounded-lg text-[11px] font-medium text-rose-400 border border-rose-500/20 hover:bg-rose-500/10 transition-all active:scale-95"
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
              <div className="rounded-xl border border-white/10 bg-white/5 p-4 space-y-2">
                <div className="flex items-start gap-2">
                  <MapPin className="h-4 w-4 text-emerald-300 mt-0.5 shrink-0" />
                  <div className="space-y-1">
                    <p className="text-sm text-white font-medium">Lokasi presisi (opsional)</p>
                    <p className="text-xs text-slate-400">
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
                      className="px-3 py-2 rounded-lg text-xs font-medium text-rose-300 border border-rose-500/30 hover:bg-rose-500/10 transition-all"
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
                      className="px-3 py-2 rounded-lg text-xs font-medium text-emerald-300 border border-emerald-500/30 hover:bg-emerald-500/10 transition-all"
                    >
                      Izinkan GPS
                    </button>
                  )}
                </div>
                {gpsError ? <p className="text-xs text-rose-400">{gpsError}</p> : null}
              </div>

              {isAdmin ? (
                <Card className="bg-white/5 border-white/10">
                  <CardHeader>
                    <CardTitle className="text-white text-base flex items-center gap-2">
                      <Clock className="h-4 w-4 text-emerald-300" />
                      Aktivitas Login Terakhir
                    </CardTitle>
                    <CardDescription className="text-slate-400 text-xs">
                      100 kunjungan terakhir. Satu catatan per sesi.
                    </CardDescription>
                  </CardHeader>
                  <CardContent>
                    {loginLogs.length === 0 ? (
                      <p className="text-sm text-slate-500 py-6 text-center">Belum ada aktivitas tercatat.</p>
                    ) : (
                      <div className="space-y-2">
                        {loginLogs.map((log) => (
                          <div
                            key={log.id}
                            className="flex items-center justify-between gap-3 rounded-lg border border-white/8 bg-black/20 px-3 py-2"
                          >
                            <div className="min-w-0">
                              <p className="text-sm text-white truncate">{log.name || log.email || "—"}</p>
                              <p className="text-[11px] text-slate-400 truncate">{log.email}</p>
                            </div>
                            <div className="text-right shrink-0">
                              <p className="text-xs text-slate-300">{formatLoginTime(log.loginAt)}</p>
                              <p className="text-[11px] text-slate-500">
                                {log.city || "Lokasi tidak diketahui"}
                                {log.coords ? (
                                  <a
                                    href={`https://www.google.com/maps?q=${log.coords.lat},${log.coords.lng}`}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="ml-1.5 text-emerald-400 hover:underline"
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
                <p className="text-sm text-slate-500 py-6 text-center">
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
