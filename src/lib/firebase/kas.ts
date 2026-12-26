import { db } from "../firebase";
import { collection, doc, getDocs, setDoc, query, orderBy, where, serverTimestamp, deleteDoc } from "firebase/firestore";
import type { KasRecord, KasAthlete, KasTransaction, KasDebt } from "../types/kas";
import { addIsoDays, listTrainingSessions, monthBounds, type StoredSchedule, type TrainingSession } from "../team-schedule";
import { sessionIncludes } from "../kas-city";
import { shirtFor } from "../shirt-color";
import { defaultSessionStart } from "../attendance";
import { jakartaDateString } from "../jakarta-date";

export async function getKasAthletes(): Promise<KasAthlete[]> {
  const q = query(collection(db, "crown-athletes"), orderBy("name"));
  const snapshot = await getDocs(q);
  return snapshot.docs.map((doc) => ({
    id: doc.id,
    ...(doc.data() as Omit<KasAthlete, 'id'>),
  }));
}

export async function addKasAthlete(name: string, division: string) {
  const newRef = doc(collection(db, "crown-athletes"));
  await setDoc(newRef, {
    name,
    division,
    createdAt: serverTimestamp(),
  });
  return newRef.id;
}

export async function getKasRecordsByDate(date: string): Promise<KasRecord[]> {
  const q = query(collection(db, "crown-kas-daily"), where("date", "==", date));
  const snapshot = await getDocs(q);
  return snapshot.docs.map((doc) => ({
    id: doc.id,
    ...(doc.data() as Omit<KasRecord, 'id'>),
  }));
}

export async function getAllKasRecords(): Promise<KasRecord[]> {
  const q = query(collection(db, "crown-kas-daily"));
  const snapshot = await getDocs(q);
  return snapshot.docs.map((doc) => ({
    id: doc.id,
    ...(doc.data() as Omit<KasRecord, 'id'>),
  }));
}

export async function saveKasRecord(record: Partial<KasRecord>) {
  const ref = record.id ? doc(db, "crown-kas-daily", record.id) : doc(collection(db, "crown-kas-daily"));
  const dataToSave: any = { ...record, updatedAt: serverTimestamp() };
  if (dataToSave.id === undefined) delete dataToSave.id;
  await setDoc(ref, dataToSave, { merge: true });
  return ref.id;
}

export async function getKasTransactions(): Promise<KasTransaction[]> {
  const q = query(collection(db, "crown-kas-transactions"), orderBy("date", "desc"));
  const snapshot = await getDocs(q);
  return snapshot.docs.map((doc) => ({
    id: doc.id,
    ...(doc.data() as Omit<KasTransaction, 'id'>),
  }));
}

export async function addKasTransaction(transaction: Partial<KasTransaction>) {
  const newRef = doc(collection(db, "crown-kas-transactions"));
  await setDoc(newRef, {
    ...transaction,
    createdAt: serverTimestamp(),
  });
  return newRef.id;
}

export async function deleteKasTransaction(id: string) {
  await deleteDoc(doc(db, "crown-kas-transactions", id));
}

export async function getKasDebts(): Promise<KasDebt[]> {
  const q = query(collection(db, "crown-kas-debts"), orderBy("date", "desc"));
  const snapshot = await getDocs(q);
  return snapshot.docs.map((doc) => ({
    id: doc.id,
    ...(doc.data() as Omit<KasDebt, 'id'>),
  }));
}

export async function addKasDebt(debt: Partial<KasDebt>) {
  const newRef = doc(collection(db, "crown-kas-debts"));
  await setDoc(newRef, {
    ...debt,
    createdAt: serverTimestamp(),
  });
  return newRef.id;
}

export async function setKasDebtSettled(id: string, isSettled: boolean) {
  await setDoc(doc(db, "crown-kas-debts", id), { isSettled }, { merge: true });
}

export async function deleteKasDebt(id: string) {
  await deleteDoc(doc(db, "crown-kas-debts", id));
}

export async function getKasSummary() {
  const dailySnap = await getDocs(collection(db, "crown-kas-daily"));
  let totalBilled = 0;
  let totalSettled = 0;
  
  dailySnap.forEach(doc => {
    const data = doc.data();
    totalBilled += data.totalBilled || 0;
    totalSettled += data.paidAmount ?? (data.isSettled ? data.totalBilled || 0 : 0);
  });

  const trxSnap = await getDocs(collection(db, "crown-kas-transactions"));
  let totalJob = 0;
  let totalOtherIn = 0;
  let totalExpense = 0;

  trxSnap.forEach(doc => {
    const data = doc.data() as KasTransaction;
    if (data.type === 'IN_JOB') totalJob += (data.amount || 0);
    else if (data.type === 'IN_OTHER') totalOtherIn += (data.amount || 0);
    else if (data.type === 'OUT_EXPENSE') totalExpense += (data.amount || 0);
  });

  const currentBalance = totalSettled + totalJob + totalOtherIn - totalExpense;

  return { 
    totalBilled, 
    totalSettled, 
    totalJob, 
    totalOtherIn, 
    totalExpense, 
    currentBalance 
  };
}

/** Adds a manually picked date as an extra Bandung session in crown-schedules, so Jadwal and kas-sync see it too. */
export async function addCustomTrainingEvent(dateStr: string) {
  await setDoc(doc(collection(db, "crown-schedules")), {
    date: dateStr,
    city: "Bandung",
    status: "tambahan",
    note: "Latihan tambahan (dari Kas)",
    timeStart: "19:00",
    timeEnd: "21:00",
  });
}

/** Stored schedules plus event dates (crown-events), the inputs of listTrainingSessions. */
async function getScheduleInputs(): Promise<{ stored: (StoredSchedule & { shirtColor?: { name?: string; hex?: string } })[]; eventDates: Set<string> }> {
  const [eventSnap, scheduleSnap] = await Promise.all([
    getDocs(query(collection(db, "crown-events"))),
    getDocs(query(collection(db, "crown-schedules"))),
  ]);
  const eventDates = new Set(eventSnap.docs.map((d) => d.data().date).filter((date): date is string => typeof date === "string"));
  const stored = scheduleSnap.docs.map((d) => {
    const data = d.data();
    return {
      id: d.id,
      date: data.date as string,
      status: data.status as string | undefined,
      city: data.city as string | undefined,
      divisions: Array.isArray(data.divisions) ? (data.divisions as string[]) : undefined,
      timeStart: typeof data.timeStart === "string" ? data.timeStart : undefined,
      timeEnd: typeof data.timeEnd === "string" ? data.timeEnd : undefined,
      shirtColor: data.shirtColor as { name?: string; hex?: string } | undefined,
    };
  });
  return { stored, eventDates };
}

/** Semua sesi latihan (tanggal + kota) dalam satu bulan, dari jadwal tersimpan. */
export async function getTrainingSessionsForMonth(yearMonth: string): Promise<TrainingSession[]> {
  const { start, end } = monthBounds(yearMonth);
  const { stored, eventDates } = await getScheduleInputs();
  return listTrainingSessions(stored, start, end, eventDates);
}

/** Training dates around today; with an athlete, only the sessions they train in (city and division). */
export async function getTrainingDates(athlete?: { city?: string; divisions?: string[]; division?: string }): Promise<string[]> {
  const today = jakartaDateString();
  const { stored, eventDates } = await getScheduleInputs();
  const sessions = listTrainingSessions(stored, addIsoDays(today, -70), addIsoDays(today, 100), eventDates);
  const dates = new Set(sessions.filter((session) => !athlete || sessionIncludes(session, athlete)).map((session) => session.date));
  return Array.from(dates).sort((a, b) => b.localeCompare(a));
}

/** The next training sessions from today on, with start time and shirt; with an athlete, only the ones they train in. */
export async function getUpcomingSessions(
  athlete?: { city?: string; divisions?: string[]; division?: string },
  limit = 3,
): Promise<(TrainingSession & { timeStart: string; shirt: { name: string; hex: string } })[]> {
  const today = jakartaDateString();
  const { stored, eventDates } = await getScheduleInputs();
  const savedShirt = new Map(stored.map((s) => [s.id, s.shirtColor]));
  return listTrainingSessions(stored, today, addIsoDays(today, 45), eventDates)
    .filter((session) => !athlete || sessionIncludes(session, athlete))
    .slice(0, limit)
    .map((session) => ({
      ...session,
      timeStart: session.timeStart || defaultSessionStart(session.date, session.city),
      shirt: shirtFor(session.date, savedShirt.get(session.id)),
    }));
}
