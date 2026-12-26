"use client";

import { useEffect, useMemo, useState } from "react";
import { useAuth } from "@/lib/auth-context";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  MapPin,
  CheckCircle2,
  XCircle,
  Loader2,
  Navigation,
  Clock,
  X,
} from "lucide-react";
import {
  collection,
  addDoc,
  getDocs,
  deleteDoc,
  doc,
  query,
  where,
  serverTimestamp,
  Timestamp,
} from "firebase/firestore";
import { db } from "@/lib/firebase";

const glassCardClass =
  "border-border bg-card";

// --- Types ---
type TrainingLocation = {
  id: string;
  name: string;
  lat: number;
  lng: number;
  radius: number;
  mapsUrl?: string;
  isDefault?: boolean;
};

type AttendanceRecord = {
  id: string;
  athleteUid: string;
  athleteName: string;
  athleteEmail: string;
  date: string;
  timestamp: Date | null;
  lat: number;
  lng: number;
  distance: number;
  locationName?: string;
};

// --- Helpers ---
function getDistanceMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371000;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLng = ((lng2 - lng1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function getTodayStr() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function parseRecord(d: { id: string; data: () => Record<string, unknown> }): AttendanceRecord {
  const data = d.data();
  return {
    id: d.id,
    athleteUid: (data.athleteUid as string) ?? "",
    athleteName: (data.athleteName as string) ?? "",
    athleteEmail: (data.athleteEmail as string) ?? "",
    date: (data.date as string) ?? "",
    timestamp: data.timestamp instanceof Timestamp ? data.timestamp.toDate() : null,
    lat: (data.lat as number) ?? 0,
    lng: (data.lng as number) ?? 0,
    distance: (data.distance as number) ?? 0,
    locationName: (data.locationName as string) || undefined,
  };
}

// --- Component ---
export default function AbsensiPage() {
  const { user, isAdmin, loading: authLoading } = useAuth();

  // Location state (from Firestore)
  const [locations, setLocations] = useState<TrainingLocation[]>([]);
  const [locationsLoading, setLocationsLoading] = useState(true);
  const [activeIdx, setActiveIdx] = useState(0);
  const [showLocManager, setShowLocManager] = useState(false);
  const [newLoc, setNewLoc] = useState({ name: "", lat: "", lng: "", radius: "1000", maps: "" });
  const [detecting, setDetecting] = useState(false);
  const [savingLoc, setSavingLoc] = useState(false);

  // Attendance state
  const [checking, setChecking] = useState(false);
  const [result, setResult] = useState<{ success: boolean; message: string; distance?: number } | null>(null);
  const [todayRecords, setTodayRecords] = useState<AttendanceRecord[]>([]);
  const [monthRecords, setMonthRecords] = useState<AttendanceRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [alreadyCheckedIn, setAlreadyCheckedIn] = useState(false);

  const todayStr = getTodayStr();
  const activeLoc = locations[activeIdx] || locations[0];
  const now = new Date();

  // Load locations from Firestore — wait for auth to be ready first
  useEffect(() => {
    if (authLoading) return; // Don't query until auth state is resolved
    const loadLocations = async () => {
      setLocationsLoading(true);
      try {
        const snap = await getDocs(collection(db, "crown-locations"));
        const locs = snap.docs.map((d) => {
          const data = d.data();
          return {
            id: d.id,
            name: (data.name as string) ?? "",
            lat: (data.lat as number) ?? 0,
            lng: (data.lng as number) ?? 0,
            radius: (data.radius as number) ?? 200,
            mapsUrl: (data.mapsUrl as string) || undefined,
            isDefault: (data.isDefault as boolean) || false,
          } as TrainingLocation;
        });

        if (locs.length === 0) {
          // Seed default location if none exist
          const docRef = await addDoc(collection(db, "crown-locations"), {
            name: "Crown Allstar Cheerleading",
            lat: -6.9164893,
            lng: 107.624465,
            radius: 1000,
            mapsUrl: "https://maps.app.goo.gl/rrZPnXS51HhDQvbs7",
            isDefault: true,
          });
          setLocations([{
            id: docRef.id,
            name: "Crown Allstar Cheerleading",
            lat: -6.9164893,
            lng: 107.624465,
            radius: 1000,
            mapsUrl: "https://maps.app.goo.gl/rrZPnXS51HhDQvbs7",
            isDefault: true,
          }]);
        } else {
          setLocations(locs);
        }
      } catch (err) {
        console.error("Failed to load locations:", err);
        // Fallback
        setLocations([{
          id: "fallback",
          name: "Crown Allstar Cheerleading",
          lat: -6.9164893,
          lng: 107.624465,
          radius: 1000,
          mapsUrl: "https://maps.app.goo.gl/rrZPnXS51HhDQvbs7",
        }]);
      }
      setLocationsLoading(false);
    };
    loadLocations();
  }, [authLoading]);

  // Load attendance — wait for auth
  useEffect(() => {
    if (authLoading) return;
    const load = async () => {
      setLoading(true);
      try {
        const todayQ = query(collection(db, "crown-attendance"), where("date", "==", todayStr));
        const todaySnap = await getDocs(todayQ);
        const todayData = todaySnap.docs.map(parseRecord).sort((a, b) => (b.timestamp?.getTime() ?? 0) - (a.timestamp?.getTime() ?? 0));
        setTodayRecords(todayData);
        if (user) setAlreadyCheckedIn(todayData.some((r) => r.athleteUid === user.uid));

        const monthStart = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-01`;
        const monthEnd = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-31`;
        const monthQ = query(collection(db, "crown-attendance"), where("date", ">=", monthStart), where("date", "<=", monthEnd));
        const monthSnap = await getDocs(monthQ);
        setMonthRecords(monthSnap.docs.map(parseRecord).sort((a, b) => b.date.localeCompare(a.date)));
      } catch (err) {
        console.error("Failed to load attendance:", err);
      }
      setLoading(false);
    };
    load();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [todayStr, user?.uid, authLoading]);

  const handleCheckIn = async () => {
    if (!user || !activeLoc) return;
    setChecking(true);
    setResult(null);
    try {
      const pos = await new Promise<GeolocationPosition>((resolve, reject) => {
        navigator.geolocation.getCurrentPosition(resolve, reject, { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 });
      });
      const { latitude, longitude } = pos.coords;
      const distance = getDistanceMeters(latitude, longitude, activeLoc.lat, activeLoc.lng);

      if (distance <= activeLoc.radius) {
        await addDoc(collection(db, "crown-attendance"), {
          athleteUid: user.uid,
          athleteName: user.displayName || "",
          athleteEmail: user.email || "",
          date: todayStr,
          timestamp: serverTimestamp(),
          lat: latitude,
          lng: longitude,
          distance: Math.round(distance),
          locationName: activeLoc.name,
        });
        setResult({ success: true, message: `Absensi berhasil! Jarak: ${Math.round(distance)}m dari ${activeLoc.name}.`, distance: Math.round(distance) });
        setAlreadyCheckedIn(true);
        // Refresh
        const snap = await getDocs(query(collection(db, "crown-attendance"), where("date", "==", todayStr)));
        setTodayRecords(snap.docs.map(parseRecord).sort((a, b) => (b.timestamp?.getTime() ?? 0) - (a.timestamp?.getTime() ?? 0)));
      } else {
        const over = Math.round(distance) - activeLoc.radius;
        setResult({ success: false, message: `Lokasi terlalu jauh! Jarak kamu ${Math.round(distance)}m dari ${activeLoc.name} (max ${activeLoc.radius}m). Kamu ${over}m di luar radius.`, distance: Math.round(distance) });
      }
    } catch (err: unknown) {
      const geoErr = err as GeolocationPositionError;
      const msgs: Record<number, string> = {
        1: "Akses lokasi ditolak. Izinkan lokasi di browser untuk absen.",
        2: "Tidak bisa mendapatkan lokasi. Pastikan GPS aktif.",
        3: "Timeout mendapatkan lokasi. Coba lagi.",
      };
      setResult({ success: false, message: msgs[geoErr?.code] || "Gagal absen. Coba lagi." });
    }
    setChecking(false);
  };

  // Location management (Firestore)
  const addLocation = async () => {
    if (!newLoc.name || !newLoc.lat || !newLoc.lng) return;
    setSavingLoc(true);
    try {
      const docRef = await addDoc(collection(db, "crown-locations"), {
        name: newLoc.name,
        lat: parseFloat(newLoc.lat),
        lng: parseFloat(newLoc.lng),
        radius: parseInt(newLoc.radius) || 1000,
        mapsUrl: newLoc.maps || null,
        isDefault: false,
      });
      setLocations([...locations, {
        id: docRef.id,
        name: newLoc.name,
        lat: parseFloat(newLoc.lat),
        lng: parseFloat(newLoc.lng),
        radius: parseInt(newLoc.radius) || 1000,
        mapsUrl: newLoc.maps || undefined,
      }]);
      setNewLoc({ name: "", lat: "", lng: "", radius: "1000", maps: "" });
    } catch (err) {
      console.error("Failed to add location:", err);
      alert("Gagal menyimpan lokasi.");
    }
    setSavingLoc(false);
  };

  const removeLocation = async (i: number) => {
    if (locations.length <= 1) return;
    const loc = locations[i];
    try {
      await deleteDoc(doc(db, "crown-locations", loc.id));
      const newLocs = locations.filter((_, idx) => idx !== i);
      setLocations(newLocs);
      if (activeIdx >= newLocs.length) setActiveIdx(0);
    } catch (err) {
      console.error("Failed to remove location:", err);
    }
  };

  const detectMyLocation = () => {
    setDetecting(true);
    navigator.geolocation.getCurrentPosition(
      (p) => { setNewLoc((prev) => ({ ...prev, lat: p.coords.latitude.toFixed(7), lng: p.coords.longitude.toFixed(7) })); setDetecting(false); },
      () => { setDetecting(false); alert("Gagal mendapatkan lokasi."); },
      { enableHighAccuracy: true, timeout: 15000 }
    );
  };

  // Monthly summary
  const monthSummary = useMemo(() => {
    const map = new Map<string, { name: string; count: number }>();
    monthRecords.forEach((r) => {
      const e = map.get(r.athleteUid);
      if (e) e.count++;
      else map.set(r.athleteUid, { name: r.athleteName, count: 1 });
    });
    return Array.from(map.values()).sort((a, b) => b.count - a.count);
  }, [monthRecords]);

  if (authLoading || locationsLoading) {
    return (
      <main className="flex min-h-screen items-center justify-center">
        <div className="flex flex-col items-center gap-4">
          <div className="h-10 w-10 animate-spin rounded-full border-2 border-border border-t-emerald-400" />
          <p className="text-sm text-muted-foreground">{authLoading ? "Memeriksa login..." : "Memuat lokasi..."}</p>
        </div>
      </main>
    );
  }

  return (
    <main className="min-h-screen p-4 text-foreground sm:p-6">
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-6">

        <header className={`flex flex-wrap items-center justify-between gap-4 rounded-2xl border p-6 ${glassCardClass}`}>
          <div className="flex items-center gap-4">
            <div className="flex h-12 w-12 items-center justify-center rounded-xl to-green-600 shadow-emerald-500/20">
              <MapPin className="h-6 w-6 text-foreground" />
            </div>
            <div>
              <h1 className="display text-4xl text-foreground md:text-5xl">Absensi Latihan</h1>
              <p className="text-sm text-muted-foreground">{activeLoc?.name ?? "Memuat..."} • Radius {activeLoc?.radius ?? 0}m</p>
            </div>
          </div>
          <Badge className="bg-secondary text-foreground text-sm px-3 py-1">
            📅 {now.toLocaleDateString("id-ID", { weekday: "long", day: "numeric", month: "long", year: "numeric" })}
          </Badge>
        </header>

        <Card className={glassCardClass}>
          <CardHeader>
            <CardTitle className="text-foreground">📍 Absen Sekarang</CardTitle>
            <CardDescription className="text-muted-foreground">Pastikan kamu berada di lokasi latihan dan GPS aktif.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {alreadyCheckedIn ? (
              <div className="flex items-center gap-3 rounded-xl border border-success/30 bg-success/10 p-4">
                <CheckCircle2 className="h-8 w-8 text-success flex-shrink-0" />
                <div>
                  <p className="font-semibold text-success">Kamu sudah absen hari ini! ✅</p>
                  <p className="text-sm text-muted-foreground">Terima kasih, semangat latihan!</p>
                </div>
              </div>
            ) : (
              <Button
                onClick={handleCheckIn}
                disabled={checking || !user || !activeLoc}
                className="w-full to-green-600 py-6 text-lg font-bold text-foreground shadow-emerald-500/20 hover:from-emerald-700 hover:to-green-700 active:scale-[0.98] transition-all disabled:opacity-50"
              >
                {checking ? (
                  <><Loader2 className="mr-2 h-5 w-5 animate-spin" /> Mengecek Lokasi...</>
                ) : (
                  <><Navigation className="mr-2 h-5 w-5" /> Absen Sekarang</>
                )}
              </Button>
            )}

            {result && (
              <div className={`flex items-start gap-3 rounded-xl border p-4 ${result.success ? "border-success/30 bg-success/10" : "border-ribbon/40 bg-ribbon/10"}`}>
                {result.success ? <CheckCircle2 className="h-6 w-6 text-success flex-shrink-0 mt-0.5" /> : <XCircle className="h-6 w-6 text-[#F0606E] flex-shrink-0 mt-0.5" />}
                <div>
                  <p className={`font-medium ${result.success ? "text-success" : "text-[#F0606E]"}`}>{result.message}</p>
                  {result.distance !== undefined && !result.success && (
                    <p className="mt-1 text-xs text-muted-foreground">Kamu perlu berada dalam {activeLoc?.radius}m dari {activeLoc?.name}.</p>
                  )}
                </div>
              </div>
            )}

            {locations.length > 1 && (
              <div className="space-y-2">
                <p className="text-xs font-medium text-muted-foreground">Pilih Lokasi Latihan:</p>
                <div className="flex flex-wrap gap-2">
                  {locations.map((loc, i) => (
                    <button key={loc.id} onClick={() => setActiveIdx(i)}
                      className={`flex items-center gap-2 rounded-xl border px-3 py-2 text-xs transition-all ${i === activeIdx ? "border-cyan-400/50 bg-primary/10 text-primary-hover" : "border-border bg-card text-muted-foreground hover:bg-white/[0.08]"}`}
                    >
                      <MapPin className="h-3 w-3" /> {loc.name}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {activeLoc && (
              <div className="flex items-center gap-2 rounded-lg border border-border bg-card px-4 py-3">
                <MapPin className="h-4 w-4 text-primary" />
                <span className="text-xs text-muted-foreground">{activeLoc.name} • {activeLoc.lat.toFixed(4)}, {activeLoc.lng.toFixed(4)} • {activeLoc.radius}m</span>
                {activeLoc.mapsUrl && (
                  <a href={activeLoc.mapsUrl} target="_blank" rel="noopener noreferrer" className="ml-auto text-xs text-primary hover:underline">Buka Maps →</a>
                )}
              </div>
            )}

            {isAdmin && (
              <div className="space-y-3">
                <button onClick={() => setShowLocManager(!showLocManager)} className="text-xs text-subtle hover:text-foreground transition-colors">
                  {showLocManager ? "▲ Tutup" : "⚙️ Kelola Lokasi"}
                </button>
                {showLocManager && (
                  <div className="space-y-3 rounded-xl border border-border bg-card p-4">
                    <p className="text-xs font-medium text-foreground/80">Lokasi Tersimpan ({locations.length}):</p>
                    {locations.map((loc, i) => (
                      <div key={loc.id} className="flex items-center justify-between gap-2 rounded-lg border border-border bg-card px-3 py-2">
                        <span className={`text-xs ${i === activeIdx ? "text-primary-hover" : "text-muted-foreground"}`}>
                          {i === activeIdx && "✓ "}{loc.name} ({loc.lat.toFixed(4)}, {loc.lng.toFixed(4)}) • {loc.radius}m
                        </span>
                        {locations.length > 1 && (
                          <button onClick={() => removeLocation(i)} className="text-subtle hover:text-rose-400 transition-colors p-1">
                            <X className="h-3 w-3" />
                          </button>
                        )}
                      </div>
                    ))}
                    <div className="border-t border-border pt-3 space-y-2">
                      <p className="text-xs font-medium text-foreground/80">Tambah Lokasi Baru:</p>
                      <Input placeholder="Nama lokasi..." value={newLoc.name} onChange={(e) => setNewLoc({ ...newLoc, name: e.target.value })} className="border-border bg-card text-foreground text-xs [color-scheme:dark]" />
                      <div className="flex gap-2">
                        <Input placeholder="Latitude" value={newLoc.lat} onChange={(e) => setNewLoc({ ...newLoc, lat: e.target.value })} className="border-border bg-card text-foreground text-xs" />
                        <Input placeholder="Longitude" value={newLoc.lng} onChange={(e) => setNewLoc({ ...newLoc, lng: e.target.value })} className="border-border bg-card text-foreground text-xs" />
                        <Button variant="ghost" size="sm" onClick={detectMyLocation} disabled={detecting} className="text-xs text-primary hover:bg-secondary flex-shrink-0">
                          {detecting ? <Loader2 className="h-3 w-3 animate-spin" /> : "📍 Deteksi"}
                        </Button>
                      </div>
                      <div className="flex gap-2">
                        <Input placeholder="Radius (meter)" value={newLoc.radius} onChange={(e) => setNewLoc({ ...newLoc, radius: e.target.value })} className="border-border bg-card text-foreground text-xs max-w-[120px]" />
                        <Input placeholder="Google Maps URL (opsional)" value={newLoc.maps} onChange={(e) => setNewLoc({ ...newLoc, maps: e.target.value })} className="border-border bg-card text-foreground text-xs" />
                      </div>
                      <Button onClick={addLocation} disabled={!newLoc.name || !newLoc.lat || !newLoc.lng || savingLoc} className="bg-primary hover:bg-cyan-700 text-primary-foreground text-xs w-full">
                        {savingLoc ? <><Loader2 className="mr-1 h-3 w-3 animate-spin" /> Menyimpan...</> : "Tambah Lokasi"}
                      </Button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </CardContent>
        </Card>

        <Card className={glassCardClass}>
          <CardHeader>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <CardTitle className="text-foreground">✅ Absensi Hari Ini</CardTitle>
                <CardDescription className="text-muted-foreground">{todayRecords.length} athlete sudah absen</CardDescription>
              </div>
              <Badge className="bg-success/15 text-success">{todayRecords.length} hadir</Badge>
            </div>
          </CardHeader>
          <CardContent>
            {loading ? (
              <p className="text-sm text-muted-foreground">Memuat...</p>
            ) : todayRecords.length === 0 ? (
              <p className="py-4 text-center text-sm text-subtle">Belum ada yang absen hari ini.</p>
            ) : (
              <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {todayRecords.map((record) => (
                  <div key={record.id} className="flex items-center gap-3 rounded-xl border border-border bg-card p-3">
                    <div className="flex h-10 w-10 items-center justify-center rounded-full to-green-600 text-sm font-bold text-foreground">
                      {record.athleteName.split(" ").map((n) => n[0]).join("").slice(0, 2).toUpperCase()}
                    </div>
                    <div className="flex-1 min-w-0">
                      <p className="truncate font-medium text-foreground text-sm">{record.athleteName}</p>
                      <div className="flex items-center gap-2 text-[11px] text-muted-foreground">
                        <Clock className="h-3 w-3" />
                        {record.timestamp ? record.timestamp.toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" }) : "-"}
                        <span>•</span>
                        <span>{record.distance}m</span>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>

        <Card className={glassCardClass}>
          <CardHeader>
            <CardTitle className="text-foreground">📊 Rekap Absensi Bulan Ini</CardTitle>
            <CardDescription className="text-muted-foreground">
              {now.toLocaleDateString("id-ID", { month: "long", year: "numeric" })}
            </CardDescription>
          </CardHeader>
          <CardContent>
            {loading ? (
              <p className="text-sm text-muted-foreground">Memuat...</p>
            ) : monthSummary.length === 0 ? (
              <p className="py-4 text-center text-sm text-subtle">Belum ada data absensi bulan ini.</p>
            ) : (
              <div className="overflow-x-auto">
                <Table className="min-w-[400px] text-foreground">
                  <TableHeader>
                    <TableRow>
                      <TableHead className="text-foreground/80 w-10">No</TableHead>
                      <TableHead className="text-foreground/80">Nama</TableHead>
                      <TableHead className="text-foreground/80 text-center">Kehadiran</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {monthSummary.map((s, i) => (
                      <TableRow key={s.name} className={`${i % 2 === 0 ? "bg-card" : "bg-white/[0.06]"} hover:bg-secondary`}>
                        <TableCell className="text-sm text-muted-foreground">{i + 1}</TableCell>
                        <TableCell className="font-medium text-foreground">{s.name}</TableCell>
                        <TableCell className="text-center">
                          <Badge className={`text-xs ${s.count >= 10 ? "bg-emerald-500/30 text-emerald-200" : s.count >= 5 ? "bg-cyan-500/30 text-primary-hover" : "bg-amber-500/30 text-amber-200"}`}>
                            {s.count}x hadir
                          </Badge>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
          </CardContent>
        </Card>

        {user && (
          <Card className={glassCardClass}>
            <CardHeader>
              <CardTitle className="text-foreground">📝 Riwayat Kehadiran Kamu</CardTitle>
              <CardDescription className="text-muted-foreground">
                Data absensi bulan ini ({now.toLocaleDateString("id-ID", { month: "long", year: "numeric" })})
              </CardDescription>
            </CardHeader>
            <CardContent>
              {loading ? (
                <p className="text-sm text-muted-foreground">Memuat...</p>
              ) : (() => {
                const personalRecords = monthRecords.filter(r => r.athleteUid === user.uid).sort((a, b) => (b.timestamp?.getTime() ?? 0) - (a.timestamp?.getTime() ?? 0));
                if (personalRecords.length === 0) {
                  return <p className="py-4 text-center text-sm text-subtle">Kamu belum ada data absensi bulan ini.</p>;
                }
                return (
                  <div className="overflow-x-auto">
                    <Table className="min-w-[400px] text-foreground">
                      <TableHeader>
                        <TableRow>
                          <TableHead className="text-foreground/80">Tanggal</TableHead>
                          <TableHead className="text-foreground/80">Jam</TableHead>
                          <TableHead className="text-foreground/80">Lokasi</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {personalRecords.map((r, i) => (
                          <TableRow key={r.id} className={`${i % 2 === 0 ? "bg-card" : "bg-white/[0.06]"} hover:bg-secondary`}>
                            <TableCell className="font-medium text-foreground">
                              {new Date(r.date + "T00:00:00").toLocaleDateString("id-ID", { weekday: "short", day: "numeric", month: "short" })}
                            </TableCell>
                            <TableCell className="text-sm text-foreground/80">
                              {r.timestamp ? r.timestamp.toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" }) : "-"}
                            </TableCell>
                            <TableCell className="text-sm text-primary">
                              {r.locationName || "Crown Allstar Cheerleading"}
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                );
              })()}
            </CardContent>
          </Card>
        )}
      </div>
    </main>
  );
}
