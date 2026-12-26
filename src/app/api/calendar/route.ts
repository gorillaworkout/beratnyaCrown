import { NextResponse } from "next/server";
import { isHoliday } from "@/lib/holidays";
import { divisionsLabel, hasRegularBandungSession, isRegularTrainingDay } from "@/lib/team-schedule";

// Dynamic import firebase admin to avoid build issues
let adminDb: any = null;
async function getAdminDb() {
  if (!adminDb) {
    try {
      const { adminDb: db } = await import("@/lib/firebase-admin");
      adminDb = db;
    } catch (e) {
      console.warn("Firebase admin not available");
    }
  }
  return adminDb;
}

const SHIRT_COLORS = [
  { name: "Merah", hex: "#ef4444", emoji: "🔴" },
  { name: "Hitam", hex: "#374151", emoji: "⚫" },
  { name: "Biru", hex: "#3b82f6", emoji: "🔵" },
  { name: "Orange", hex: "#f97316", emoji: "🟠" },
  { name: "Ungu", hex: "#8b5cf6", emoji: "🟣" },
  { name: "Pink", hex: "#ec4899", emoji: "🩷" },
  { name: "Kuning", hex: "#eab308", emoji: "🟡" },
  { name: "Hijau", hex: "#22c55e", emoji: "🟢" },
];

const TRAINING_START = new Date(2026, 3, 1); // April 1, 2026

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
  
  // Menggunakan array colors berurutan dan berulang sempurna (Round-Robin)
  return Math.abs(globalSessionIndex) % SHIRT_COLORS.length;
}

function getDaysInMonth(year: number, month: number): number {
  return new Date(year, month + 1, 0).getDate();
}

function padDate(n: number): string {
  return String(n).padStart(2, "0");
}

function escapeICS(text: string): string {
  return text.replace(/[\\;,]/g, (m) => "\\" + m);
}

type ScheduleStatus = "latihan" | "libur" | "tambahan" | "pembayaran";

// Sejak September 2026 latihan terbagi Bandung/Jakarta. Default Bandung agar
// jadwal lama tanpa field `city` tidak berubah artinya.
// "Gabungan" = kedua tim latihan bersama, tempatnya di Bandung.
type City = "Bandung" | "Jakarta" | "Gabungan";
const DEFAULT_CITY: City = "Bandung";
const getDefaultTimeStart = (dayOfWeek: number, city: City) =>
  dayOfWeek === 0 ? "10:00" : city === "Bandung" ? "17:30" : "19:00";
const CITY_EMOJI: Record<City, string> = { Bandung: "🏔️", Jakarta: "🏙️", Gabungan: "🤝" };
const CITY_LABEL: Record<City, string> = {
  Bandung: "Bandung",
  Jakarta: "Jakarta",
  Gabungan: "Latihan Gabungan",
};
// Tempat fisik latihan — gabungan selalu digelar di Bandung.
const CITY_VENUE: Record<City, string> = {
  Bandung: "Bandung",
  Jakarta: "Jakarta",
  Gabungan: "Bandung",
};
type ScheduleEntry = {
  date: string;
  status: ScheduleStatus;
  timeStart?: string;
  timeEnd?: string;
  note?: string;
  shirtColor?: typeof SHIRT_COLORS[number];
  city?: City;
  holidayName?: string;
  divisions?: string[];
};

async function generateSchedule(monthsAhead: number = 6): Promise<ScheduleEntry[]> {
  const schedule: ScheduleEntry[] = [];
  const today = new Date();
  const db = await getAdminDb();
  
  // Custom dates from Firestore override regular logic
  // Satu tanggal bisa punya beberapa jadwal (Bandung & Jakarta), jadi map-nya
  // menyimpan array — bukan satu doc yang saling menimpa.
  const customEventsMap = new Map<string, any[]>();
  const eventDates = new Set<string>();
  if (db) {
    try {
      const snap = await db.collection("crown-schedules")
        .where("date", ">=", `${today.getFullYear()}-${padDate(today.getMonth() + 1)}-01`)
        .get();
      snap.forEach((doc: { data: () => any; }) => {
        const data = doc.data();
        const list = customEventsMap.get(data.date) ?? [];
        list.push(data);
        customEventsMap.set(data.date, list);
      });
      (await db.collection("crown-events").get()).forEach((doc: { data: () => any }) => {
        if (typeof doc.data().date === "string") eventDates.add(doc.data().date);
      });
    } catch (err) {
      console.warn("Could not fetch custom schedules from Firestore (ICS sync)", err);
    }
  }

  let prevColorIdx = -1;

  for (let m = 0; m < monthsAhead; m++) {
    const targetDate = new Date(today.getFullYear(), today.getMonth() + m, 1);
    const year = targetDate.getFullYear();
    const month = targetDate.getMonth();
    const daysInMonth = getDaysInMonth(year, month);

    for (let day = 1; day <= daysInMonth; day++) {
      const d = new Date(year, month, day);
      if (d < TRAINING_START) continue;

      const dateStr = `${year}-${padDate(month + 1)}-${padDate(day)}`;
      const customList = customEventsMap.get(dateStr) ?? [];

      if (customList.length > 0) {
        for (const customData of customList) {
          if (customData.status === "libur") {
            schedule.push({ date: dateStr, status: "libur", holidayName: customData.note });
            continue;
          }

          // Determine color based on data or fallback to deterministic
          let colorIdx = -1;
          if (customData.shirtColor) {
             if (typeof customData.shirtColor === 'string') {
                 colorIdx = SHIRT_COLORS.findIndex(c => c.name === customData.shirtColor);
             } else if (customData.shirtColor.name) {
                 colorIdx = SHIRT_COLORS.findIndex(c => c.name === customData.shirtColor.name);
             }
          }
          
          if (colorIdx === -1 && customData.status === 'latihan') {
              colorIdx = getDeterministicShirtColor(dateStr);
          }
          
          if (colorIdx !== -1) prevColorIdx = colorIdx;
          
          schedule.push({
            date: dateStr,
            status: customData.status || "tambahan",
            timeStart: customData.timeStart || getDefaultTimeStart(
              d.getDay(),
              customData.city === "Jakarta" || customData.city === "Gabungan"
                ? customData.city
                : DEFAULT_CITY
            ),
            timeEnd: customData.timeEnd || (d.getDay() === 0 ? "13:00" : "22:00"),
            note: customData.note,
            shirtColor: colorIdx !== -1 ? SHIRT_COLORS[colorIdx] : undefined,
            divisions: Array.isArray(customData.divisions) ? customData.divisions : undefined,
            city:
              customData.city === "Jakarta" || customData.city === "Gabungan"
                ? customData.city
                : DEFAULT_CITY,
          });
        }
        // Same rule as kas: a Jakarta-only document keeps Bandung's regular session.
        if (hasRegularBandungSession(dateStr, customList, eventDates)) {
          const colorIdx = getDeterministicShirtColor(dateStr);
          schedule.push({
            date: dateStr,
            status: "latihan",
            timeStart: getDefaultTimeStart(d.getDay(), DEFAULT_CITY),
            timeEnd: d.getDay() === 0 ? "13:00" : "22:00",
            shirtColor: SHIRT_COLORS[colorIdx],
            city: DEFAULT_CITY,
          });
        }
        continue;
      }

      // Libur nasional tanpa override tersimpan bukan sesi latihan.
      const holidayCheck = isHoliday(dateStr);
      if (holidayCheck) {
        if (isRegularTrainingDay(dateStr)) {
          schedule.push({ date: dateStr, status: "libur", holidayName: holidayCheck });
        }
        continue;
      }

      if (hasRegularBandungSession(dateStr, [], eventDates)) {
        const colorIdx = getDeterministicShirtColor(dateStr);
        prevColorIdx = colorIdx;
        schedule.push({
          date: dateStr,
          status: "latihan",
          timeStart: getDefaultTimeStart(d.getDay(), DEFAULT_CITY),
          timeEnd: d.getDay() === 0 ? "13:00" : "22:00",
          shirtColor: SHIRT_COLORS[colorIdx],
          city: DEFAULT_CITY,
        });
      }
    }
  }

  return schedule;

}

export const dynamic = "force-dynamic";
export const revalidate = 0;

export async function GET(request: Request) {
  if (request.method !== "GET") {
    return NextResponse.json({ error: "Method not allowed" }, { status: 405 });
  }
  try {
    const schedule = await generateSchedule();

    const now = new Date();
    const timestamp = now.toISOString().replace(/[-:]/g, "").split(".")[0] + "Z";

    let lines = [
      "BEGIN:VCALENDAR",
      "VERSION:2.0",
      "PRODID:-//Crown Allstar//Jadwal Latihan//ID",
      "CALSCALE:GREGORIAN",
      "METHOD:PUBLISH",
      "X-WR-CALNAME:Jadwal Crown Allstar",
      "X-WR-TIMEZONE:Asia/Jakarta",
      "REFRESH-INTERVAL;VALUE=DURATION:PT1H", // Auto refresh setiap 1 jam
      "X-PUBLISHED-TTL:PT1H",
    ];

    for (const entry of schedule) {
      if (entry.status === "libur") continue;

      const dateCompact = entry.date.replace(/-/g, "");
      const uidSuffix = entry.status === "pembayaran" ? "pembayaran" : (entry.city ?? "default");
      const uid = `crown-training-${entry.date}-${uidSuffix.toLowerCase()}@crownallstar.id`;
      

      let title = entry.status === "tambahan" ? "Latihan Ekstra Crown" : "Latihan Crown Allstar";
      if (entry.status === "pembayaran") {
        title = "Jatuh Tempo Cicilan Kompetisi";
      } else if (divisionsLabel(entry.divisions)) {
        title = `${title} (${divisionsLabel(entry.divisions)})`;
      }

      

      if (entry.status === "pembayaran") {
        title = "💰 Jatuh Tempo Cicilan Kompetisi";
      } else if (entry.shirtColor && entry.shirtColor.emoji) {
        title = `${entry.shirtColor.emoji} ${title}`;
      }

      if (entry.status !== "pembayaran" && entry.city) {
        title = `${title} — ${CITY_EMOJI[entry.city]} ${CITY_LABEL[entry.city]}`;
      }


      let descParts = [];
      if (entry.holidayName) {
         descParts.push(`⚠️ PERHATIAN: Hari ini bertepatan dengan Libur Nasional (${entry.holidayName}). Pastikan ada instruksi dari pelatih terkait libur/tidaknya latihan.`);
      }
      
      if (entry.shirtColor) {
        descParts.push(`👕 Jersey: ${entry.shirtColor.name}`);
      }
      if (entry.status !== "pembayaran" && entry.city) {
        descParts.push(
          entry.city === "Gabungan"
            ? "📍 Lokasi: Bandung (latihan gabungan Bandung + Jakarta)"
            : `📍 Lokasi: ${entry.city}`
        );
      }
      const description = descParts.join("\\n");

      lines.push("BEGIN:VEVENT");
      
      if (entry.timeStart && entry.timeEnd) {
        const startDateTime = `${dateCompact}T${entry.timeStart.replace(":", "")}00`;
        const endDateTime = `${dateCompact}T${entry.timeEnd.replace(":", "")}00`;
        lines.push(`DTSTART;TZID=Asia/Jakarta:${startDateTime}`);
        lines.push(`DTEND;TZID=Asia/Jakarta:${endDateTime}`);
      } else {
        lines.push(`DTSTART;VALUE=DATE:${dateCompact}`);
        lines.push(`DTEND;VALUE=DATE:${dateCompact}`);
      }

      lines.push(`DTSTAMP:${timestamp}`);
      lines.push(`UID:${uid}`);
      lines.push(`SUMMARY:${escapeICS(title)}`);
      if (entry.status !== "pembayaran" && entry.city) {
        lines.push(`LOCATION:${escapeICS(CITY_VENUE[entry.city])}`);
      }
      if (description) lines.push(`DESCRIPTION:${escapeICS(description)}`);
      

      // ADD COLOR/CATEGORY PROPERTY (supported by Apple Calendar/Outlook to some extent)
      if (entry.status === "pembayaran") {
        lines.push('CATEGORIES:Pembayaran');
        lines.push('COLOR:#fbbf24'); // amber color
      } else if (entry.shirtColor) {
        lines.push(`CATEGORIES:${entry.shirtColor.name}`);
        // Apple specific color property
        lines.push(`COLOR:${entry.shirtColor.hex}`);
      }

      
      // ALARM / REMINDER: 3 Jam sebelum event
      lines.push("BEGIN:VALARM");
      lines.push("ACTION:DISPLAY");
      lines.push("DESCRIPTION:" + escapeICS(title));
      lines.push("TRIGGER:-PT3H");
      lines.push("END:VALARM");

      lines.push("END:VEVENT");
    }

    lines.push("END:VCALENDAR");

    return new NextResponse(lines.join("\r\n"), {
      headers: {
        "Content-Type": "text/calendar; charset=utf-8",
        "Content-Disposition": 'attachment; filename="jadwal-crown-allstar.ics"',
        "Cache-Control": "public, max-age=300, s-maxage=300",
      },
    });
  } catch (err: any) {
    console.error("Error generating ICS file:", err);
    return NextResponse.json({ error: "Failed to generate schedule" }, { status: 500 });
  }
}
