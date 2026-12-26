"use client";

import { useEffect, useMemo, useState, useCallback } from "react";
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
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  ChevronLeft,
  ChevronRight,
  Plus,
  Calendar,
  X,
  Clock,
  Edit2,
  UserX,
  Search,
  RefreshCw,
} from "lucide-react";
import { Checkbox } from "@/components/ui/checkbox";
import { useAuth } from "@/lib/auth-context";
import { db } from "@/lib/firebase";
import { isHoliday } from "@/lib/holidays";
import { daysBetween, jakartaDateString, jakartaParts } from "@/lib/jakarta-date";
import { DIVISIONS, divisionsLabel, hasRegularBandungSession, holidayWarningFor, isRegularTrainingDay, needsBandungOffMarker, planExtraSession, sessionDivisions } from "@/lib/team-schedule";
import { defaultSessionStart, izinCutoffAt } from "@/lib/attendance";
import { getKasRecordsByDate, saveKasRecord } from "@/lib/firebase/kas";
import { kasStatusPatch } from "@/lib/kas-status";
import { isDefaultAlpaRow } from "@/lib/kas-payment";
import {
  calendarTileClass,
  selectCalendarPaintEntry,
} from "@/lib/schedule-city";
import {
  collection,
  getDocs,
  addDoc,
  deleteDoc,
  doc,
  setDoc,
  onSnapshot,
  updateDoc, getDoc,
} from "firebase/firestore";

// ─── Constants ───────────────────────────────────────────────────────────────

const glassCardClass = "border-white/10 bg-white/5 backdrop-blur-md shadow-xl";

const DAY_NAMES_ID = [
  "Minggu",
  "Senin",
  "Selasa",
  "Rabu",
  "Kamis",
  "Jumat",
  "Sabtu",
];

const SHORT_DAY_NAMES = ["Sen", "Sel", "Rab", "Kam", "Jum", "Sab", "Min"];

const FALLBACK_ATHLETES = [
  "Bayu", "Helmi", "Kurniawan", "Karysa", "Amalia",
  "Moch Ihsan Tripamungkas", "Muhammad Akmal", "Muhammad Rizki Firdaus",
  "Nanda Natasya", "Renaldy Hardyanto", "Renanda Suwandi Putri",
  "Rangga Cornelis", "Wahyu Cahyadi", "Kijay", "Aissa Raihana Khyani Putri",
  "Aurel Zahra Dila", "Dewi Ramdhan Tri Mulya", "Kaisha Lula Arsyawijaya",
  "Malika Sakhi Nurachman", "Namina Mikayla Mikha", "Nadiya Hazizah Mulyanto",
  "Selma Daiva Fedora", "Siti Ramadhani", "Radinda Feyfey",
  "Zihan Yurifa Aldevara", "Fairuz Kania",
];

const DEFAULT_EVENTS: Omit<CrownEvent, "id">[] = [
  {
    name: "Kejurda",
    date: "2026-05-31",
    emoji: "🏆",
    color: "from-amber-500 to-yellow-600",
  },
  {
    name: "Kejurnas",
    date: "2026-07-26",
    emoji: "🥇",
    color: "from-violet-500 to-purple-600",
  },
];

// ─── Types ───────────────────────────────────────────────────────────────────


const SHIRT_COLORS = [
  { name: "Merah", hex: "#ef4444" },
  { name: "Hitam", hex: "#374151" },
  { name: "Biru", hex: "#3b82f6" },
  { name: "Orange", hex: "#f97316" },
  { name: "Ungu", hex: "#8b5cf6" },
  { name: "Pink", hex: "#ec4899" },
  { name: "Kuning", hex: "#eab308" },
  { name: "Hijau", hex: "#22c55e" },
];

type ScheduleStatus = "latihan" | "libur" | "tambahan" | "event";

// Mulai September 2026 latihan terbagi dua kota. Bandung tetap default supaya
// jadwal lama yang belum punya field `city` tidak berubah artinya.
// "Gabungan" = kedua tim latihan bersama, selalu bertempat di Bandung.
const CITIES = ["Bandung", "Jakarta", "Gabungan"] as const;
type City = typeof CITIES[number];
const DEFAULT_CITY: City = "Bandung";
const getDefaultTimeStart = (dayOfWeek: number, city: City) =>
  dayOfWeek === 0 ? "10:00" : city === "Bandung" ? "17:30" : "19:00";
const CITY_META: Record<City, { emoji: string; label: string; badge: string }> = {
  Bandung: { emoji: "🏔️", label: "Bandung", badge: "bg-cyan-500/15 text-cyan-300 border-cyan-500/30" },
  Jakarta: { emoji: "🏙️", label: "Jakarta", badge: "bg-amber-500/15 text-amber-300 border-amber-500/30" },
  Gabungan: { emoji: "🤝", label: "Gabungan · di Bandung", badge: "bg-fuchsia-500/15 text-fuchsia-300 border-fuchsia-500/30" },
};
// Kode pendek untuk sel kalender yang sempit.
const CITY_CODE: Record<City, string> = { Bandung: "BDG", Jakarta: "JKT", Gabungan: "GAB" };
const CITY_CHIP: Record<City, string> = {
  Bandung: "bg-cyan-400/25 text-cyan-100",
  Jakarta: "bg-amber-400/25 text-amber-100",
  Gabungan: "bg-fuchsia-400/25 text-fuchsia-100",
};

type ScheduleEntry = {
  id?: string;
  date: string;
  dayName: string;
  isRegular: boolean;
  status: ScheduleStatus;
  timeStart?: string;
  timeEnd?: string;
  note?: string;
  shirtColor?: typeof SHIRT_COLORS[number];
  city?: City;
  /** Teams training in this session; missing = every division. */
  divisions?: string[];
  holidayName?: string | null;
  eventName?: string;
  eventEmoji?: string;
};

type CrownEvent = {
  id?: string;
  name: string;
  date: string;
  emoji: string;
  color: string;
};

// ─── Helper Functions ────────────────────────────────────────────────────────

function getDaysInMonth(year: number, month: number): number {
  return new Date(year, month + 1, 0).getDate();
}

function formatMonthYear(year: number, month: number): string {
  return new Date(year, month).toLocaleDateString("id-ID", {
    month: "long",
    year: "numeric",
  });
}

function getDeterministicShirtColor(dateStr: string): number {
  const parts = dateStr.split("-");
  if (parts.length !== 3) return 0;
  const date = new Date(parseInt(parts[0]), parseInt(parts[1]) - 1, parseInt(parts[2]));
  const dayOfWeek = date.getDay(); // 0: Minggu, 3: Rabu, 6: Sabtu
  
  // Hitung selisih hari dari patokan awal (Rabu, 1 April 2026)
  const refDate = new Date(2026, 3, 1);
  const utc1 = Date.UTC(date.getFullYear(), date.getMonth(), date.getDate());
  const utc2 = Date.UTC(refDate.getFullYear(), refDate.getMonth(), refDate.getDate());
  const diffDays = Math.floor((utc1 - utc2) / (1000 * 60 * 60 * 24));
  
  const weekNumber = Math.floor(diffDays / 7);
  
  let sessionIndexInWeek = 0;
  if (dayOfWeek === 3) sessionIndexInWeek = 0; // Rabu
  else if (dayOfWeek === 6) sessionIndexInWeek = 1; // Sabtu
  else if (dayOfWeek === 0) sessionIndexInWeek = 2; // Minggu
  else return Math.abs(diffDays) % SHIRT_COLORS.length; // Hari lain
  
  // Hitung index sesi global (3 kali latihan per minggu)
  const globalSessionIndex = (weekNumber * 3) + sessionIndexInWeek;
  
  // Menggunakan array colors [0,1,2,3,4,5] secara berurutan dan berulang sempurna (Round-Robin)
  return Math.abs(globalSessionIndex) % SHIRT_COLORS.length;
}

function formatTime(timeStr: string): string {
  if (!timeStr) return "";
  const [hours, minutes] = timeStr.split(":");
  return `${hours}:${minutes}`;
}

// Satu tanggal bisa punya beberapa jadwal (Bandung & Jakarta). Untuk pertanyaan
// "hari ini latihan atau tidak" — dipakai hitung sesi, dan daftar
// latihan mendatang — hari dihitung latihan bila ADA SATU kota yang latihan.
function pickDaySchedule(all: ScheduleEntry[], dateStr: string): ScheduleEntry | undefined {
  const sameDay = all.filter((s) => s.date === dateStr);
  if (sameDay.length === 0) return undefined;
  return sameDay.find((s) => s.status === "latihan" || s.status === "tambahan") ?? sameDay[0];
}

const isTraining = (status: ScheduleStatus) => status === "latihan" || status === "tambahan";

// Which teams train. Nothing ticked = every division, which is what kas-sync bills when a session has no divisions.
function DivisionPicker({ value, onChange }: { value: string[]; onChange: (divisions: string[]) => void }) {
  const toggle = (division: string) =>
    onChange(value.includes(division) ? value.filter((d) => d !== division) : [...value, division]);
  const label = divisionsLabel(value);
  return (
    <div className="mt-4">
      <label className="text-sm text-slate-400 block mb-1.5">Divisi yang latihan</label>
      <div className="flex gap-2">
        {DIVISIONS.map((division) => (
          <button
            key={division}
            type="button"
            onClick={() => toggle(division)}
            className={`flex-1 py-2 rounded-lg text-sm font-medium border transition-all ${
              value.includes(division)
                ? "bg-amber-500/20 text-amber-200 border-amber-500/40"
                : "bg-white/5 text-slate-400 border-white/10 hover:bg-white/10"
            }`}
          >
            {value.includes(division) ? "☑" : "☐"} {division}
          </button>
        ))}
      </div>
      <p className="text-xs text-slate-500 mt-1.5">
        {label ? `Kas hanya ditagih ke atlet ${label}.` : "Tidak ada yang dicentang = semua divisi latihan dan ditagih."}
      </p>
    </div>
  );
}

// ─── Component ───────────────────────────────────────────────────────────────

export default function JadwalPage() {
  const { user, isAdmin, loading: authLoading } = useAuth();

  // ─── State ───────────────────────────────────────────────────────────────

  const nowParts = jakartaParts();
  const [currentYear, setCurrentYear] = useState(nowParts.year);
  const [currentMonth, setCurrentMonth] = useState(nowParts.month);
  const [scheduleData, setScheduleData] = useState<ScheduleEntry[]>([]);
  const [events, setEvents] = useState<CrownEvent[]>([]);
  const eventDateSet = useMemo(() => new Set(events.map((event) => event.date)), [events]);
  const [firestoreLoading, setFirestoreLoading] = useState(true);

  // Edit dialog state
  const [editDialogOpen, setEditDialogOpen] = useState(false);
  const [editingDate, setEditingDate] = useState<string | null>(null);
  // Doc id jadwal yang sedang diedit. Wajib dipakai untuk update/delete:
  // satu tanggal bisa punya beberapa jadwal (Bandung & Jakarta), jadi mencari
  // ulang by date akan menimpa/menghapus jadwal kota yang salah.
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingOriginal, setEditingOriginal] = useState<{ city?: string; status: ScheduleStatus } | null>(null);
  const [editForm, setEditForm] = useState({
    status: "latihan" as ScheduleStatus,
    timeStart: "",
    timeEnd: "",
    note: "",
    shirtColorName: "",
    city: DEFAULT_CITY as City,
    divisions: [] as string[],
  });

  // Add dialog state
  const [addDialogOpen, setAddDialogOpen] = useState(false);
  const [addForm, setAddForm] = useState({
    date: "",
    status: "tambahan" as ScheduleStatus,
    timeStart: "19:00",
    timeEnd: "22:00",
    note: "",
    city: DEFAULT_CITY as City,
    divisions: [] as string[],
  });

  // Event form state
  const [newEventName, setNewEventName] = useState("");
  const [newEventDate, setNewEventDate] = useState("");

  // Absence state
  const [absences, setAbsences] = useState<{date: string, absences: {name: string, reason: string}[]}[]>([]);
  const [absenceDialogOpen, setAbsenceDialogOpen] = useState(false);
  const [selectedAbsenceDate, setSelectedAbsenceDate] = useState("");
  const [absenceForm, setAbsenceForm] = useState<{name: string, reason: string}[]>([]);
  const [athleteSearch, setAthleteSearch] = useState("");
  const [dynamicAthletes, setDynamicAthletes] = useState<{id?: string, name: string, divisions: string[], gender: string, role: string, email?: string, city?: string}[]>([]);
  const [absenceDivFilter, setAbsenceDivFilter] = useState<"all" | "All Girl" | "Coed">("all");
  // Mode dialog izin: "admin" (atur siapa saja) atau "self" (atlit isi izinnya sendiri).
  const [absenceMode, setAbsenceMode] = useState<"admin" | "self">("admin");
  const [toast, setToast] = useState<{message: string, type: 'success' | 'error'} | null>(null);

  // Sync state
  const [isSyncing, setIsSyncing] = useState(false);
  const [calendarVersion, setCalendarVersion] = useState(1);

  // Toast helper
  const showToast = useCallback((message: string, type: 'success' | 'error' = 'success') => {
    setToast({ message, type });
    setTimeout(() => setToast(null), 3000);
  }, []);

  // ─── Firestore Listeners ─────────────────────────────────────────────────

  const fetchScheduleData = useCallback(async () => {
    try {
      setIsSyncing(true);
      const scheduleSnapshot = await getDocs(collection(db, "crown-schedules"));
      const schedules: ScheduleEntry[] = scheduleSnapshot.docs.map((d) => ({
        id: d.id,
        ...(d.data() as Omit<ScheduleEntry, "id">),
      }));
      setScheduleData(schedules);
      
      try {
        const verDoc = await getDoc(doc(db, "crown-system", "calendar-version"));
        if (verDoc.exists()) {
          setCalendarVersion(verDoc.data().version || 1);
        }
      } catch (e) {
        console.error(e);
      }
      setFirestoreLoading(false);
      setTimeout(() => setIsSyncing(false), 500);
    } catch (e) {
      console.error("Error syncing schedule:", e);
      setIsSyncing(false);
      setFirestoreLoading(false);
    }
  }, []);

  useEffect(() => {
    if (authLoading) return;

    let firstSnapshot = true;

    // Listen to crown-events
    const unsubEvents = onSnapshot(
      collection(db, "crown-events"),
      async (snapshot) => {
        if (snapshot.empty && firstSnapshot) {
          // Seed default events
          for (const evt of DEFAULT_EVENTS) {
            await addDoc(collection(db, "crown-events"), evt);
          }
        } else {
          const evts: CrownEvent[] = snapshot.docs.map((d) => ({
            id: d.id,
            ...(d.data() as Omit<CrownEvent, "id">),
          }));
          setEvents(evts);
        }
        if (firstSnapshot) {
          firstSnapshot = false;
        }
      }
    );

    // Listen to crown-athletes (with divisions, gender, role)
    const unsubAthletes = onSnapshot(collection(db, "crown-athletes"), (snap) => {
      const athletes = snap.docs.map(d => {
        const data = d.data();
        let divisions: string[] = [];
        if (Array.isArray(data.divisions)) divisions = data.divisions;
        else if (data.division) divisions = [data.division];
        return { id: d.id, name: (data.name as string) || "", divisions, gender: (data.gender as string) || "", role: (data.role as string) || "athlete", email: (data.email as string) || "", city: (data.city as string) || "Bandung" };
      }).filter(a => a.name).sort((a, b) => a.name.localeCompare(b.name));
      if (athletes.length > 0) setDynamicAthletes(athletes);
    });

    // Listen to crown-absences
    const unsubAbsences = onSnapshot(collection(db, "crown-absences"), (snap) => {
      const data = snap.docs.map(d => ({ date: d.id, ...(d.data() as any) }));
      setAbsences(data);
    });

    // Listen to crown-schedules (new collection for editable schedules)
    const unsubSchedules = onSnapshot(
      collection(db, "crown-schedules"),
      (snapshot) => {
        const schedules: ScheduleEntry[] = snapshot.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<ScheduleEntry, "id">),
        }));
        setScheduleData(schedules);
        setFirestoreLoading(false);
      }
    );

    const unsubVersion = onSnapshot(
      doc(db, "crown-system", "calendar-version"),
      (docSnap) => {
        if (docSnap.exists()) {
          setCalendarVersion(docSnap.data().version || 1);
        }
      }
    );

    return () => {
      unsubEvents();
      unsubSchedules();
      unsubAthletes();
      unsubAbsences();
    };
  }, [authLoading]);

  // ─── Schedule Memo ───────────────────────────────────────────────────────

  const schedule = useMemo(() => {
    const entries: ScheduleEntry[] = [];
    const daysInMonth = getDaysInMonth(currentYear, currentMonth);
    let prevColorIndex = -1;

    for (let day = 1; day <= daysInMonth; day++) {
      const date = new Date(currentYear, currentMonth, day);
      const dateStr = `${currentYear}-${String(currentMonth + 1).padStart(
        2,
        "0"
      )}-${String(day).padStart(2, "0")}`;
      const dayOfWeek = date.getDay();
      const dayName = DAY_NAMES_ID[dayOfWeek];

      // Bisa ada lebih dari satu jadwal per tanggal — mis. Bandung & Jakarta
      // latihan di hari yang sama dengan jam/jersey berbeda.
      const customSchedules = scheduleData.filter((s) => s.date === dateStr);
      const customSchedule = customSchedules[0];
      const holidayName = isHoliday(dateStr);

      // Cek apakah ada event/lomba di hari ini
      const isEventDay = events.find((e) => e.date === dateStr);

      let currentShirtColor = undefined;
      const isRegular = isRegularTrainingDay(dateStr);
      // Same rule as kas: a Jakarta-only document keeps Bandung's regular session.
      const regularBandung = hasRegularBandungSession(dateStr, customSchedules, isEventDay ? new Set([dateStr]) : undefined);
      const isTrainingDay =
        customSchedules.some((s) => s.status === "latihan" || s.status === "tambahan") || regularBandung;
      
      if (isTrainingDay) {
        const colorIndex = getDeterministicShirtColor(dateStr);
        currentShirtColor = SHIRT_COLORS[colorIndex];
        prevColorIndex = colorIndex;
      }

      if (customSchedule) {
        // Fallback time follows each city's regular start time.
        const defaultTimeEnd = dayOfWeek === 0 ? "13:00" : "22:00";

        for (const cs of customSchedules) {
          entries.push({
            ...cs,
            date: dateStr,
            dayName,
            isRegular,
            timeStart: cs.timeStart || getDefaultTimeStart(dayOfWeek, cs.city || DEFAULT_CITY),
            timeEnd: cs.timeEnd || defaultTimeEnd,
            shirtColor: cs.shirtColor || currentShirtColor,
            city: cs.city || DEFAULT_CITY,
            holidayName,
            eventName: isEventDay ? isEventDay.name : undefined,
            eventEmoji: isEventDay ? isEventDay.emoji : undefined,
          });
        }
        if (regularBandung) {
          entries.push({
            date: dateStr,
            dayName,
            isRegular: true,
            status: "latihan",
            timeStart: getDefaultTimeStart(dayOfWeek, DEFAULT_CITY),
            timeEnd: dayOfWeek === 0 ? "13:00" : "22:00",
            shirtColor: currentShirtColor,
            city: DEFAULT_CITY,
            holidayName,
          });
        }
      } else if (isEventDay) {
        entries.push({
          date: dateStr,
          dayName,
          isRegular: false, // Dianggap bukan hari latihan biasa
          status: "event",
          holidayName,
          eventName: isEventDay.name,
          eventEmoji: isEventDay.emoji,
        });
      } else {
        if (isRegular && holidayName) {
          entries.push({
            date: dateStr,
            dayName,
            isRegular: true,
            status: "libur",
            shirtColor: undefined,
            holidayName,
          });
        } else if (isRegular) {
          // Bandung Rabu (3) & Sabtu (6) mulai 17:30
          // Minggu (0) tetap 10:00 - 13:00
          const defaultTimeStart = getDefaultTimeStart(dayOfWeek, DEFAULT_CITY);
          const defaultTimeEnd = dayOfWeek === 0 ? "13:00" : "22:00";

          entries.push({
            date: dateStr,
            dayName,
            isRegular: true,
            status: "latihan",
            timeStart: defaultTimeStart,
            timeEnd: defaultTimeEnd,
            shirtColor: currentShirtColor,
            city: DEFAULT_CITY,
            holidayName
          });
        } else if (holidayName) {
          // Tetap tampilkan hari libur nasional meskipun bukan jadwal reguler
          entries.push({
            date: dateStr,
            dayName,
            isRegular: false,
            status: "libur",
            shirtColor: undefined,
            holidayName
          });
        }
      }
    }

    return entries.sort(
      (a, b) => a.date.localeCompare(b.date) || (a.city ?? "").localeCompare(b.city ?? "")
    );
  }, [currentYear, currentMonth, scheduleData, events]);

  // ─── Calendar Grid Memo ──────────────────────────────────────────────────

  const calendarGrid = useMemo(() => {
    const daysInMonth = getDaysInMonth(currentYear, currentMonth);
    const firstDayOffset =
      (new Date(currentYear, currentMonth, 1).getDay() + 6) % 7;

    const grid: (number | null)[] = [];

    for (let i = 0; i < firstDayOffset; i++) {
      grid.push(null);
    }

    for (let day = 1; day <= daysInMonth; day++) {
      grid.push(day);
    }

    return grid;
  }, [currentYear, currentMonth]);

  // ─── Navigation ──────────────────────────────────────────────────────────

  const prevMonth = () => {
    if (currentMonth === 0) {
      setCurrentMonth(11);
      setCurrentYear((y) => y - 1);
    } else {
      setCurrentMonth((m) => m - 1);
    }
  };

  const nextMonth = () => {
    if (currentMonth === 11) {
      setCurrentMonth(0);
      setCurrentYear((y) => y + 1);
    } else {
      setCurrentMonth((m) => m + 1);
    }
  };

  const goToday = () => {
    const today = jakartaParts();
    setCurrentYear(today.year);
    setCurrentMonth(today.month);
  };

  // ─── Calendar Sync Trigger ────────────────────────────────────────────────

  const triggerCalendarSync = async () => {
    try {
      setIsSyncing(true);
      // Increment the version document
      try {
        const verRef = doc(db, "crown-system", "calendar-version");
        const verDoc = await getDoc(verRef);
        if (verDoc.exists()) {
          await updateDoc(verRef, { version: (verDoc.data().version || 0) + 1, lastUpdated: new Date().toISOString() });
        } else {
          await setDoc(verRef, { version: 1, lastUpdated: new Date().toISOString() });
        }
      } catch (e) {
        console.error("Version tracking error", e);
      }

      // Schedule data is already written to Firestore above; no client secret needed.
      // The calendar API reads the updated schedule on its next request.
    } catch {
      // Silent fail — calendar sync is best-effort
    } finally {
      setTimeout(() => setIsSyncing(false), 1000);
    }
  };

  // ─── Schedule Management ─────────────────────────────────────────────────

  const openEditDialog = (entry: ScheduleEntry) => {
    setEditingDate(entry.date);
    setEditingId(entry.id ?? null);
    setEditingOriginal({ city: entry.city, status: entry.status });
    
    // Apply correct default time based on day if missing
    const dateObj = new Date(entry.date + "T00:00:00");
    const dayOfWeek = dateObj.getDay();
    const defaultTimeStart = getDefaultTimeStart(dayOfWeek, entry.city || DEFAULT_CITY);
    const defaultTimeEnd = dayOfWeek === 0 ? "13:00" : "22:00";
    
    setEditForm({
      status: entry.status,
      timeStart: entry.timeStart || defaultTimeStart,
      timeEnd: entry.timeEnd || defaultTimeEnd,
      note: entry.note || "",
      shirtColorName: entry.shirtColor?.name || "",
      city: entry.city || DEFAULT_CITY,
      divisions: sessionDivisions(entry.divisions) ?? [],
    });
    setEditDialogOpen(true);
  };

  const saveSchedule = async () => {
    if (!editingDate) return;

    // Bundel A: peringatan libur — jangan sampai latihan dijadwalkan di hari libur.
    if (editForm.status === "latihan" || editForm.status === "tambahan") {
      const warning = holidayWarningFor(editingDate, scheduleData);
      if (warning && !window.confirm(`Tanggal ${editingDate} ${warning}. Tetap simpan jadwal latihan?`)) return;
    }

    const date = new Date(editingDate + "T00:00:00");
    const dayOfWeek = date.getDay();

    const selectedShirt = SHIRT_COLORS.find(c => c.name === editForm.shirtColorName);
    
    const scheduleEntry: Omit<ScheduleEntry, "id"> = {
      date: editingDate,
      dayName: DAY_NAMES_ID[dayOfWeek],
      isRegular: isRegularTrainingDay(editingDate),
      status: editForm.status,
      timeStart: editForm.timeStart,
      timeEnd: editForm.timeEnd,
      note: editForm.note,
      city: editForm.city,
      divisions: isTraining(editForm.status) ? sessionDivisions(editForm.divisions) ?? [] : [],
      ...(selectedShirt ? { shirtColor: selectedShirt } : {}),
    };

    if (editingId) {
      await updateDoc(doc(db, "crown-schedules", editingId), scheduleEntry);
    } else {
      await addDoc(collection(db, "crown-schedules"), scheduleEntry);
    }
    const others = scheduleData.filter((s) => s.date === editingDate && s.id !== editingId);
    if (editingOriginal && needsBandungOffMarker(editingDate, editingOriginal, [...others, scheduleEntry], eventDateSet)) {
      // Bandung's session moved to Jakarta: without its own document the regular Bandung session would come back.
      await addDoc(collection(db, "crown-schedules"), {
        date: editingDate,
        dayName: DAY_NAMES_ID[dayOfWeek],
        isRegular: true,
        status: "libur",
        city: DEFAULT_CITY,
        note: "Latihan dipindah ke Jakarta",
      });
    }

    triggerCalendarSync();
    setEditDialogOpen(false);
    setEditingDate(null);
    setEditingId(null);
    setEditingOriginal(null);
    showToast("Jadwal berhasil disimpan!");
  };

  const deleteSchedule = async () => {
    if (!editingDate) return;

    const original = scheduleData.find((s) => s.id === editingId);
    const others = scheduleData.filter((s) => s.date === editingDate && s.id !== editingId);
    if (editingId && original && needsBandungOffMarker(editingDate, original, others, eventDateSet)) {
      // Deleting Bandung's only session on a regular day would bring the regular session back; keep the day off instead.
      await updateDoc(doc(db, "crown-schedules", editingId), { status: "libur", note: editForm.note || "Latihan ditiadakan" });
      showToast("Latihan ditiadakan untuk tanggal ini.");
    } else if (editingId) {
      // Jadwal custom (tambahan / hasil edit / penanda libur) — dokumennya
      // nyata, hapus saja. Menghapus penanda libur = latihan reguler aktif lagi.
      await deleteDoc(doc(db, "crown-schedules", editingId));
      showToast(
        editForm.status === "libur"
          ? "Latihan diaktifkan lagi."
          : "Jadwal berhasil dihapus!"
      );
    } else {
      // Jadwal latihan reguler dibangkitkan dari aturan hari, tidak punya
      // dokumen untuk dihapus. Sebelumnya kondisi ini diam-diam tidak
      // melakukan apa pun tapi tetap menampilkan toast "berhasil dihapus".
      // Meniadakan latihan = menyimpan override berstatus libur.
      const date = new Date(editingDate + "T00:00:00");
      const dayOfWeek = date.getDay();
      await addDoc(collection(db, "crown-schedules"), {
        date: editingDate,
        dayName: DAY_NAMES_ID[dayOfWeek],
        isRegular: isRegularTrainingDay(editingDate),
        status: "libur",
        note: editForm.note || "Latihan ditiadakan",
      });
      showToast("Latihan ditiadakan untuk tanggal ini.");
    }

    triggerCalendarSync();
    setEditDialogOpen(false);
    setEditingDate(null);
    setEditingId(null);
    setEditingOriginal(null);
  };

  const addCustomSchedule = async () => {
    if (!addForm.date) return;

    // Bundel A: peringatan libur — jangan sampai latihan dijadwalkan di hari libur.
    if (addForm.status === "latihan" || addForm.status === "tambahan") {
      const warning = holidayWarningFor(addForm.date, scheduleData);
      if (warning && !window.confirm(`Tanggal ${addForm.date} ${warning}. Tetap simpan jadwal latihan?`)) return;
    }

    const plan = planExtraSession(addForm.date, scheduleData.filter((s) => s.date === addForm.date), addForm.city, eventDateSet);
    if (!plan.ok) {
      showToast(plan.reason, "error");
      return;
    }
    const city = plan.city;

    const date = new Date(addForm.date + "T00:00:00");
    const dayOfWeek = date.getDay();

    if (plan.keepRegular) {
      // A Bandung document would replace the regular session; store it first so the extra one is added next to it.
      await addDoc(collection(db, "crown-schedules"), {
        date: addForm.date,
        dayName: DAY_NAMES_ID[dayOfWeek],
        isRegular: true,
        status: "latihan",
        timeStart: getDefaultTimeStart(dayOfWeek, DEFAULT_CITY),
        timeEnd: dayOfWeek === 0 ? "13:00" : "22:00",
        note: "",
        city: DEFAULT_CITY,
      });
    }

    const scheduleEntry: Omit<ScheduleEntry, "id"> = {
      date: addForm.date,
      dayName: DAY_NAMES_ID[dayOfWeek],
      isRegular: false,
      status: addForm.status,
      timeStart: addForm.timeStart,
      timeEnd: addForm.timeEnd,
      note: addForm.note,
      city,
      divisions: isTraining(addForm.status) ? sessionDivisions(addForm.divisions) ?? [] : [],
    };

    await addDoc(collection(db, "crown-schedules"), scheduleEntry);

    triggerCalendarSync();
    setAddDialogOpen(false);
    setAddForm({
      date: "",
      status: "tambahan",
      timeStart: "19:00",
      timeEnd: "22:00",
      note: "",
      city: DEFAULT_CITY,
      divisions: [],
    });
    showToast("Jadwal tambahan berhasil ditambahkan!");
  };

  // ─── Event Management ────────────────────────────────────────────────────

  const addEvent = async () => {
    if (!newEventName || !newEventDate) return;
    await addDoc(collection(db, "crown-events"), {
      name: newEventName,
      date: newEventDate,
      emoji: "🏆",
      color: "from-amber-500 to-yellow-600",
    });
    setNewEventName("");
    setNewEventDate("");
    triggerCalendarSync();
    showToast("Event berhasil ditambahkan!");
  };

  const removeEvent = async (id: string) => {
    await deleteDoc(doc(db, "crown-events", id));
    triggerCalendarSync();
  };

  // ─── Countdown ───────────────────────────────────────────────────────────

  // ─── Countdown ───────────────────────────────────────────────────────────

  const getCountdown = (dateStr: string): string => {
    const today = jakartaDateString();
    const diffDays = daysBetween(today, dateStr);

    if (diffDays < 0) return "Sudah lewat";
    if (diffDays === 0) return "Hari ini!";
    if (diffDays === 1) return "Besok!";
    return `${diffDays} hari lagi`;
  };

  const getTrainingSessionsUntil = (targetDateStr: string): number => {
    const targetDate = new Date(targetDateStr + "T00:00:00");
    const current = new Date();
    current.setHours(0, 0, 0, 0);
    
    let count = 0;
    
    // Iterasi dari hari ini sampai sehari sebelum target date
    while (current < targetDate) {
      const dateStr = `${current.getFullYear()}-${String(current.getMonth() + 1).padStart(2, "0")}-${String(current.getDate()).padStart(2, "0")}`;
      const dayOfWeek = current.getDay();
      
      const isRegular = isRegularTrainingDay(dateStr);
      const customSchedule = pickDaySchedule(scheduleData, dateStr);
      const isEvent = events.some((e) => e.date === dateStr);
      const holidayName = isHoliday(dateStr);
      
      // Logika "Hari Latihan" yang akurat
      let isTrainingDay = false;
      if (customSchedule) {
        if (customSchedule.status === "latihan" || customSchedule.status === "tambahan") {
          isTrainingDay = true;
        }
      } else if (isRegular && !isEvent && !holidayName) {
        isTrainingDay = true;
      }
      
      if (isTrainingDay) {
        count++;
      }
      
      current.setDate(current.getDate() + 1);
    }
    
    return count;
  };

  // ─── Absence Management ──────────────────────────────────────────────

  const athleteList = dynamicAthletes.length > 0 ? dynamicAthletes : FALLBACK_ATHLETES.map(n => ({ name: n, divisions: [] as string[], gender: "", role: "athlete" }));

  // Atlit yang sedang login (cocokkan akun ke data atlit, seperti "Tunggakan Saya"):
  // doc id = uid untuk yang daftar sendiri, atau email yang sama. Coach tidak
  // ikut izin mandiri — coach tidak ditagih kas.
  const selfAthlete = useMemo(() => {
    if (!user) return null;
    const byId = dynamicAthletes.find((a) => a.id && a.id === user.uid);
    if (byId && byId.role !== "coach") return byId;
    const email = user.email?.toLowerCase();
    if (!email) return null;
    const byEmail = dynamicAthletes.find((a) => a.email?.toLowerCase() === email);
    return byEmail && byEmail.role !== "coach" ? byEmail : null;
  }, [user, dynamicAthletes]);

  // Jam mulai sesi untuk kota atlit itu sendiri di tanggal itu (untuk batas H-8 jam).
  const selfSessionStart = (dateStr: string): string => {
    const city = selfAthlete?.city || "Bandung";
    const entry = schedule.find(
      (s) => s.date === dateStr && (s.status === "latihan" || s.status === "tambahan") && (s.city === city || s.city === "Gabungan"),
    );
    return entry?.timeStart || defaultSessionStart(dateStr, city);
  };

  // Batas H-8 jam untuk izin mandiri di tanggal yang sedang dibuka dialognya.
  const selfCutoff = absenceMode === "self" && selfAthlete
    ? izinCutoffAt(selectedAbsenceDate, selfSessionStart(selectedAbsenceDate))
    : null;
  const selfIzinLocked = selfCutoff !== null && Date.now() > selfCutoff.getTime();

  // Tombol "Saya Izin" hanya di sesi kota atlit itu sendiri (atau sesi
  // gabungan). Atlit tanpa kota ikut semua sesi, jadi tombolnya selalu muncul.
  const canSelfIzinOn = (entryCity?: string): boolean => {
    if (!selfAthlete) return false;
    if (!selfAthlete.city) return true;
    const city = entryCity || "Bandung";
    return city === selfAthlete.city || city === "Gabungan";
  };

  const openAbsenceDialog = (dateStr: string, mode: "admin" | "self" = "admin") => {
    setSelectedAbsenceDate(dateStr);
    setAbsenceMode(mode);
    setAthleteSearch("");
    const existing = absences.find(a => a.date === dateStr);
    setAbsenceForm(existing?.absences || []);
    setAbsenceDialogOpen(true);
  };

  const toggleAbsenceAthlete = (name: string) => {
    setAbsenceForm(prev => {
      if (prev.find(a => a.name === name)) {
        return prev.filter(a => a.name !== name);
      }
      return [...prev, { name, reason: "" }];
    });
  };

  const updateAbsenceReason = (name: string, reason: string) => {
    setAbsenceForm(prev => prev.map(a => a.name === name ? { ...a, reason } : a));
  };

  const saveAbsences = async () => {
    if (!selectedAbsenceDate) return;
    const missingReason = absenceForm.find((a) => !a.reason?.trim());
    if (missingReason) {
      showToast(`Alasan izin ${missingReason.name} wajib diisi.`, "error");
      return;
    }
    try {
      await setDoc(doc(db, "crown-absences", selectedAbsenceDate), {
        date: selectedAbsenceDate,
        absences: absenceForm,
      });
      // Bundel A: izin jadwal diteruskan ke kas — atlet yang izin tidak kena
      // Alpa Rp26.000. Kalau baris kas tanggal itu sudah ada dan masih
      // default-Alpa, ubah jadi Kas Rp13.000 (tanpa denda). Kalau belum ada
      // barisnya, kas-sync yang akan membuatkan baris Kas saat sesi itu lewat
      // (kas-sync membaca crown-absences).
      let forwardOk = true;
      try {
        const records = await getKasRecordsByDate(selectedAbsenceDate);
        const excusedNames = new Set(absenceForm.map((a) => a.name.trim()));
        for (const record of records) {
          if (!record.id || !excusedNames.has((record.name ?? "").trim())) continue;
          if (!isDefaultAlpaRow(record)) continue;
          await saveKasRecord({ id: record.id, ...kasStatusPatch("hadir") });
        }
      } catch (forwardError) {
        console.error("Gagal meneruskan izin ke kas:", forwardError);
        forwardOk = false;
      }
      setAbsenceDialogOpen(false);
      const savedMsg = absenceMode === "self"
        ? "Izin kamu berhasil disimpan!"
        : `Izin ${absenceForm.length} atlit berhasil disimpan!`;
      showToast(
        forwardOk
          ? savedMsg
          : "Izin tersimpan, tapi ada yang gagal diteruskan ke kas. Cek Kas Harian.",
        forwardOk ? "success" : "error",
      );
    } catch (error) {
      console.error(error);
      showToast("Gagal menyimpan izin. Coba lagi.", "error");
    }
  };

  const getAbsenceCount = (dateStr: string): number => {
    const rec = absences.find(a => a.date === dateStr);
    return rec?.absences?.length || 0;
  };

  const getFullTeamSessionsUntil = (targetDateStr: string): number => {
    const targetDate = new Date(targetDateStr + "T00:00:00");
    const current = new Date();
    current.setHours(0, 0, 0, 0);
    let count = 0;
    while (current < targetDate) {
      const dateStr = `${current.getFullYear()}-${String(current.getMonth() + 1).padStart(2, "0")}-${String(current.getDate()).padStart(2, "0")}`;
      const dayOfWeek = current.getDay();
      const isRegular = isRegularTrainingDay(dateStr);
      const customSchedule = pickDaySchedule(scheduleData, dateStr);
      const isEvent = events.some(e => e.date === dateStr);
      const holidayName = isHoliday(dateStr);
      let isTrainingDay = false;
      if (customSchedule) {
        isTrainingDay = customSchedule.status === "latihan" || customSchedule.status === "tambahan";
      } else if (isRegular && !isEvent && !holidayName) {
        isTrainingDay = true;
      }
      const absCt = getAbsenceCount(dateStr);
      if (isTrainingDay && absCt === 0) count++;
      current.setDate(current.getDate() + 1);
    }
    return count;
  };

  // ─── Loading State ───────────────────────────────────────────────────────

  if (authLoading || firestoreLoading) {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <div className="flex flex-col items-center gap-4">
          <div className="h-12 w-12 animate-spin rounded-full border-4 border-white/20 border-t-white/80" />
          <p className="text-sm text-white/60">Memuat jadwal...</p>
        </div>
      </div>
    );
  }


  const todayStr = jakartaDateString();
  const todayTrainings = schedule.filter(
    (entry) => entry.date === todayStr && (entry.status === "latihan" || entry.status === "tambahan"),
  );
  const validSessions = schedule.filter(s => s.status !== "libur" && s.status !== "event");
  const totalSessions = validSessions.length;
  const regularCount = validSessions.filter((s) => s.isRegular).length;
  const extraCount = validSessions.filter((s) => !s.isRegular && s.status === "tambahan").length;
  const todayEntry = pickDaySchedule(schedule, todayStr);

  return (
    <div className="min-h-screen bg-[radial-gradient(ellipse_at_top,_var(--tw-gradient-stops))] from-slate-900 via-gray-900 to-black p-4 text-slate-100">
      <div className="mx-auto max-w-5xl space-y-6">
        <div className="text-center space-y-2 py-6 relative">
          <div className="flex items-center justify-center gap-3">
            <Calendar className="h-8 w-8 text-cyan-400" />
            <h1 className="text-3xl font-bold bg-gradient-to-r from-cyan-400 to-blue-500 bg-clip-text text-transparent">
              Jadwal Latihan
            </h1>
          </div>
          <p className="text-slate-400 text-sm">
            Rabu • Sabtu • Minggu + Latihan Tambahan
          </p>
          
          <Button
            onClick={fetchScheduleData}
            disabled={isSyncing}
            variant="outline"
            size="sm"
            className={`absolute top-6 right-0 border-cyan-500/30 text-cyan-400 hover:bg-cyan-500/10 hover:text-cyan-300 transition-all ${isSyncing ? "opacity-50 cursor-not-allowed" : ""}`}
          >
            <RefreshCw className={`h-4 w-4 mr-2 ${isSyncing ? "animate-spin" : ""}`} />
            Sync Jadwal
          </Button>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <Card className={glassCardClass}>
            <CardContent className="p-4 text-center">
              <p className="text-xs text-slate-400 uppercase tracking-wider">
                Total Latihan
              </p>
              <p className="text-3xl font-bold text-cyan-400 mt-1">
                {totalSessions}
              </p>
            </CardContent>
          </Card>
          <Card className={glassCardClass}>
            <CardContent className="p-4 text-center">
              <p className="text-xs text-slate-400 uppercase tracking-wider">
                Rutin
              </p>
              <p className="text-3xl font-bold text-emerald-400 mt-1">
                {regularCount}
              </p>
            </CardContent>
          </Card>
          <Card className={glassCardClass}>
            <CardContent className="p-4 text-center">
              <p className="text-xs text-slate-400 uppercase tracking-wider">
                Tambahan
              </p>
              <p className="text-3xl font-bold text-amber-400 mt-1">
                {extraCount}
              </p>
            </CardContent>
          </Card>
          <Card className={`${glassCardClass} ${calendarTileClass(todayTrainings[0] ?? todayEntry)}`}>
            <CardContent className="p-4 text-center">
              <p className={`text-xs uppercase tracking-wider text-slate-400`}>
                Hari Ini
              </p>
              {todayTrainings.length > 0 ? (
                <div className="mt-1 space-y-1">
                  {todayTrainings.map((entry) => (
                    <div key={`${entry.city ?? "kota"}-${entry.status}-${entry.timeStart}`}>
                      <p className="text-xl font-bold text-white">{entry.timeStart}</p>
                      <p className="text-xs text-slate-400">
                        {entry.city ? `${CITY_META[entry.city].label} · ` : ""}
                        {divisionsLabel(entry.divisions) ? `${divisionsLabel(entry.divisions)} · ` : ""}
                        {entry.status === "tambahan" ? "Latihan Extra" : "Ada Latihan"}
                      </p>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-3xl mt-1">
                  😴 <span className="text-sm text-slate-500">Libur</span>
                </p>
              )}
            </CardContent>
          </Card>
        </div>

        <Card className={glassCardClass}>
          <CardHeader>
            <CardTitle className="text-white flex items-center gap-2">
              <span>🏆</span> Events & Lomba
            </CardTitle>
            <CardDescription className="text-slate-400">
              Acara mendatang dan countdown
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            {(() => {
              const kejurda = events.find(e => e.name.toLowerCase().includes("kejurda"));
              const kejurnas = events.find(e => e.name.toLowerCase().includes("kejurnas"));
              const todayJakarta = jakartaDateString();
              const hasKejurda = kejurda && kejurda.date >= todayJakarta;
              const hasKejurnas = kejurnas && kejurnas.date >= todayJakarta;
              if (!hasKejurda && !hasKejurnas) return null;
              return (
                <div className="flex flex-wrap items-center gap-3 bg-gradient-to-r from-amber-500/10 to-cyan-500/10 border border-white/10 rounded-lg px-4 py-3 mb-1">
                  <span className="text-sm text-slate-300 font-medium">🔥 Sisa Full Team:</span>
                  {hasKejurda && (
                    <span className="text-sm">
                      <span className="text-amber-400 font-bold">{getFullTeamSessionsUntil(kejurda.date)}x</span>
                      <span className="text-slate-400 ml-1">ke Kejurda</span>
                    </span>
                  )}
                  {hasKejurda && hasKejurnas && <span className="text-slate-600">•</span>}
                  {hasKejurnas && (
                    <span className="text-sm">
                      <span className="text-cyan-400 font-bold">{getFullTeamSessionsUntil(kejurnas.date)}x</span>
                      <span className="text-slate-400 ml-1">ke Kejurnas</span>
                    </span>
                  )}
                </div>
              );
            })()}

            {events.length === 0 && (
              <p className="text-slate-500 text-sm text-center py-4">
                Belum ada event
              </p>
            )}
            {events.map((ev) => {
              const countdown = getCountdown(ev.date);
              const sessionsLeft = getTrainingSessionsUntil(ev.date);
              const evDate = new Date(`${ev.date}T00:00:00`);
              const isPast = ev.date < jakartaDateString();
              return (
                <div
                  key={ev.id || ev.date}
                  className="flex flex-col sm:flex-row sm:items-center justify-between bg-white/5 rounded-lg px-4 py-3 gap-3"
                >
                  <div className="flex items-center gap-3">
                    <span className="text-3xl">{ev.emoji || "🏅"}</span>
                    <div>
                      <p className="font-semibold text-white text-lg">{ev.name}</p>
                      <p className="text-xs text-slate-400 mt-0.5">
                        {evDate.toLocaleDateString("id-ID", {
                          weekday: "long",
                          year: "numeric",
                          month: "long",
                          day: "numeric",
                        })}
                      </p>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {!isPast && sessionsLeft > 0 && (
                      <Badge className="bg-indigo-500/20 text-indigo-300 border border-indigo-500/30">
                        {sessionsLeft}x Latihan Lagi
                      </Badge>
                    )}
                    <Badge
                      className={
                        isPast
                          ? "bg-slate-600 text-slate-300"
                          : "bg-cyan-500/20 text-cyan-400 border border-cyan-500/30"
                      }
                    >
                      {countdown}
                    </Badge>
                    {isAdmin && ev.id && (
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => removeEvent(ev.id!)}
                        className="h-6 w-6 p-0 text-red-400 hover:text-red-300 hover:bg-red-500/10 ml-2"
                      >
                        <X className="h-3 w-3" />
                      </Button>
                    )}
                  </div>
                </div>
              );
            })}
            {isAdmin && (
              <div className="flex gap-2 mt-3 pt-3 border-t border-white/10">
                <Input
                  type="text"
                  placeholder="Nama event..."
                  value={newEventName}
                  onChange={(e) => setNewEventName(e.target.value)}
                  className="bg-white/5 border-white/10 text-white placeholder:text-slate-500 flex-1"
                />
                <Input
                  type="date"
                  value={newEventDate}
                  onChange={(e) => setNewEventDate(e.target.value)}
                  className="bg-white/5 border-white/10 text-white w-40 [color-scheme:dark]"
                />
                <Button
                  onClick={addEvent}
                  size="sm"
                  className="bg-cyan-600 hover:bg-cyan-500 text-white"
                >
                  <Plus className="h-4 w-4" />
                </Button>
              </div>
            )}
          </CardContent>
        </Card>

        <Card className={glassCardClass}>
          <CardHeader>
            <CardTitle className="text-white flex items-center gap-2">📅 Kalender <span className="text-xs font-normal text-slate-400 bg-white/5 px-2 py-0.5 rounded-full border border-white/10">v0.1.{calendarVersion}</span></CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="flex items-center justify-between">
              <Button
                variant="ghost"
                size="sm"
                onClick={prevMonth}
                className="text-slate-300 hover:text-white hover:bg-white/10"
              >
                <ChevronLeft className="h-5 w-5" />
              </Button>
              <h3 className="text-lg font-bold text-white">
                {formatMonthYear(currentYear, currentMonth)}
              </h3>
              <div className="flex gap-2">
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={goToday}
                  className="text-cyan-400 hover:text-cyan-300 hover:bg-cyan-500/10 text-xs"
                >
                  Hari Ini
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={nextMonth}
                  className="text-slate-300 hover:text-white hover:bg-white/10"
                >
                  <ChevronRight className="h-5 w-5" />
                </Button>
              </div>
            </div>

            {/* Subscribe Button - Apple Calendar (iCal/webcal) */}
            <div className="flex flex-wrap gap-2">
              <a
                href={
                  typeof window !== "undefined"
                    ? window.location.origin.replace(/^https?/, "webcal") +
                      "/api/calendar"
                    : "webcal:///api/calendar"
                }
                className="inline-flex items-center gap-1.5 rounded-lg bg-gradient-to-r from-cyan-600 to-blue-600 px-4 py-2 text-xs font-medium text-white hover:from-cyan-500 hover:to-blue-500 transition shadow-lg shadow-cyan-500/20"
              >
                <Calendar className="h-3.5 w-3.5" />
                Subscribe ke Apple Calendar
              </a>
            </div>

            <div className="grid grid-cols-7 gap-1 text-center text-xs font-semibold">
              {SHORT_DAY_NAMES.map((d, i) => (
                <div
                  key={d}
                  className={[2, 5, 6].includes(i) ? "text-cyan-400" : "text-slate-600"}
                >
                  {d}
                </div>
              ))}
            </div>

            <div className="grid grid-cols-7 gap-1">
              {calendarGrid.map((cell, idx) => {
                if (cell === null) {
                  return <div key={`empty-${idx}`} className="aspect-square" />;
                }

                const dateStr = `${currentYear}-${String(
                  currentMonth + 1
                ).padStart(2, "0")}-${String(cell).padStart(2, "0")}`;
                const dayEntries = schedule.filter((s) => s.date === dateStr);
                const entry = dayEntries[0];
                // Warna/ikon mengikuti sesi latihan sungguhan. Baris libur yang
                // urut pertama tidak boleh mewarnai hari yang sebenarnya latihan.
                const paintEntry = selectCalendarPaintEntry(dayEntries);
                const tileColor = calendarTileClass(paintEntry);
                // Dua kota di hari yang sama: sel kalender terlalu kecil untuk
                // dua kartu, jadi tampilkan titik per kota. Detail lengkap ada
                // di daftar jadwal di bawah kalender.
                const cityDots = dayEntries
                  .filter((s) => s.city && s.status !== "libur" && s.status !== "event")
                  .map((s) => s.city as City);
                const isToday = dateStr === todayStr;
                const isPast = dateStr < todayStr;

                const getStatusIcon = (status?: ScheduleStatus, entryObj?: ScheduleEntry) => {
                  switch (status) {
                    case "latihan":
                      return "💪";
                    case "libur":
                      return "😴";
                    case "tambahan":
                      return "⚡";
                    case "event":
                      return entryObj?.eventEmoji || "🏆";
                    default:
                      return "";
                  }
                };

                return (
                  <div
                    key={dateStr}
                    onClick={() => {
                      if (!isAdmin || !entry) return;
                      // Sel kalender terlalu sempit untuk dua kartu. Kalau hari
                      // itu punya dua jadwal, gulirkan ke daftar di bawah supaya
                      // admin memilih kota yang benar — bukan diam-diam membuka
                      // jadwal pertama seolah cuma ada satu.
                      if (dayEntries.length > 1) {
                        document
                          .getElementById(`jadwal-${dateStr}`)
                          ?.scrollIntoView({ behavior: "smooth", block: "center" });
                        return;
                      }
                      openEditDialog(entry);
                    }}
                    className={`
                      aspect-square rounded-xl flex flex-col items-center justify-center relative text-xs transition-all
                      ${
                        tileColor
                          ? `${tileColor} shadow-lg ${
                              isAdmin ? "cursor-pointer hover:scale-105" : ""
                            }`
                          : `${isPast ? "text-slate-700" : "text-slate-500"}${
                              entry && isAdmin ? " cursor-pointer" : ""
                            }`
                      }
                      ${
                        isToday
                          ? "ring-2 ring-cyan-400 ring-offset-1 ring-offset-transparent"
                          : ""
                      }
                    `}
                  >
                    {tileColor && paintEntry && (
                      <span className="text-sm leading-none md:block hidden">
                        {getStatusIcon(paintEntry.status, paintEntry)}
                      </span>
                    )}
                    {!tileColor && paintEntry?.status === "libur" && (
                      <span className="text-[10px] leading-none text-slate-500/60">😴</span>
                    )}
                    <span
                      className={`font-bold ${tileColor ? "text-white" : ""}`}
                    >
                      {cell}
                    </span>
                    {/* Jam hanya ditampilkan kalau sehari cuma ada satu latihan;
                        kalau dua kota, jamnya beda dan menampilkan salah satu
                        saja justru menyesatkan — ganti dengan kode kota.
                        Hari libur tidak menampilkan jam: tile-nya polos. */}
                    {tileColor && paintEntry?.timeStart && cityDots.length < 2 && (
                      <span className={`text-[8px] text-white/80`}>
                        {paintEntry.timeStart}
                      </span>
                    )}
                    {cityDots.length > 0 && (
                      <div className="flex flex-wrap justify-center gap-0.5 mt-0.5 px-0.5">
                        {cityDots.map((c) => (
                          <span
                            key={c}
                            title={`Latihan ${CITY_META[c].label}`}
                            className={`text-[7px] sm:text-[8px] font-bold leading-none rounded px-1 py-0.5 ${CITY_CHIP[c]}`}
                          >
                            {CITY_CODE[c]}
                          </span>
                        ))}
                      </div>
                    )}
                    {paintEntry?.holidayName && (
                      <div className="absolute top-1 right-1 w-1.5 h-1.5 rounded-full bg-zinc-400 shadow-md shadow-zinc-400/50" title={paintEntry.holidayName} />
                    )}
                  </div>
                );
              })}
            </div>

            <div className="flex flex-wrap gap-4 text-xs text-slate-400 pt-2 border-t border-white/10">
              <div className="flex items-center gap-1.5">
                <div className="w-3 h-3 rounded-full ring-2 ring-cyan-400" />
                <span>Hari Ini</span>
              </div>
              <div className="flex items-center gap-1.5">
                <span className="text-slate-500/80">😴</span>
                <span>Libur</span>
              </div>
              <div className="flex items-center gap-1.5">
                <div className="w-3 h-3 rounded-full bg-gradient-to-br from-amber-500 to-amber-600" />
                <span>Latihan Extra</span>
              </div>
              <div className="flex items-center gap-1.5">
                <div className="w-3 h-3 rounded-full bg-gradient-to-br from-indigo-500 to-purple-600" />
                <span>Event / Lomba</span>
              </div>
              <div className="flex items-center gap-1.5 w-full mt-1 flex-wrap">
                <span className="text-slate-500 mr-1">Lokasi:</span>
                {CITIES.map((c) => (
                  <span key={c} className="flex items-center gap-1">
                    <span className={`text-[9px] font-bold rounded px-1 py-0.5 ${CITY_CHIP[c]}`}>
                      {CITY_CODE[c]}
                    </span>
                    <span className="text-slate-500">{CITY_META[c].label}</span>
                  </span>
                ))}
              </div>
              <div className="flex items-center gap-1.5 w-full mt-1">
                <span className="text-slate-500 mr-1">Warna Latihan Rutin:</span>
                <div className="w-3 h-3 rounded-full bg-red-600" title="Merah" />
                <div className="w-3 h-3 rounded-full bg-slate-800" title="Hitam" />
                <div className="w-3 h-3 rounded-full bg-blue-600" title="Biru" />
                <div className="w-3 h-3 rounded-full bg-orange-600" title="Orange" />
                <div className="w-3 h-3 rounded-full bg-purple-600" title="Ungu" />
                <div className="w-3 h-3 rounded-full bg-pink-600" title="Pink" />
              </div>
              <div className="flex items-center gap-1.5">
                <div className="w-3 h-3 rounded-full bg-zinc-600 shadow-md shadow-zinc-600/50" />
                <span>Tanggal Merah / Libur Nasional</span>
              </div>
              {isAdmin && (
                <span className="ml-auto text-slate-600 w-full text-right">
                  Klik tanggal untuk edit
                </span>
              )}
            </div>
          </CardContent>
        </Card>

        <Card className={glassCardClass}>
          <CardHeader className="flex flex-row items-center justify-between">
            <div>
              <CardTitle className="text-white">📋 Daftar Jadwal</CardTitle>
              <CardDescription className="text-slate-400">
                {totalSessions} sesi latihan •{" "}
                {formatMonthYear(currentYear, currentMonth)}
              </CardDescription>
              {/* prevMonth in daftar jadwal */}
              <div className="flex items-center gap-2 mt-2">
                <Button variant="ghost" size="icon" onClick={prevMonth} className="h-7 w-7 text-slate-400 hover:text-white hover:bg-white/10">
                  <ChevronLeft className="h-4 w-4" />
                </Button>
                <span className="text-sm text-slate-300 min-w-[120px] text-center">{formatMonthYear(currentYear, currentMonth)}</span>
                <Button variant="ghost" size="icon" onClick={nextMonth} className="h-7 w-7 text-slate-400 hover:text-white hover:bg-white/10">
                  <ChevronRight className="h-4 w-4" />
                </Button>
                <Button variant="ghost" size="sm" onClick={goToday} className="h-7 text-xs text-slate-400 hover:text-white hover:bg-white/10">
                  Hari Ini
                </Button>
              </div>
            </div>
            {isAdmin && (
              <Button
                onClick={() => setAddDialogOpen(true)}
                size="sm"
                className="bg-amber-600 hover:bg-amber-500 text-white"
              >
                <Plus className="h-4 w-4 mr-1" /> Tambah
              </Button>
            )}
          </CardHeader>
          <CardContent>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {schedule.map((entry, entryIdx) => {
                const isEntryToday = entry.date === todayStr;
                const d = new Date(entry.date + "T00:00:00");

                const getStatusBadge = (status: ScheduleStatus) => {
                  switch (status) {
                    case "latihan":
                      return {
                        bg: "bg-blue-500/20",
                        text: "text-blue-400",
                        border: "border-blue-500/30",
                        label: "Latihan",
                      };
                    case "libur":
                      return {
                        bg: "bg-red-500/20",
                        text: "text-red-400",
                        border: "border-red-500/30",
                        label: "Libur",
                      };
                    case "tambahan":
                      return {
                        bg: "bg-amber-500/20",
                        text: "text-amber-400",
                        border: "border-amber-500/30",
                        label: "Tambahan",
                      };
                    case "event":
                      return {
                        bg: "bg-indigo-500/20",
                        text: "text-indigo-400",
                        border: "border-indigo-500/30",
                        label: "Event",
                      };
                  }
                };

                const statusBadge = getStatusBadge(entry.status);

                return (
                  <div
                    key={entry.id ?? `${entry.date}-${entry.city ?? "default"}`}
                    {...(schedule.findIndex((s) => s.date === entry.date) === entryIdx
                      ? { id: `jadwal-${entry.date}` }
                      : {})}
                    onClick={() => isAdmin && openEditDialog(entry)}
                    className={`flex items-center gap-3 rounded-xl p-3 transition-all ${
                      isEntryToday
                        ? "bg-cyan-500/10 ring-1 ring-cyan-500/30"
                        : "bg-white/5 hover:bg-white/10"
                    } ${isAdmin ? "cursor-pointer" : ""}`}
                  >
                    <div
                      className={`w-14 h-14 rounded-xl ${statusBadge.bg} flex flex-col items-center justify-center shrink-0`}
                    >
                      <span className="text-[10px] uppercase text-white/80 leading-none">
                        {d.toLocaleDateString("id-ID", { month: "short" })}
                      </span>
                      <span className="text-lg font-bold text-white leading-none">
                        {d.getDate()}
                      </span>
                    </div>
                    <div className="flex-1 min-w-0">
                      <p className="font-semibold text-white text-sm">
                        {entry.status === "event" && entry.eventName ? entry.eventName : entry.dayName}
                        {/* Dua kota di tanggal sama menghasilkan dua kartu yang
                            judulnya identik kalau hanya nama hari — sebut kotanya
                            supaya jelas kartu ini milik siapa. */}
                        {entry.city && entry.status !== "libur" && entry.status !== "event" && (
                          <span className={`ml-2 text-[10px] font-bold rounded px-1.5 py-0.5 ${CITY_CHIP[entry.city]}`}>
                            {CITY_CODE[entry.city]}
                            {divisionsLabel(entry.divisions) ? ` · ${divisionsLabel(entry.divisions)}` : ""}
                          </span>
                        )}
                        {entry.holidayName && (
                          <span className="ml-2 text-[10px] text-zinc-400 font-normal">({entry.holidayName})</span>
                        )}
                      </p>
                      <div className="flex items-center gap-1.5 flex-wrap">
                        {isEntryToday && (
                          <Badge className="bg-cyan-500/20 text-cyan-400 border border-cyan-500/30 text-[10px] px-1.5">
                            HARI INI
                          </Badge>
                        )}
                        <Badge
                          className={`${statusBadge.bg} ${statusBadge.text} border ${statusBadge.border} text-[10px] px-1.5`}
                        >
                          {statusBadge.label}
                        </Badge>
                        {(entry.status === "latihan" || entry.status === "tambahan") && (() => {
                          const absCount = getAbsenceCount(entry.date);
                          if (absCount > 0) {
                            // Division-aware absence badges
                            const absRec = absences.find(a => a.date === entry.date);
                            const absentNames = new Set(absRec?.absences?.map((a: any) => a.name) || []);
                            const agAthletes = dynamicAthletes.filter(a => a.divisions.includes("All Girl"));
                            const coedAthletes = dynamicAthletes.filter(a => a.divisions.includes("Coed"));
                            const agAbsent = agAthletes.filter(a => absentNames.has(a.name)).length;
                            const coedAbsent = coedAthletes.filter(a => absentNames.has(a.name)).length;
                            const agFull = agAthletes.length > 0 && agAbsent === 0;
                            const coedFull = coedAthletes.length > 0 && coedAbsent === 0;
                            return (
                              <>
                                <Badge className="bg-red-500/20 text-red-400 border-red-500/20 text-[10px] px-1.5">⚠️ -{absCount}</Badge>
                                {agFull && <Badge className="bg-pink-500/20 text-pink-300 border-pink-500/20 text-[10px] px-1.5">🔥 AG Full</Badge>}
                                {coedFull && <Badge className="bg-blue-500/20 text-blue-300 border-blue-500/20 text-[10px] px-1.5">🔥 Coed Full</Badge>}
                                {!agFull && agAthletes.length > 0 && agAbsent > 0 && <Badge className="bg-pink-500/10 text-pink-400/70 border-pink-500/10 text-[10px] px-1.5">AG -{agAbsent}</Badge>}
                                {!coedFull && coedAthletes.length > 0 && coedAbsent > 0 && <Badge className="bg-blue-500/10 text-blue-400/70 border-blue-500/10 text-[10px] px-1.5">Coed -{coedAbsent}</Badge>}
                              </>
                            );
                          }
                          return <Badge className="bg-gradient-to-r from-orange-500/20 to-amber-500/20 text-amber-400 border-amber-500/20 text-[10px] px-1.5">🔥 FULL TEAM</Badge>;
                        })()}
                      </div>
                      
                      {/* Show names if absent */}
                      {(entry.status === "latihan" || entry.status === "tambahan") && getAbsenceCount(entry.date) > 0 && (
                        <div className="mt-1 text-[10px] text-red-300/80 leading-tight">
                          {absences.find(a => a.date === entry.date)?.absences.map(a => a.name).join(", ")}
                        </div>
                      )}
                      {/* Izin mandiri: atlit isi izinnya sendiri, batas H-8 jam. */}
                      {(entry.status === "latihan" || entry.status === "tambahan") && !isAdmin && selfAthlete && entry.date >= todayStr && canSelfIzinOn(entry.city) && (
                        <button
                          onClick={(e) => { e.stopPropagation(); openAbsenceDialog(entry.date, "self"); }}
                          className="mt-1.5 inline-flex items-center gap-1 text-[10px] px-2 py-1 rounded-full border border-orange-500/40 text-orange-300 hover:bg-orange-500/10 font-medium"
                        >
                          {absences.find(a => a.date === entry.date)?.absences.some(a => a.name === selfAthlete.name)
                            ? "✓ Saya Izin — ubah"
                            : "Saya Izin"}
                        </button>
                      )}
                    </div>
                    <div className="text-right shrink-0">
                      {entry.timeStart && entry.timeEnd ? (
                        <div className="text-right">
                          <p className="text-lg font-bold text-white">
                            {entry.timeStart}
                          </p>
                          <p className="text-xs text-slate-400">
                            s/d {entry.timeEnd}
                          </p>
                          {entry.shirtColor && entry.status !== "libur" && (
                            <Badge variant="outline" className="mt-1 text-[10px] bg-white/5 border border-white/10 text-white gap-1">
                              {/* Hex kaos jadi titik, bukan warna teks — jersey
                                  hitam/ungu tenggelam di latar gelap. */}
                              <span
                                className="inline-block w-2 h-2 rounded-full ring-1 ring-white/30"
                                style={{ backgroundColor: entry.shirtColor.hex }}
                              />
                              {entry.shirtColor.name}
                            </Badge>
                          )}
                          {entry.city && entry.status !== "libur" && (
                            <Badge variant="outline" className={`mt-1 block text-[10px] border ${CITY_META[entry.city].badge}`}>
                              {CITY_META[entry.city].emoji} {CITY_META[entry.city].label}
                            </Badge>
                          )}
                        </div>
                      ) : (
                        <p className="text-2xl">
                          {entry.status === "libur" ? "😴" : entry.status === "event" ? (entry.eventEmoji || "🏆") : "💪"}
                        </p>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
            {schedule.length === 0 && (
              <p className="py-8 text-center text-sm text-slate-500">
                Tidak ada jadwal latihan bulan ini.
              </p>
            )}
          </CardContent>
        </Card>

        
        <Card className={glassCardClass}>
          <CardHeader className="pb-3">
            <CardTitle className="text-lg text-white">📊 Rekap Izin Bulan Ini</CardTitle>
          </CardHeader>
          <CardContent>
            {(() => {
              const monthPrefix = `${currentYear}-${String(currentMonth + 1).padStart(2, "0")}`;
              const monthAbsences = absences.filter(a => a.date.startsWith(monthPrefix) && a.absences?.length > 0).sort((a,b) => a.date.localeCompare(b.date));
              if (monthAbsences.length === 0) return <p className="text-slate-400 text-sm">Tidak ada yang izin di bulan ini. FULL TEAM! 🔥</p>;
              return (
                <div className="space-y-3">
                  {monthAbsences.map(rec => (
                    <div key={rec.date} className="border border-white/10 rounded-lg p-3 bg-black/20">
                      <p className="text-sm font-medium text-white mb-1">{new Date(rec.date + "T00:00:00").toLocaleDateString("id-ID", { weekday: "long", day: "numeric", month: "long" })}</p>
                      <div className="flex flex-wrap gap-1">
                        {rec.absences.map((a: any, i: number) => (
                          <Badge key={i} className="bg-red-500/20 text-red-300 border-red-500/20 text-xs">{a.name}{a.reason ? ` (${a.reason})` : ""}</Badge>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              );
            })()}
          </CardContent>
        </Card>

        <div className="text-center text-xs text-slate-600 pb-4">
          👑 Crown Allstar Cheerleading
        </div>
      </div>

      <Dialog open={editDialogOpen} onOpenChange={setEditDialogOpen}>
        <DialogContent className="bg-slate-900 border-white/10 text-white max-w-md">
          <DialogHeader>
            <DialogTitle>Edit Jadwal</DialogTitle>
            <DialogDescription className="text-slate-400">
              {editingDate &&
                new Date(editingDate + "T00:00:00").toLocaleDateString("id-ID", {
                  weekday: "long",
                  year: "numeric",
                  month: "long",
                  day: "numeric",
                })}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 pt-4">
            <div>
              <label className="text-sm text-slate-400 block mb-1.5">
                Status
              </label>
              <Select
                value={editForm.status}
                onValueChange={(v) =>
                  setEditForm({ ...editForm, status: v as ScheduleStatus })
                }
              >
                <SelectTrigger className="bg-white/5 border-white/10 text-white">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent className="bg-slate-800 border-white/10 text-white">
                  <SelectItem value="latihan" className="focus:bg-slate-700 focus:text-white cursor-pointer focus:bg-white/10">Latihan Rutin</SelectItem>
                  <SelectItem value="libur" className="focus:bg-slate-700 focus:text-white cursor-pointer focus:bg-white/10">Libur</SelectItem>
                  <SelectItem value="tambahan" className="focus:bg-slate-700 focus:text-white cursor-pointer focus:bg-white/10">Latihan Tambahan</SelectItem>
                  <SelectItem value="event" className="focus:bg-slate-700 focus:text-white cursor-pointer focus:bg-white/10">Event & Lomba</SelectItem>
                </SelectContent>
              </Select>
            </div>

            {editForm.status !== "libur" && editForm.status !== "event" && (
              <>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-sm text-slate-400 block mb-1.5">
                    Jam Mulai
                  </label>
                  <Input
                    type="time"
                    value={editForm.timeStart}
                    onChange={(e) =>
                      setEditForm({ ...editForm, timeStart: e.target.value })
                    }
                    className="bg-white/5 border-white/10 text-white [color-scheme:dark]"
                  />
                </div>
                <div>
                  <label className="text-sm text-slate-400 block mb-1.5">
                    Jam Selesai
                  </label>
                  <Input
                    type="time"
                    value={editForm.timeEnd}
                    onChange={(e) =>
                      setEditForm({ ...editForm, timeEnd: e.target.value })
                    }
                    className="bg-white/5 border-white/10 text-white [color-scheme:dark]"
                  />
                </div>
              </div>
              
              <div className="mt-4">
                <label className="text-sm text-slate-400 block mb-1.5">
                  Warna Baju (Opsional)
                </label>
                <Select
                  value={editForm.shirtColorName || "auto"}
                  onValueChange={(v) => setEditForm({ ...editForm, shirtColorName: v === "auto" ? "" : v })}
                >
                  <SelectTrigger className="bg-white/5 border-white/10 text-white w-full">
                    <SelectValue placeholder="Otomatis" />
                  </SelectTrigger>
                  <SelectContent className="bg-slate-800 border-white/10 text-white">
                    <SelectItem value="auto" className="focus:bg-slate-700 focus:text-white cursor-pointer">Otomatis / Ikuti Algoritma</SelectItem>
                    {SHIRT_COLORS.map(c => (
                      <SelectItem key={c.name} value={c.name} className="focus:bg-slate-700 focus:text-white cursor-pointer">
                        <div className="flex items-center gap-2">
                          <div className="w-3 h-3 rounded-full border border-white/20" style={{backgroundColor: c.hex}}></div>
                          {c.name}
                        </div>
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="mt-4">
                <label className="text-sm text-slate-400 block mb-1.5">
                  Lokasi Latihan
                </label>
                <div className="flex gap-2">
                  {CITIES.map((c) => (
                    <button
                      key={c}
                      type="button"
                      onClick={() => setEditForm({ ...editForm, city: c })}
                      className={`flex-1 py-2.5 rounded-lg text-sm font-medium border transition-all ${
                        editForm.city === c
                          ? CITY_META[c].badge
                          : "bg-white/5 text-slate-400 border-white/10 hover:bg-white/10"
                      }`}
                    >
                      {CITY_META[c].emoji} {c}
                    </button>
                  ))}
                </div>
              </div>
              <DivisionPicker value={editForm.divisions} onChange={(divisions) => setEditForm({ ...editForm, divisions })} />
              </>
            )}

            <div>
              <label className="text-sm text-slate-400 block mb-1.5">
                Catatan (opsional)
              </label>
              <Input
                type="text"
                placeholder="Mis: Bawa perlengkapan tambahan..."
                value={editForm.note}
                onChange={(e) =>
                  setEditForm({ ...editForm, note: e.target.value })
                }
                className="bg-white/5 border-white/10 text-white placeholder:text-slate-500"
              />
            </div>

            <div className="flex gap-2 pt-4">
              <Button
                onClick={() => setEditDialogOpen(false)}
                variant="outline"
                className="flex-1 border-white/10 text-slate-300 hover:bg-white/5"
              >
                Batal
              </Button>
              <Button
                onClick={deleteSchedule}
                variant="outline"
                className="border-red-500/30 text-red-400 hover:bg-red-500/10"
              >
                {!editingId
                  ? "Tiadakan"
                  : editForm.status === "libur"
                  ? "Aktifkan Lagi"
                  : "Hapus"}
              </Button>
              <Button
                onClick={saveSchedule}
                className="flex-1 bg-cyan-600 hover:bg-cyan-500 text-white"
              >
                Simpan
              </Button>
            </div>

            {(editForm.status === "latihan" || editForm.status === "tambahan") && (
              <Button
                onClick={() => { setEditDialogOpen(false); openAbsenceDialog(editingDate || ""); }}
                variant="outline"
                className="w-full border-orange-500/30 text-orange-400 hover:bg-orange-500/10 mt-1"
              >
                <UserX className="mr-2 h-4 w-4" />
                Atur Izin Atlit
              </Button>
            )}

            {isAdmin && editingDate && editForm.status !== "libur" && editForm.status !== "event" && editForm.city !== "Gabungan" && (
              <Button
                onClick={() => {
                  // Buka form tambah dengan tanggal yang sama dan kota lawan,
                  // supaya latihan Bandung + Jakarta di hari yang sama dibuat
                  // sebagai dua entry terpisah (jam & jersey bisa beda).
                  const otherCity: City = editForm.city === "Jakarta" ? "Bandung" : "Jakarta";
                  const dow = new Date(editingDate + "T00:00:00").getDay();
                  setEditDialogOpen(false);
                  setAddForm({
                    date: editingDate,
                    status: "latihan",
                    timeStart: dow === 0 ? "10:00" : "19:00",
                    timeEnd: dow === 0 ? "13:00" : "22:00",
                    note: "",
                    city: otherCity,
                    divisions: [],
                  });
                  setAddDialogOpen(true);
                }}
                variant="outline"
                className="w-full border-cyan-500/30 text-cyan-300 hover:bg-cyan-500/10 mt-1"
              >
                + Tambah Latihan {editForm.city === "Jakarta" ? "Bandung" : "Jakarta"} di Tanggal Ini
              </Button>
            )}
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={addDialogOpen} onOpenChange={setAddDialogOpen}>
        <DialogContent className="bg-slate-900 border-white/10 text-white max-w-md">
          <DialogHeader>
            <DialogTitle>Tambah Jadwal</DialogTitle>
            <DialogDescription className="text-slate-400">
              Tambahkan jadwal latihan baru
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 pt-4">
            <div>
              <label className="text-sm text-slate-400 block mb-1.5">
                Tanggal
              </label>
              <Input
                type="date"
                value={addForm.date}
                onChange={(e) => {
                  const newDate = e.target.value;
                  const dayOfWeek = new Date(newDate + "T00:00:00").getDay();
                  setAddForm({ 
                    ...addForm, 
                    date: newDate,
                    timeStart: dayOfWeek === 0 ? "10:00" : "19:00",
                    timeEnd: dayOfWeek === 0 ? "13:00" : "22:00"
                  });
                }}
                className="bg-white/5 border-white/10 text-white [color-scheme:dark]"
              />
            </div>

            <div>
              <label className="text-sm text-slate-400 block mb-1.5">
                Status
              </label>
              <Select
                value={addForm.status}
                onValueChange={(v) =>
                  setAddForm({ ...addForm, status: v as ScheduleStatus })
                }
              >
                <SelectTrigger className="bg-white/5 border-white/10 text-white">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent className="bg-slate-800 border-white/10 text-white">
                  <SelectItem value="latihan" className="focus:bg-slate-700 focus:text-white cursor-pointer focus:bg-white/10">Latihan Rutin</SelectItem>
                  <SelectItem value="libur" className="focus:bg-slate-700 focus:text-white cursor-pointer focus:bg-white/10">Libur</SelectItem>
                  <SelectItem value="tambahan" className="focus:bg-slate-700 focus:text-white cursor-pointer focus:bg-white/10">Latihan Tambahan</SelectItem>
                  <SelectItem value="event" className="focus:bg-slate-700 focus:text-white cursor-pointer focus:bg-white/10">Event & Lomba</SelectItem>
                </SelectContent>
              </Select>
            </div>

            {addForm.status !== "libur" && addForm.status !== "event" && (
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-sm text-slate-400 block mb-1.5">
                    Jam Mulai
                  </label>
                  <Input
                    type="time"
                    value={addForm.timeStart}
                    onChange={(e) =>
                      setAddForm({ ...addForm, timeStart: e.target.value })
                    }
                    className="bg-white/5 border-white/10 text-white [color-scheme:dark]"
                  />
                </div>
                <div>
                  <label className="text-sm text-slate-400 block mb-1.5">
                    Jam Selesai
                  </label>
                  <Input
                    type="time"
                    value={addForm.timeEnd}
                    onChange={(e) =>
                      setAddForm({ ...addForm, timeEnd: e.target.value })
                    }
                    className="bg-white/5 border-white/10 text-white [color-scheme:dark]"
                  />
                </div>
              </div>
            )}

            {addForm.status !== "libur" && addForm.status !== "event" && (
              <div>
                <label className="text-sm text-slate-400 block mb-1.5">
                  Lokasi Latihan
                </label>
                <div className="flex gap-2">
                  {CITIES.map((c) => (
                    <button
                      key={c}
                      type="button"
                      onClick={() => setAddForm({ ...addForm, city: c })}
                      className={`flex-1 py-2.5 rounded-lg text-sm font-medium border transition-all ${
                        addForm.city === c
                          ? CITY_META[c].badge
                          : "bg-white/5 text-slate-400 border-white/10 hover:bg-white/10"
                      }`}
                    >
                      {CITY_META[c].emoji} {c}
                    </button>
                  ))}
                </div>
                <DivisionPicker value={addForm.divisions} onChange={(divisions) => setAddForm({ ...addForm, divisions })} />
              </div>
            )}

            <div>
              <label className="text-sm text-slate-400 block mb-1.5">
                Catatan (opsional)
              </label>
              <Input
                type="text"
                placeholder="Mis: Latihan khusus stunt..."
                value={addForm.note}
                onChange={(e) =>
                  setAddForm({ ...addForm, note: e.target.value })
                }
                className="bg-white/5 border-white/10 text-white placeholder:text-slate-500"
              />
            </div>

            <div className="flex gap-2 pt-4">
              <Button
                onClick={() => setAddDialogOpen(false)}
                variant="outline"
                className="flex-1 border-white/10 text-slate-300 hover:bg-white/5"
              >
                Batal
              </Button>
              <Button
                onClick={addCustomSchedule}
                className="flex-1 bg-cyan-600 hover:bg-cyan-500 text-white"
              >
                Tambahkan
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

        <Dialog open={absenceDialogOpen} onOpenChange={setAbsenceDialogOpen}>
          <DialogContent className="bg-slate-900 border-white/10 text-white max-w-lg max-h-[90vh] flex flex-col p-0 gap-0">
            <div className="p-4 pb-3 border-b border-white/10">
              <DialogHeader>
                <DialogTitle className="text-white flex items-center gap-2">
                  <UserX className="h-5 w-5 text-orange-400" />
                  {absenceMode === "self" ? "Izin Saya" : "Atur Izin Atlit"}
                </DialogTitle>
                <DialogDescription className="text-slate-400 text-sm">
                  {selectedAbsenceDate && new Date(selectedAbsenceDate + "T00:00:00").toLocaleDateString("id-ID", {
                    weekday: "long", day: "numeric", month: "long", year: "numeric"
                  })}
                  {absenceMode === "admin" && absenceForm.length > 0 && (
                    <span className="ml-2 text-orange-400 font-medium">• {absenceForm.length} izin</span>
                  )}
                  {absenceMode === "self" && selfCutoff && (
                    <span className={`ml-2 font-medium ${selfIzinLocked ? "text-red-400" : "text-orange-400"}`}>
                      • Batas izin {selfCutoff.toLocaleString("id-ID", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })} (H-8 jam)
                    </span>
                  )}
                </DialogDescription>
                {absenceMode === "self" && selfIzinLocked && (
                  <p className="mt-2 text-xs text-red-300 bg-red-500/10 border border-red-500/20 rounded-lg px-2.5 py-1.5">
                    Batas izin (H-8 jam sebelum latihan) sudah lewat — hubungi admin kalau tetap perlu izin.
                  </p>
                )}
              </DialogHeader>

              <div className={`flex gap-1.5 mt-3 ${absenceMode === "self" ? "hidden" : ""}`}>
                {(["all", "All Girl", "Coed"] as const).map(div => (
                  <button
                    key={div}
                    onClick={() => setAbsenceDivFilter(div)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-all ${
                      absenceDivFilter === div
                        ? div === "All Girl"
                          ? "bg-pink-500/20 text-pink-300 ring-1 ring-pink-500/40"
                          : div === "Coed"
                          ? "bg-blue-500/20 text-blue-300 ring-1 ring-blue-500/40"
                          : "bg-white/10 text-white ring-1 ring-white/20"
                        : "bg-white/5 text-slate-400 hover:bg-white/10"
                    }`}
                  >
                    {div === "all" ? "Semua" : div}
                    <span className="ml-1 opacity-60">
                      ({div === "all"
                        ? athleteList.length
                        : athleteList.filter(a => a.divisions.includes(div)).length})
                    </span>
                  </button>
                ))}
              </div>

              <div className={`relative mt-3 ${absenceMode === "self" ? "hidden" : ""}`}>
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-500" />
                <Input
                  placeholder="Cari nama atlit..."
                  value={athleteSearch}
                  onChange={(e) => setAthleteSearch(e.target.value)}
                  className="bg-white/5 border-white/10 text-white pl-9 h-9"
                />
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-4 space-y-1.5 min-h-0">
              {(absenceMode === "self" && selfAthlete ? [selfAthlete] : athleteList)
                .filter(a => {
                  if (absenceMode === "self") return true;
                  const matchSearch = a.name.toLowerCase().includes(athleteSearch.toLowerCase());
                  const matchDiv = absenceDivFilter === "all" || a.divisions.includes(absenceDivFilter);
                  return matchSearch && matchDiv;
                })
                .map(athlete => {
                  const isChecked = absenceForm.some(a => a.name === athlete.name);
                  return (
                    <div
                      key={athlete.name}
                      className={`rounded-xl border p-3 transition-all ${
                        isChecked
                          ? "border-orange-500/40 bg-orange-500/10 shadow-lg shadow-orange-500/5"
                          : "border-white/5 bg-white/[0.03] hover:bg-white/[0.06]"
                      }`}
                    >
                      <div
                        className={`flex items-center gap-3 ${selfIzinLocked ? "" : "cursor-pointer"}`}
                        onClick={() => { if (!selfIzinLocked) toggleAbsenceAthlete(athlete.name); }}
                      >
                        <Checkbox
                          checked={isChecked}
                          disabled={selfIzinLocked}
                          onCheckedChange={() => { if (!selfIzinLocked) toggleAbsenceAthlete(athlete.name); }}
                          className="data-[state=checked]:bg-orange-500 data-[state=checked]:border-orange-500"
                        />
                        <span className="text-sm text-slate-200 flex-1">{athlete.name}</span>
                        <div className="flex gap-1">
                          {athlete.divisions.includes("All Girl") && (
                            <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-pink-500/20 text-pink-300 border border-pink-500/20">AG</span>
                          )}
                          {athlete.divisions.includes("Coed") && (
                            <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-blue-500/20 text-blue-300 border border-blue-500/20">Coed</span>
                          )}
                        </div>
                      </div>
                      {isChecked && (
                        <div className="pl-7 mt-2" onClick={(e) => e.stopPropagation()}>
                          <Input
                            placeholder="Alasan izin (wajib diisi)..."
                            disabled={selfIzinLocked}
                            value={absenceForm.find(a => a.name === athlete.name)?.reason || ""}
                            onChange={(e) => updateAbsenceReason(athlete.name, e.target.value)}
                            className="h-8 text-xs bg-black/30 border-white/10 text-white"
                          />
                        </div>
                      )}
                    </div>
                  );
                })}
            </div>

            <div className="p-4 pt-3 border-t border-white/10 bg-slate-900/80 backdrop-blur-sm">
              <Button
                onClick={saveAbsences}
                disabled={selfIzinLocked}
                className="w-full bg-gradient-to-r from-cyan-500 to-blue-600 hover:from-cyan-400 hover:to-blue-500 text-white border-0 h-11 text-sm font-medium disabled:opacity-50"
              >
                {absenceMode === "self" ? "Simpan Izin Saya" : `Simpan${absenceForm.length > 0 ? ` (${absenceForm.length} izin)` : ""}`}
              </Button>
            </div>
          </DialogContent>
        </Dialog>

        {toast && (
          <div className={`fixed bottom-6 left-1/2 -translate-x-1/2 z-[100] px-5 py-3 rounded-xl text-sm font-medium shadow-2xl transition-all duration-300 ${
            toast.type === 'success'
              ? 'bg-emerald-500/90 text-white backdrop-blur-sm shadow-emerald-500/20'
              : 'bg-rose-500/90 text-white backdrop-blur-sm shadow-rose-500/20'
          }`}>
            {toast.type === 'success' ? '✅' : '❌'} {toast.message}
          </div>
        )}
    </div>
  );
}
