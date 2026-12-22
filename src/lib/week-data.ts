import type { Firestore } from "firebase-admin/firestore";
import type { StoredSchedule } from "./team-schedule";
import type { WeekEvent } from "./telegram-week";

/** crown-schedules between start and end (inclusive) and every crown-events entry (read-only). */
export async function loadWeekData(db: Firestore, start: string, end: string): Promise<{ schedules: StoredSchedule[]; events: WeekEvent[] }> {
  const [schedules, events] = await Promise.all([
    db.collection("crown-schedules").where("date", ">=", start).where("date", "<=", end).get(),
    db.collection("crown-events").get(),
  ]);
  return {
    schedules: schedules.docs.map((d) => ({ ...(d.data() as Omit<StoredSchedule, "id">), id: d.id })),
    events: events.docs.map((d) => d.data() as WeekEvent).filter((e) => typeof e.date === "string"),
  };
}
