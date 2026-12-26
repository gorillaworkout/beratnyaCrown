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
import { PageHeader } from "@/components/app-shell";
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

const glassCardClass = "border-border bg-card";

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
  Bandung: { emoji: "🏔️", label: "Bandung", badge: "border-info/40 text-info" },
  Jakarta: { emoji: "🏙️", label: "Jakarta", badge: "border-warning/40 text-warning" },
  Gabungan: { emoji: "🤝", label: "Gabungan", badge: "border-primary/40 text-primary" },
};
// Kode pendek untuk tempat yang sempit.
const CITY_CODE: Record<City, string> = { Bandung: "BDG", Jakarta: "JKT", Gabungan: "GAB" };
const CITY_DOT: Record<City, string> = { Bandung: "bg-info", Jakarta: "bg-warning", Gabungan: "bg-primary" };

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
      <label className="text-sm text-muted-foreground block mb-1.5">Divisi yang latihan</label>
      <div className="flex gap-2">
        {DIVISIONS.map((division) => (
          <button
            key={division}
            type="button"
            onClick={() => toggle(division)}
            className={`flex-1 py-2 rounded-lg text-sm font-medium border transition-all ${
              value.includes(division)
                ? "bg-warning/15 text-amber-200 border-amber-500/40"
                : "bg-card text-muted-foreground border-border hover:bg-secondary"
            }`}
          >
            {value.includes(division) ? "☑" : "☐"} {division}
          </button>
        ))}
      </div>
      <p className="text-xs text-subtle mt-1.5">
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
  // Day tapped in the calendar; null = today.
  const [selectedDate, setSelectedDate] = useState<string | null>(null);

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
          <div className="h-9 w-9 animate-spin rounded-full border-2 border-border border-t-primary" />
          <p className="text-sm text-muted-foreground">Memuat jadwal…</p>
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

  const selectedDay = selectedDate ?? todayStr;
  const selectedEntries = schedule.filter((s) => s.date === selectedDay);
  const isCurrentMonthView = todayStr.startsWith(`${currentYear}-${String(currentMonth + 1).padStart(2, "0")}`);
  const nextSession = schedule.find((s) => s.date > todayStr && isTraining(s.status));
  const fmtDay = (dateStr: string, opts: Intl.DateTimeFormatOptions = { weekday: "long", day: "numeric", month: "long" }) =>
    new Date(`${dateStr}T00:00:00`).toLocaleDateString("id-ID", opts);
  const absenceRecord = (dateStr: string) => absences.find((a) => a.date === dateStr);

  // One row per session, used for the selected day and the month list.
  const renderSessionRow = (entry: ScheduleEntry, showDate: boolean) => {
    const training = isTraining(entry.status);
    const d = new Date(`${entry.date}T00:00:00`);
    const absCount = training ? getAbsenceCount(entry.date) : 0;
    const absRec = absenceRecord(entry.date);
    const selfIzin = !!selfAthlete && !!absRec?.absences.some((a) => a.name === selfAthlete.name);
    const canIzin = training && !isAdmin && !!selfAthlete && entry.date >= todayStr && canSelfIzinOn(entry.city);
    const title = entry.status === "event" && entry.eventName
      ? entry.eventName
      : entry.status === "libur"
        ? `Libur${entry.city ? ` ${CITY_META[entry.city].label}` : ""}`
        : entry.status === "tambahan" ? "Latihan tambahan" : "Latihan";
    return (
      <div
        className={`relative flex gap-3 py-3.5 pl-4 pr-3 ${isAdmin ? "tap cursor-pointer" : ""}`}
        onClick={() => isAdmin && openEditDialog(entry)}
      >
        {/* Jersey stripe: the shirt of the session, the one thing athletes check before leaving home. */}
        <span
          aria-hidden
          className="absolute inset-y-3 left-0 w-1 rounded-r"
          style={{ backgroundColor: training ? entry.shirtColor?.hex ?? "hsl(var(--primary))" : "transparent" }}
        />
        {showDate && (
          <div className="w-11 shrink-0 text-center">
            <p className="num text-2xl leading-none text-foreground">{d.getDate()}</p>
            <p className="mt-0.5 text-xs text-muted-foreground">{d.toLocaleDateString("id-ID", { weekday: "short" })}</p>
          </div>
        )}
        <div className="min-w-0 flex-1">
          <p className={`font-semibold ${entry.status === "libur" ? "text-muted-foreground" : "text-foreground"}`}>
            {entry.status === "event" && <span className="mr-1">{entry.eventEmoji || "🏆"}</span>}
            {title}
          </p>
          <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
            {training && entry.shirtColor && (
              <span className="pill">
                <span className="h-2.5 w-2.5 rounded-full ring-1 ring-white/25" style={{ backgroundColor: entry.shirtColor.hex }} />
                Kaos {entry.shirtColor.name.toLowerCase()}
              </span>
            )}
            {training && entry.city && (
              <span className="pill">
                <span className={`h-2 w-2 rounded-full ${CITY_DOT[entry.city]}`} />
                {CITY_META[entry.city].label}
              </span>
            )}
            {training && divisionsLabel(entry.divisions) && <span className="pill">{divisionsLabel(entry.divisions)}</span>}
            {entry.holidayName && <span className="pill border-ribbon/40 text-[#F0606E]">{entry.holidayName}</span>}
          </div>
          {training && (
            absCount > 0 ? (
              <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">
                <span className="font-semibold text-warning">{absCount} izin</span>
                {": "}{absRec?.absences.map((a) => a.name).join(", ")}
              </p>
            ) : entry.date <= todayStr || isCurrentMonthView ? (
              <p className="mt-1.5 text-xs font-medium text-success">Full team</p>
            ) : null
          )}
          {canIzin && (
            <button
              type="button"
              onClick={(e) => { e.stopPropagation(); openAbsenceDialog(entry.date, "self"); }}
              className="mt-2 rounded-md border border-border px-3 py-1.5 text-xs font-medium text-foreground transition-colors hover:bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              {selfIzin ? "Saya izin · ubah" : "Saya izin"}
            </button>
          )}
        </div>
        {training && entry.timeStart && (
          <div className="shrink-0 text-right">
            <p className="num text-2xl leading-none text-foreground">{entry.timeStart}</p>
            {entry.timeEnd && <p className="mt-1 text-xs text-muted-foreground">sampai {entry.timeEnd}</p>}
          </div>
        )}
        {isAdmin && <Edit2 className="mt-1 h-3.5 w-3.5 shrink-0 self-start text-subtle" aria-hidden />}
      </div>
    );
  };

  const kejurda = events.find((e) => e.name.toLowerCase().includes("kejurda"));
  const kejurnas = events.find((e) => e.name.toLowerCase().includes("kejurnas"));

  return (
    <div className="page max-w-6xl">
      <PageHeader
        title="Jadwal"
        description="Rabu dan Sabtu latihan rutin, Minggu full team, ditambah latihan tambahan."
        actions={
          <>
            <Button
              onClick={fetchScheduleData}
              disabled={isSyncing}
              variant="outline"
              size="icon"
              aria-label="Muat ulang jadwal"
              title="Muat ulang jadwal"
            >
              <RefreshCw className={`h-4 w-4 ${isSyncing ? "animate-spin" : ""}`} />
            </Button>
            {isAdmin && (
              <Button onClick={() => setAddDialogOpen(true)}>
                <Plus className="mr-1 h-4 w-4" /> Sesi baru
              </Button>
            )}
          </>
        }
      />

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="space-y-6">
          {/* Today: the answer athletes open the app for. */}
          <section aria-label="Hari ini" className="shield overflow-hidden">
            {todayTrainings.length > 0 ? (
              todayTrainings.map((entry, i) => (
                <div key={`${entry.city}-${entry.timeStart}`} className={`relative flex flex-wrap items-end gap-x-6 gap-y-4 p-5 pl-7 ${i > 0 ? "border-t border-border" : ""}`}>
                  <span aria-hidden className="absolute inset-y-0 left-0 w-2" style={{ backgroundColor: entry.shirtColor?.hex ?? "hsl(var(--primary))" }} />
                  <div className="min-w-0 flex-1">
                    <p className="text-sm text-muted-foreground">Hari ini, {fmtDay(todayStr)}</p>
                    <p className="display mt-1 text-6xl text-foreground md:text-7xl">
                      {entry.timeStart}
                      {entry.timeEnd && <span className="text-muted-foreground">–{entry.timeEnd}</span>}
                    </p>
                    <div className="mt-3 flex flex-wrap gap-1.5">
                      {entry.shirtColor && (
                        <span className="pill text-foreground">
                          <span className="h-3 w-3 rounded-full ring-1 ring-white/25" style={{ backgroundColor: entry.shirtColor.hex }} />
                          Kaos {entry.shirtColor.name.toLowerCase()}
                        </span>
                      )}
                      {entry.city && (
                        <span className="pill text-foreground">
                          <span className={`h-2 w-2 rounded-full ${CITY_DOT[entry.city]}`} />
                          {CITY_META[entry.city].label}
                        </span>
                      )}
                      {divisionsLabel(entry.divisions) && <span className="pill text-foreground">{divisionsLabel(entry.divisions)}</span>}
                      {entry.status === "tambahan" && <span className="pill text-foreground">Tambahan</span>}
                    </div>
                  </div>
                  {i === 0 && (
                    <div className="flex flex-wrap gap-2">
                      {isAdmin ? (
                        <Button onClick={() => openAbsenceDialog(todayStr, "admin")}>
                          <UserX className="mr-1.5 h-4 w-4" />
                          Catat izin{getAbsenceCount(todayStr) > 0 ? ` (${getAbsenceCount(todayStr)})` : ""}
                        </Button>
                      ) : selfAthlete && canSelfIzinOn(entry.city) ? (
                        <Button onClick={() => openAbsenceDialog(todayStr, "self")}>
                          {absenceRecord(todayStr)?.absences.some((a) => a.name === selfAthlete.name) ? "Ubah izin saya" : "Ajukan izin"}
                        </Button>
                      ) : null}
                    </div>
                  )}
                </div>
              ))
            ) : (
              <div className="p-5">
                <p className="text-sm text-muted-foreground">Hari ini, {fmtDay(todayStr)}</p>
                <p className="display mt-1 text-5xl text-foreground">Tidak ada latihan</p>
                {nextSession ? (
                  <p className="mt-3 text-sm text-muted-foreground">
                    Latihan berikutnya {fmtDay(nextSession.date, { weekday: "long", day: "numeric", month: "short" })}
                    {nextSession.timeStart ? `, ${nextSession.timeStart}` : ""}
                    {nextSession.shirtColor ? `, kaos ${nextSession.shirtColor.name.toLowerCase()}` : ""}.
                  </p>
                ) : !isCurrentMonthView ? (
                  <button type="button" onClick={goToday} className="mt-3 text-sm font-medium text-primary hover:text-primary-hover">
                    Kembali ke bulan ini
                  </button>
                ) : null}
              </div>
            )}
          </section>

          {/* Calendar: shirt colour per training day. */}
          <section aria-label="Kalender" className="surface p-4 md:p-5">
            <div className="mb-4 flex items-center justify-between gap-2">
              <h2 className="display text-3xl text-foreground">{formatMonthYear(currentYear, currentMonth)}</h2>
              <div className="flex items-center gap-1">
                {!isCurrentMonthView && (
                  <Button variant="ghost" size="sm" onClick={() => { goToday(); setSelectedDate(null); }} className="text-primary hover:text-primary-hover">
                    Hari ini
                  </Button>
                )}
                <Button variant="ghost" size="icon" onClick={prevMonth} aria-label="Bulan sebelumnya">
                  <ChevronLeft className="h-5 w-5" />
                </Button>
                <Button variant="ghost" size="icon" onClick={nextMonth} aria-label="Bulan berikutnya">
                  <ChevronRight className="h-5 w-5" />
                </Button>
              </div>
            </div>

            <div className="grid grid-cols-7 text-center text-xs font-medium text-subtle">
              {SHORT_DAY_NAMES.map((d, i) => (
                <div key={d} className={`pb-2 ${[2, 5, 6].includes(i) ? "text-muted-foreground" : ""}`}>{d}</div>
              ))}
            </div>

            <div className="grid grid-cols-7 gap-y-1">
              {calendarGrid.map((cell, idx) => {
                if (cell === null) return <div key={`empty-${idx}`} className="h-14" />;
                const dateStr = `${currentYear}-${String(currentMonth + 1).padStart(2, "0")}-${String(cell).padStart(2, "0")}`;
                const dayEntries = schedule.filter((s) => s.date === dateStr);
                const trainings = dayEntries.filter((s) => isTraining(s.status));
                const eventEntry = dayEntries.find((s) => s.status === "event");
                const offOnly = trainings.length === 0 && !eventEntry && dayEntries.some((s) => s.status === "libur");
                const holiday = dayEntries.find((s) => s.holidayName)?.holidayName;
                const isToday = dateStr === todayStr;
                const isSelected = dateStr === selectedDay;
                const isPast = dateStr < todayStr;
                const label = [
                  fmtDay(dateStr),
                  ...trainings.map((t) => `${t.status === "tambahan" ? "latihan tambahan" : "latihan"}${t.city ? ` ${t.city}` : ""}${t.timeStart ? ` ${t.timeStart}` : ""}${t.shirtColor ? `, kaos ${t.shirtColor.name}` : ""}`),
                  eventEntry?.eventName,
                  offOnly ? "libur" : undefined,
                  holiday ?? undefined,
                ].filter(Boolean).join(", ");
                return (
                  <button
                    key={dateStr}
                    type="button"
                    aria-label={label}
                    aria-pressed={isSelected}
                    title={label}
                    onClick={() => setSelectedDate(dateStr)}
                    className="group flex h-14 flex-col items-center justify-start gap-1 rounded-md pt-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <span
                      className={`num flex h-8 w-8 items-center justify-center rounded-full text-[15px] transition-colors ${
                        isToday
                          ? "bg-primary text-primary-foreground"
                          : isSelected
                            ? "bg-secondary text-foreground ring-1 ring-primary"
                            : holiday
                              ? "text-[#F0606E] group-hover:bg-secondary"
                              : isPast
                                ? "text-subtle group-hover:bg-secondary"
                                : "text-foreground group-hover:bg-secondary"
                      }`}
                    >
                      {cell}
                    </span>
                    <span className="flex h-2.5 items-center gap-1" aria-hidden>
                      {trainings.map((t) => (
                        <span
                          key={`${t.city}-${t.timeStart}`}
                          className={`h-2 w-2 rounded-full ${t.status === "tambahan" ? "ring-[1.5px] ring-primary ring-offset-1 ring-offset-card" : t.shirtColor?.name === "Hitam" ? "ring-1 ring-white/40" : ""} ${isPast ? "opacity-50" : ""}`}
                          style={{ backgroundColor: t.shirtColor?.hex ?? "hsl(var(--primary))" }}
                        />
                      ))}
                      {eventEntry && <span className="text-[10px] leading-none">{eventEntry.eventEmoji || "🏆"}</span>}
                      {offOnly && <span className="h-0.5 w-2.5 rounded bg-ribbon/80" />}
                    </span>
                  </button>
                );
              })}
            </div>

            <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-border pt-3 text-xs text-muted-foreground">
              <span className="flex items-center gap-1.5">
                <span className="flex gap-0.5">
                  {SHIRT_COLORS.slice(0, 4).map((c) => <span key={c.name} className="h-2 w-2 rounded-full" style={{ backgroundColor: c.hex }} />)}
                </span>
                Latihan, warna kaos
              </span>
              <span className="flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-muted-foreground ring-[1.5px] ring-primary ring-offset-1 ring-offset-card" />
                Tambahan
              </span>
              <span className="flex items-center gap-1.5"><span className="h-0.5 w-2.5 rounded bg-ribbon/80" />Libur</span>
              <span className="flex items-center gap-1.5"><span className="num text-[#F0606E]">17</span>Tanggal merah</span>
              <a
                href={typeof window !== "undefined" ? window.location.origin.replace(/^https?/, "webcal") + "/api/calendar" : "webcal:///api/calendar"}
                className="ml-auto inline-flex items-center gap-1.5 font-medium text-foreground hover:text-primary"
              >
                <Calendar className="h-3.5 w-3.5" aria-hidden />
                Tambah ke kalender HP
              </a>
            </div>
          </section>

          {/* The tapped day. */}
          <section aria-label="Sesi terpilih" className="surface overflow-hidden">
            <div className="flex items-center justify-between gap-2 border-b border-border px-4 py-3">
              <h2 className="font-semibold text-foreground">{selectedDay === todayStr ? "Hari ini" : fmtDay(selectedDay)}</h2>
              {isAdmin && selectedEntries.some((e) => isTraining(e.status)) && (
                <button
                  type="button"
                  onClick={() => openAbsenceDialog(selectedDay, "admin")}
                  className="text-sm font-medium text-primary hover:text-primary-hover"
                >
                  Catat izin
                </button>
              )}
            </div>
            {selectedEntries.length > 0 ? (
              <div className="divide-y divide-border">
                {selectedEntries.map((entry) => (
                  <div key={entry.id ?? `${entry.date}-${entry.city ?? "x"}-${entry.status}`}>{renderSessionRow(entry, false)}</div>
                ))}
              </div>
            ) : (
              <div className="flex items-center justify-between gap-3 px-4 py-5">
                <p className="text-sm text-muted-foreground">Tidak ada jadwal di tanggal ini.</p>
                {isAdmin && (
                  <Button variant="outline" size="sm" onClick={() => { setAddForm((f) => ({ ...f, date: selectedDay })); setAddDialogOpen(true); }}>
                    <Plus className="mr-1 h-4 w-4" /> Tambah sesi
                  </Button>
                )}
              </div>
            )}
          </section>

          {/* Whole month, for planning ahead. */}
          <section aria-labelledby="month-list" className="surface overflow-hidden">
            <div className="flex items-baseline justify-between gap-2 border-b border-border px-4 py-3">
              <h2 id="month-list" className="font-semibold text-foreground">Semua jadwal {formatMonthYear(currentYear, currentMonth)}</h2>
              <p className="text-sm text-muted-foreground">{totalSessions} latihan</p>
            </div>
            {schedule.length > 0 ? (
              <div className="divide-y divide-border">
                {schedule.map((entry, entryIdx) => (
                  <div
                    key={entry.id ?? `${entry.date}-${entry.city ?? "default"}-${entry.status}`}
                    {...(schedule.findIndex((s) => s.date === entry.date) === entryIdx ? { id: `jadwal-${entry.date}` } : {})}
                    className={entry.date === todayStr ? "bg-primary/[0.06]" : entry.date < todayStr ? "opacity-60" : ""}
                  >
                    {renderSessionRow(entry, true)}
                  </div>
                ))}
              </div>
            ) : (
              <p className="px-4 py-8 text-center text-sm text-muted-foreground">Belum ada jadwal bulan ini.</p>
            )}
          </section>
        </div>

        <aside className="space-y-6">
          {/* Competitions and how many sessions are left before them. */}
          <section aria-labelledby="events-title" className="surface p-4">
            <h2 id="events-title" className="display mb-3 text-2xl text-foreground">Menuju lomba</h2>
            {events.length === 0 && <p className="text-sm text-muted-foreground">Belum ada lomba yang dijadwalkan.</p>}
            <ul className="space-y-3">
              {[...events].sort((a, b) => a.date.localeCompare(b.date)).map((ev) => {
                const isPast = ev.date < todayStr;
                const left = isPast ? 0 : daysBetween(todayStr, ev.date);
                const sessionsLeft = getTrainingSessionsUntil(ev.date);
                const fullTeam = (ev === kejurda || ev === kejurnas) && !isPast ? getFullTeamSessionsUntil(ev.date) : null;
                return (
                  <li key={ev.id || ev.date} className={`rounded-md border border-border p-3 ${isPast ? "opacity-50" : ""}`}>
                    <div className="flex items-start gap-3">
                      <span className="text-2xl leading-none" aria-hidden>{ev.emoji || "🏅"}</span>
                      <div className="min-w-0 flex-1">
                        <p className="font-semibold text-foreground">{ev.name}</p>
                        <p className="text-xs text-muted-foreground">{fmtDay(ev.date, { weekday: "short", day: "numeric", month: "long", year: "numeric" })}</p>
                      </div>
                      {!isPast && (
                        <div className="text-right">
                          <p className="num text-3xl leading-none text-primary">{left}</p>
                          <p className="text-xs text-muted-foreground">hari lagi</p>
                        </div>
                      )}
                      {isAdmin && ev.id && (
                        <button
                          type="button"
                          onClick={() => removeEvent(ev.id!)}
                          aria-label={`Hapus ${ev.name}`}
                          className="rounded p-1 text-subtle hover:bg-secondary hover:text-foreground"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                    {!isPast && sessionsLeft > 0 && (
                      <p className="mt-2 text-xs text-muted-foreground">
                        {sessionsLeft} latihan lagi{fullTeam !== null ? `, ${fullTeam} di antaranya full team` : ""}
                      </p>
                    )}
                  </li>
                );
              })}
            </ul>
            {isAdmin && (
              <div className="mt-3 flex gap-2 border-t border-border pt-3">
                <Input type="text" placeholder="Nama lomba" value={newEventName} onChange={(e) => setNewEventName(e.target.value)} className="flex-1" />
                <Input type="date" value={newEventDate} onChange={(e) => setNewEventDate(e.target.value)} className="w-36 [color-scheme:dark]" />
                <Button onClick={addEvent} size="icon" aria-label="Tambah lomba"><Plus className="h-4 w-4" /></Button>
              </div>
            )}
          </section>

          {/* Who asked for leave this month. */}
          <section aria-labelledby="izin-title" className="surface p-4">
            <h2 id="izin-title" className="display mb-3 text-2xl text-foreground">Izin bulan ini</h2>
            {(() => {
              const monthPrefix = `${currentYear}-${String(currentMonth + 1).padStart(2, "0")}`;
              const monthAbsences = absences
                .filter((a) => a.date.startsWith(monthPrefix) && a.absences?.length > 0)
                .sort((a, b) => a.date.localeCompare(b.date));
              if (monthAbsences.length === 0) return <p className="text-sm text-muted-foreground">Belum ada yang izin bulan ini.</p>;
              return (
                <ul className="space-y-3">
                  {monthAbsences.map((rec) => (
                    <li key={rec.date}>
                      <p className="text-sm font-medium text-foreground">{fmtDay(rec.date, { weekday: "short", day: "numeric", month: "short" })}</p>
                      <p className="mt-0.5 text-sm leading-relaxed text-muted-foreground">
                        {rec.absences.map((a) => (a.reason ? `${a.name} (${a.reason})` : a.name)).join(", ")}
                      </p>
                    </li>
                  ))}
                </ul>
              );
            })()}
          </section>

          <p className="text-xs text-subtle">Kalender v0.1.{calendarVersion}</p>
        </aside>
      </div>

      <Dialog open={editDialogOpen} onOpenChange={setEditDialogOpen}>
        <DialogContent className="bg-card border-border text-white max-w-md">
          <DialogHeader>
            <DialogTitle>Edit Jadwal</DialogTitle>
            <DialogDescription className="text-muted-foreground">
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
              <label className="text-sm text-muted-foreground block mb-1.5">
                Status
              </label>
              <Select
                value={editForm.status}
                onValueChange={(v) =>
                  setEditForm({ ...editForm, status: v as ScheduleStatus })
                }
              >
                <SelectTrigger className="bg-card border-border text-white">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent className="bg-secondary border-border text-white">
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
                  <label className="text-sm text-muted-foreground block mb-1.5">
                    Jam Mulai
                  </label>
                  <Input
                    type="time"
                    value={editForm.timeStart}
                    onChange={(e) =>
                      setEditForm({ ...editForm, timeStart: e.target.value })
                    }
                    className="bg-card border-border text-white [color-scheme:dark]"
                  />
                </div>
                <div>
                  <label className="text-sm text-muted-foreground block mb-1.5">
                    Jam Selesai
                  </label>
                  <Input
                    type="time"
                    value={editForm.timeEnd}
                    onChange={(e) =>
                      setEditForm({ ...editForm, timeEnd: e.target.value })
                    }
                    className="bg-card border-border text-white [color-scheme:dark]"
                  />
                </div>
              </div>
              
              <div className="mt-4">
                <label className="text-sm text-muted-foreground block mb-1.5">
                  Warna Baju (Opsional)
                </label>
                <Select
                  value={editForm.shirtColorName || "auto"}
                  onValueChange={(v) => setEditForm({ ...editForm, shirtColorName: v === "auto" ? "" : v })}
                >
                  <SelectTrigger className="bg-card border-border text-white w-full">
                    <SelectValue placeholder="Otomatis" />
                  </SelectTrigger>
                  <SelectContent className="bg-secondary border-border text-white">
                    <SelectItem value="auto" className="focus:bg-slate-700 focus:text-white cursor-pointer">Otomatis / Ikuti Algoritma</SelectItem>
                    {SHIRT_COLORS.map(c => (
                      <SelectItem key={c.name} value={c.name} className="focus:bg-slate-700 focus:text-white cursor-pointer">
                        <div className="flex items-center gap-2">
                          <div className="w-3 h-3 rounded-full border border-border" style={{backgroundColor: c.hex}}></div>
                          {c.name}
                        </div>
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="mt-4">
                <label className="text-sm text-muted-foreground block mb-1.5">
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
                          : "bg-card text-muted-foreground border-border hover:bg-secondary"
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
              <label className="text-sm text-muted-foreground block mb-1.5">
                Catatan (opsional)
              </label>
              <Input
                type="text"
                placeholder="Mis: Bawa perlengkapan tambahan..."
                value={editForm.note}
                onChange={(e) =>
                  setEditForm({ ...editForm, note: e.target.value })
                }
                className="bg-card border-border text-white placeholder:text-subtle"
              />
            </div>

            <div className="flex gap-2 pt-4">
              <Button
                onClick={() => setEditDialogOpen(false)}
                variant="outline"
                className="flex-1 border-border text-foreground/80 hover:bg-secondary"
              >
                Batal
              </Button>
              <Button
                onClick={deleteSchedule}
                variant="outline"
                className="border-ribbon/40 text-[#F0606E] hover:bg-ribbon/10"
              >
                {!editingId
                  ? "Tiadakan"
                  : editForm.status === "libur"
                  ? "Aktifkan Lagi"
                  : "Hapus"}
              </Button>
              <Button
                onClick={saveSchedule}
                className="flex-1 bg-primary hover:bg-primary-hover text-primary-foreground"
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
                className="w-full border-primary/40 text-primary-hover hover:bg-primary/10 mt-1"
              >
                + Tambah Latihan {editForm.city === "Jakarta" ? "Bandung" : "Jakarta"} di Tanggal Ini
              </Button>
            )}
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={addDialogOpen} onOpenChange={setAddDialogOpen}>
        <DialogContent className="bg-card border-border text-white max-w-md">
          <DialogHeader>
            <DialogTitle>Tambah Jadwal</DialogTitle>
            <DialogDescription className="text-muted-foreground">
              Tambahkan jadwal latihan baru
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 pt-4">
            <div>
              <label className="text-sm text-muted-foreground block mb-1.5">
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
                className="bg-card border-border text-white [color-scheme:dark]"
              />
            </div>

            <div>
              <label className="text-sm text-muted-foreground block mb-1.5">
                Status
              </label>
              <Select
                value={addForm.status}
                onValueChange={(v) =>
                  setAddForm({ ...addForm, status: v as ScheduleStatus })
                }
              >
                <SelectTrigger className="bg-card border-border text-white">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent className="bg-secondary border-border text-white">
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
                  <label className="text-sm text-muted-foreground block mb-1.5">
                    Jam Mulai
                  </label>
                  <Input
                    type="time"
                    value={addForm.timeStart}
                    onChange={(e) =>
                      setAddForm({ ...addForm, timeStart: e.target.value })
                    }
                    className="bg-card border-border text-white [color-scheme:dark]"
                  />
                </div>
                <div>
                  <label className="text-sm text-muted-foreground block mb-1.5">
                    Jam Selesai
                  </label>
                  <Input
                    type="time"
                    value={addForm.timeEnd}
                    onChange={(e) =>
                      setAddForm({ ...addForm, timeEnd: e.target.value })
                    }
                    className="bg-card border-border text-white [color-scheme:dark]"
                  />
                </div>
              </div>
            )}

            {addForm.status !== "libur" && addForm.status !== "event" && (
              <div>
                <label className="text-sm text-muted-foreground block mb-1.5">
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
                          : "bg-card text-muted-foreground border-border hover:bg-secondary"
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
              <label className="text-sm text-muted-foreground block mb-1.5">
                Catatan (opsional)
              </label>
              <Input
                type="text"
                placeholder="Mis: Latihan khusus stunt..."
                value={addForm.note}
                onChange={(e) =>
                  setAddForm({ ...addForm, note: e.target.value })
                }
                className="bg-card border-border text-white placeholder:text-subtle"
              />
            </div>

            <div className="flex gap-2 pt-4">
              <Button
                onClick={() => setAddDialogOpen(false)}
                variant="outline"
                className="flex-1 border-border text-foreground/80 hover:bg-secondary"
              >
                Batal
              </Button>
              <Button
                onClick={addCustomSchedule}
                className="flex-1 bg-primary hover:bg-primary-hover text-primary-foreground"
              >
                Tambahkan
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

        <Dialog open={absenceDialogOpen} onOpenChange={setAbsenceDialogOpen}>
          <DialogContent className="bg-card border-border text-white max-w-lg max-h-[90vh] flex flex-col p-0 gap-0">
            <div className="p-4 pb-3 border-b border-border">
              <DialogHeader>
                <DialogTitle className="text-white flex items-center gap-2">
                  <UserX className="h-5 w-5 text-orange-400" />
                  {absenceMode === "self" ? "Izin Saya" : "Atur Izin Atlit"}
                </DialogTitle>
                <DialogDescription className="text-muted-foreground text-sm">
                  {selectedAbsenceDate && new Date(selectedAbsenceDate + "T00:00:00").toLocaleDateString("id-ID", {
                    weekday: "long", day: "numeric", month: "long", year: "numeric"
                  })}
                  {absenceMode === "admin" && absenceForm.length > 0 && (
                    <span className="ml-2 text-orange-400 font-medium">• {absenceForm.length} izin</span>
                  )}
                  {absenceMode === "self" && selfCutoff && (
                    <span className={`ml-2 font-medium ${selfIzinLocked ? "text-[#F0606E]" : "text-orange-400"}`}>
                      • Batas izin {selfCutoff.toLocaleString("id-ID", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })} (H-8 jam)
                    </span>
                  )}
                </DialogDescription>
                {absenceMode === "self" && selfIzinLocked && (
                  <p className="mt-2 text-xs text-[#F0606E] bg-ribbon/10 border border-ribbon/30 rounded-lg px-2.5 py-1.5">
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
                          : "bg-secondary text-white ring-1 ring-white/20"
                        : "bg-card text-muted-foreground hover:bg-secondary"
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
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-subtle" />
                <Input
                  placeholder="Cari nama atlit..."
                  value={athleteSearch}
                  onChange={(e) => setAthleteSearch(e.target.value)}
                  className="bg-card border-border text-white pl-9 h-9"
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
                          ? "border-orange-500/40 bg-orange-500/10 shadow-orange-500/5"
                          : "border-border bg-card hover:bg-white/[0.06]"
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
                        <span className="text-sm text-foreground flex-1">{athlete.name}</span>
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
                            className="h-8 text-xs bg-black/30 border-border text-white"
                          />
                        </div>
                      )}
                    </div>
                  );
                })}
            </div>

            <div className="p-4 pt-3 border-t border-border bg-slate-900/80">
              <Button
                onClick={saveAbsences}
                disabled={selfIzinLocked}
                className="w-full hover:from-cyan-400 hover:to-blue-500 text-white border-0 h-11 text-sm font-medium disabled:opacity-50"
              >
                {absenceMode === "self" ? "Simpan Izin Saya" : `Simpan${absenceForm.length > 0 ? ` (${absenceForm.length} izin)` : ""}`}
              </Button>
            </div>
          </DialogContent>
        </Dialog>

        {toast && (
          <div className={`fixed bottom-6 left-1/2 -translate-x-1/2 z-[100] px-5 py-3 rounded-xl text-sm font-medium  transition-all duration-300 ${
            toast.type === 'success'
              ? 'bg-emerald-500/90 text-white shadow-emerald-500/20'
              : 'bg-rose-500/90 text-white shadow-rose-500/20'
          }`}>
            {toast.type === 'success' ? '✅' : '❌'} {toast.message}
          </div>
        )}
    </div>
  );
}
