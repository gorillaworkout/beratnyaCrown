import type { Firestore } from "firebase-admin/firestore";
import type { BirthdayPerson } from "./admin-reminders";

/** ICA-verified athletes with their ICA birth date (read-only). Shared by the daily reminder cron and the bot's /ultah. */
export async function loadBirthdayPeople(db: Firestore): Promise<BirthdayPerson[]> {
  const [identities, athletes] = await Promise.all([
    db.collection("crown-ica-identities").select("birthDate", "icaName").get(),
    db.collection("crown-athletes").select("name", "icaVerified").get(),
  ]);
  const athleteById = new Map(athletes.docs.map((d) => [d.id, d.data()]));
  return identities.docs
    .map((d) => ({ athlete: athleteById.get(d.id), data: d.data() }))
    .filter(({ athlete }) => athlete?.icaVerified === true)
    .map(({ athlete, data }) => ({ name: String(athlete?.name || data.icaName || ""), birthDate: String(data.birthDate ?? "") }));
}
