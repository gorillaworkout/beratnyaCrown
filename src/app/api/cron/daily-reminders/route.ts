import { NextResponse } from "next/server";
import { bearerMatches } from "@/lib/cron-auth";
import { jakartaDateString } from "@/lib/jakarta-date";
import { arrearsText, birthdayText, birthdaysOn, summarizeArrearsReport, type ArrearsAthlete, type ArrearsRow } from "@/lib/admin-reminders";
import { isoDayOfWeek, reminderStatus } from "@/lib/strava-week";
import { SEASON_START_WEEK } from "@/lib/strava-season";
import { existingWeekKeys, getDb } from "@/lib/strava-store";
import { DEFAULT_APP_URL, stravaReminderText } from "@/lib/strava-reminder";
import { sendTelegramMessage, splitForTelegram, type TelegramResult } from "@/lib/telegram";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type Section = { sent: boolean; telegram?: TelegramResult[]; error?: string; detail?: unknown };

/**
 * Daily 09:00 WIB (vercel.json), Authorization: Bearer $CRON_SECRET. Reads Firestore only, posts to the admin group:
 * - every day: athletes whose birthday is today (crown-ica-identities.birthDate of ICA-verified athletes)
 * - Monday: kas arrears recap (same rule as the Kas page "Tunggakan" tab)
 * - Monday/Tuesday: Strava leaderboard reminder when last week is not saved (same as /api/cron/strava-reminder)
 * ?only=birthday|kas|strava runs one section (manual test); ?force=1 ignores the weekday for kas/strava.
 */
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return NextResponse.json({ error: "CRON_SECRET is not set." }, { status: 500 });
  if (!bearerMatches(request.headers.get("authorization"), secret)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const params = new URL(request.url).searchParams;
  const only = params.get("only");
  const force = params.get("force") === "1";
  const now = new Date();
  const today = jakartaDateString(now);
  const day = isoDayOfWeek(now); // 1 = Monday
  const appUrl = process.env.NEXT_PUBLIC_BASE_URL || DEFAULT_APP_URL;
  const db = await getDb();
  const out: Record<string, Section> = {};

  const send = async (text: string) => {
    const results: TelegramResult[] = [];
    for (const part of splitForTelegram(text)) results.push(await sendTelegramMessage({ text: part }));
    return results;
  };

  if (!only || only === "birthday") {
    try {
      const [identities, athletes] = await Promise.all([
        db.collection("crown-ica-identities").select("birthDate", "icaName").get(),
        db.collection("crown-athletes").select("name", "icaVerified").get(),
      ]);
      const athleteById = new Map(athletes.docs.map((d) => [d.id, d.data()]));
      const people = identities.docs
        .map((d) => ({ athlete: athleteById.get(d.id), data: d.data() }))
        .filter(({ athlete }) => athlete?.icaVerified === true)
        .map(({ athlete, data }) => ({ name: String(athlete?.name || data.icaName || ""), birthDate: String(data.birthDate ?? "") }));
      const list = birthdaysOn(today, people);
      const text = birthdayText(list);
      out.birthday = text ? { sent: true, telegram: await send(text), detail: { count: list.length } } : { sent: false, detail: { count: 0, withBirthDate: people.filter((p) => p.birthDate).length } };
    } catch (error) {
      console.error("Daily reminders: birthday failed", error);
      out.birthday = { sent: false, error: "birthday check failed" };
    }
  }

  if ((!only || only === "kas") && (day === 1 || force || only === "kas")) {
    try {
      const [rows, athletes] = await Promise.all([
        db.collection("crown-kas-daily").select("athleteId", "name", "date", "billedCity", "totalBilled", "paidAmount", "isSettled").get(),
        db.collection("crown-athletes").select("name", "city").get(),
      ]);
      const report = summarizeArrearsReport(
        rows.docs.map((d) => d.data() as ArrearsRow),
        athletes.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ArrearsAthlete, "id">) })),
      );
      out.kas = { sent: true, telegram: await send(arrearsText(report, today, appUrl)), detail: { athletes: report.lines.length, total: report.total } };
    } catch (error) {
      console.error("Daily reminders: kas recap failed", error);
      out.kas = { sent: false, error: "kas recap failed" };
    }
  }

  if ((!only || only === "strava") && (day === 1 || day === 2 || force || only === "strava")) {
    try {
      const status = reminderStatus(now, await existingWeekKeys(db), undefined, SEASON_START_WEEK);
      const missing = force || only === "strava" ? status.missing : status.remind;
      out.strava = missing ? { sent: true, telegram: await send(stravaReminderText(status, appUrl)), detail: status } : { sent: false, detail: status };
    } catch (error) {
      console.error("Daily reminders: strava check failed", error);
      out.strava = { sent: false, error: "strava check failed" };
    }
  }

  const failed = Object.entries(out).filter(([, s]) => s.error || s.telegram?.some((t) => t.status === "failed"));
  for (const [name, s] of failed) console.error(`Daily reminders: ${name} failed`, s.error ?? s.telegram);
  return NextResponse.json({ ok: failed.length === 0, today, sections: out }, { status: failed.length ? 502 : 200 });
}
