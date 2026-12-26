import { FieldValue } from "firebase-admin/firestore";
import { secretMatches } from "@/lib/cron-auth";
import { jakartaDateString } from "@/lib/jakarta-date";
import { canPayKas } from "@/lib/kas-settlement";
import { arrearsText, birthdayText, summarizeArrearsReport, upcomingBirthdays, upcomingBirthdayText, type ArrearsAthlete, type ArrearsRow } from "@/lib/admin-reminders";
import { loadBirthdayPeople } from "@/lib/birthday-people";
import { BOT_COMMANDS, decodeHelp, helpView, type HelpShortcut } from "@/lib/telegram-help";
import { addIsoDays } from "@/lib/team-schedule";
import { parseWeekQuery, weekScheduleText } from "@/lib/telegram-week";
import { loadWeekData } from "@/lib/week-data";
import {
  athletePickerView,
  billText,
  decodePay,
  matchAthletes,
  parseBillCommand,
  parseKasPayCommand,
  PAY_CANCEL,
  paymentPreviewView,
  paymentSavedText,
  planPayment,
  sessionPickerView,
  unpaidRows,
  type KasPayRow,
  type PayCallback,
  type PayCity,
} from "@/lib/telegram-kas-pay";
import { DEFAULT_APP_URL } from "@/lib/strava-reminder";
import { callTelegram, escapeHtml, sendTelegramMessage, splitForTelegram, telegramConfig, type InlineButton } from "@/lib/telegram";
import {
  CANCEL_DATA,
  decodeAction,
  defaultTimes,
  encodeAction,
  parseBirthdayQuery,
  parseKasQuery,
  parseScheduleCommand,
  planAction,
  type Action,
  type KasAthleteRef,
  type PlanResult,
  type ScheduleDoc,
} from "@/lib/telegram-schedule";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * Telegram webhook (setWebhook with secret_token = TELEGRAM_WEBHOOK_SECRET).
 * Accepted only from the admin group (TELEGRAM_ADMIN_CHAT_ID) and, when TELEGRAM_ALLOWED_USER_IDS is set, only from
 * those Telegram user ids. Every schedule change is previewed with its kas impact and written only after "✅ Ya".
 * Writes: crown-schedules (create/update only, never delete) + crown-system/calendar-version, like the Jadwal page.
 * /bayarkas writes crown-kas-daily paidAmount/isSettled on existing rows only, like the Kas page "Bayar Tagihan".
 */

type TgUser = { id: number; first_name?: string; last_name?: string; username?: string };
type TgMessage = { message_id: number; chat: { id: number; type?: string }; from?: TgUser; text?: string };
type TgUpdate = { message?: TgMessage; callback_query?: { id: string; from: TgUser; data?: string; message?: TgMessage } };

const ok = () => Response.json({ ok: true });

/** Bayu (app owner): always allowed in the admin group, on top of TELEGRAM_ALLOWED_USER_IDS. */
const OWNER_USER_IDS = ["6507834759"];

function allowed(chatId: number | undefined, user: TgUser | undefined): boolean {
  const { adminChatId } = telegramConfig();
  if (!adminChatId || chatId === undefined || String(chatId) !== adminChatId || !user) return false;
  const ids = (process.env.TELEGRAM_ALLOWED_USER_IDS ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  return ids.length === 0 || ids.includes(String(user.id)) || OWNER_USER_IDS.includes(String(user.id));
}

const displayName = (u: TgUser) => [u.first_name, u.last_name].filter(Boolean).join(" ") || (u.username ? `@${u.username}` : `user ${u.id}`);

async function loadPlanInput(date: string) {
  const { adminDb } = await import("@/lib/firebase-admin");
  const [schedSnap, eventSnap, athSnap] = await Promise.all([
    adminDb.collection("crown-schedules").where("date", "==", date).get(),
    adminDb.collection("crown-events").where("date", "==", date).get(),
    adminDb.collection("crown-athletes").select("city", "kasExempt", "vakum", "divisions", "division").get(),
  ]);
  return {
    schedules: schedSnap.docs.map((d) => ({ ...(d.data() as Omit<ScheduleDoc, "id">), id: d.id })),
    eventDates: new Set<string>(eventSnap.docs.length ? [date] : []),
    athletes: athSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<KasAthleteRef, "id">) })),
  };
}

async function plan(action: Action, by: string): Promise<PlanResult> {
  return planAction({ action, today: jakartaDateString(), by, ...(await loadPlanInput(action.date)) });
}

function previewText(result: Extract<PlanResult, { ok: true }>): string {
  return [result.summary, result.warning, "", result.kasImpact, "", "Simpan perubahan ini?"].filter((l) => l !== null).join("\n");
}

const confirmButtons = (action: Action): InlineButton[][] => [[
  { text: "✅ Ya, simpan", callback_data: encodeAction("c", action) },
  { text: "Batal", callback_data: CANCEL_DATA },
]];

async function reply(chatId: number, text: string, replyTo?: number, buttons?: InlineButton[][]) {
  const r = await sendTelegramMessage({ chatId: String(chatId), text, replyToMessageId: replyTo, buttons });
  if (r.status === "failed") console.error(`Telegram webhook: reply failed (${r.error}).`);
}

async function edit(message: TgMessage | undefined, text: string, buttons?: InlineButton[][]) {
  if (!message) return;
  await callTelegram("editMessageText", {
    chat_id: message.chat.id,
    message_id: message.message_id,
    text,
    parse_mode: "HTML",
    disable_web_page_preview: true,
    reply_markup: { inline_keyboard: buttons ?? [] },
  });
}

async function handleMessage(msg: TgMessage) {
  const text = msg.text?.trim() ?? "";
  if (!text) return;
  if (/^\/(start|help|bantuan|menu)\b/i.test(text)) return showHelp(msg);
  const today = jakartaDateString();
  const pay = parseKasPayCommand(text);
  if (pay) return startKasPay(msg, pay.city, pay.name);
  const bill = parseBillCommand(text);
  if (bill) return startBill(msg, bill.city, bill.name);
  const kas = parseKasQuery(text);
  if (kas) return replyArrears(msg, kas.city, today);
  const week = parseWeekQuery(text);
  if (week) {
    const { adminDb } = await import("@/lib/firebase-admin");
    const data = await loadWeekData(adminDb, today, addIsoDays(today, 6));
    return reply(msg.chat.id, weekScheduleText(today, data.schedules, data.events, week.city), msg.message_id);
  }
  const ultah = parseBirthdayQuery(text);
  if (ultah) return replyBirthdays(msg, ultah, today);
  const cmd = parseScheduleCommand(text, today);
  if (cmd.ignored) return;
  if (!cmd.city) return reply(msg.chat.id, "Kota mana? Tulis <b>jakarta</b>, <b>bandung</b>, atau <b>gabungan</b>. Contoh: <code>/jadwal libur bandung besok</code>", msg.message_id);
  if (!cmd.date) return reply(msg.chat.id, "Tanggal berapa? Contoh: <code>besok</code>, <code>sabtu</code>, <code>27/12</code>.", msg.message_id);
  const times = { ...defaultTimes(cmd.date, cmd.city), ...(cmd.timeStart ? { timeStart: cmd.timeStart } : {}), ...(cmd.timeEnd ? { timeEnd: cmd.timeEnd } : {}) };
  const tambahan: Action = { kind: "tambahan", date: cmd.date, city: cmd.city, ...times };
  const libur: Action = { kind: "libur", date: cmd.date, city: cmd.city };
  const ubah: Action | null = cmd.timeStart ? { kind: "ubah", date: cmd.date, city: cmd.city, timeStart: cmd.timeStart, timeEnd: cmd.timeEnd ?? "" } : null;

  if (!cmd.intent) {
    return reply(msg.chat.id, `Latihan <b>${escapeHtml(cmd.city)}</b> tanggal ${escapeHtml(cmd.date)}: mau ${ubah ? "diubah jamnya, " : ""}dibuat latihan tambahan, atau dijadikan libur?`, msg.message_id, [
      ...(ubah ? [[{ text: `🕒 Ubah jam ke ${ubah.timeStart}${ubah.timeEnd ? `–${ubah.timeEnd}` : ""}`, callback_data: encodeAction("p", ubah) }]] : []),
      [
        { text: `➕ Tambahan ${times.timeStart}–${times.timeEnd}`, callback_data: encodeAction("p", tambahan) },
        { text: "😴 Jadikan libur", callback_data: encodeAction("p", libur) },
      ],
      [{ text: "Batal", callback_data: CANCEL_DATA }],
    ]);
  }
  if (cmd.intent === "ubah" && !ubah) return reply(msg.chat.id, "Jam berapa? Contoh: <code>/jadwal ubah jakarta sabtu jam 18:00-21:00</code>", msg.message_id);
  const action = cmd.intent === "tambahan" ? tambahan : cmd.intent === "ubah" ? ubah! : libur;
  const result = await plan(action, displayName(msg.from!));
  if (!result.ok) return reply(msg.chat.id, `❌ ${escapeHtml(result.reason)}`, msg.message_id);
  return reply(msg.chat.id, previewText(result), msg.message_id, confirmButtons(result.action));
}

/** Read-only: same report as the Monday recap, optionally one city. */
async function replyBirthdays(msg: TgMessage, query: { days: number; sample: boolean }, today: string) {
  const { adminDb } = await import("@/lib/firebase-admin");
  const people = await loadBirthdayPeople(adminDb);
  const withBirthDate = people.filter((p) => /^\d{4}-\d{2}-\d{2}$/.test(p.birthDate)).length;
  const list = upcomingBirthdays(today, people, query.days);
  if (!query.sample) return reply(msg.chat.id, upcomingBirthdayText(list, query.days, withBirthDate), msg.message_id);
  const first = list[0];
  if (!first) return reply(msg.chat.id, upcomingBirthdayText(list, query.days, withBirthDate), msg.message_id);
  const sameDay = list.filter((b) => b.date === first.date);
  await reply(msg.chat.id, `🧪 <i>Contoh H-1: dikirim pukul 09.00 WIB tanggal ${addIsoDays(first.date, -1)}</i>\n\n${birthdayText(sameDay, "tomorrow", first.date)}`, msg.message_id);
  return reply(msg.chat.id, `🧪 <i>Contoh hari H: dikirim pukul 09.00 WIB tanggal ${first.date}</i>\n\n${birthdayText(sameDay, "today")}`);
}

async function loadArrearsLines() {
  const { adminDb } = await import("@/lib/firebase-admin");
  const [rows, athletes] = await Promise.all([
    adminDb.collection("crown-kas-daily").select("athleteId", "name", "date", "billedCity", "totalBilled", "paidAmount", "isSettled").get(),
    adminDb.collection("crown-athletes").select("name", "city", "kasExempt", "vakum").get(),
  ]);
  return summarizeArrearsReport(
    rows.docs.map((d) => d.data() as ArrearsRow),
    athletes.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ArrearsAthlete, "id">) })),
  ).lines;
}

async function replyArrears(msg: TgMessage, city: string | null, today: string) {
  const all = await loadArrearsLines();
  const lines = city ? all.filter((l) => l.city === city) : all;
  const filtered = { lines, total: lines.reduce((sum, l) => sum + l.amount, 0) };
  for (const part of splitForTelegram(arrearsText(filtered, today, DEFAULT_APP_URL))) {
    await reply(msg.chat.id, part, msg.message_id);
  }
}

async function loadAthleteKas(athleteId: string) {
  const { adminDb } = await import("@/lib/firebase-admin");
  const [athlete, kas] = await Promise.all([
    adminDb.collection("crown-athletes").doc(athleteId).get(),
    adminDb.collection("crown-kas-daily").where("athleteId", "==", athleteId).get(),
  ]);
  const data = athlete.data();
  return {
    payable: athlete.exists && !data?.kasExempt && !data?.vakum,
    name: String(data?.name ?? "Atlet"),
    rows: kas.docs.map((d) => ({ ...(d.data() as Omit<KasPayRow, "id">), id: d.id })),
  };
}

async function startKasPay(msg: TgMessage, city: PayCity | null, name: string) {
  const all = await loadArrearsLines();
  const inCity = city ? all.filter((l) => l.city === city) : all;
  const lines = matchAthletes(inCity, name);
  if (name && lines.length === 1) {
    const kas = await loadAthleteKas(lines[0].athleteId);
    const { rows, hidden } = unpaidRows(kas.rows);
    const view = sessionPickerView(kas.name, lines[0].athleteId, rows, hidden, 0);
    return reply(msg.chat.id, view.text, msg.message_id, view.buttons);
  }
  const view = athletePickerView(lines, 0, city, name);
  return reply(msg.chat.id, view.text, msg.message_id, view.buttons);
}

async function showHelp(msg: TgMessage) {
  const view = helpView("menu");
  await reply(msg.chat.id, view.text, msg.message_id, view.buttons);
  // Keep Telegram's "/" command list in sync for the admin group (best effort, idempotent).
  await callTelegram("setMyCommands", { commands: BOT_COMMANDS, scope: { type: "chat", chat_id: msg.chat.id } });
}

async function runShortcut(msg: TgMessage, shortcut: HelpShortcut) {
  const today = jakartaDateString();
  switch (shortcut) {
    case "kas": return replyArrears(msg, null, today);
    case "bayar": return startKasPay(msg, null, "");
    case "tagih": return startBill(msg, null, "");
    case "ultah": return replyBirthdays(msg, { days: 30, sample: false }, today);
    case "ultahtes": return replyBirthdays(msg, { days: 366, sample: true }, today);
    case "minggu": {
      const { adminDb } = await import("@/lib/firebase-admin");
      const data = await loadWeekData(adminDb, today, addIsoDays(today, 6));
      return reply(msg.chat.id, weekScheduleText(today, data.schedules, data.events, null), msg.message_id);
    }
  }
}

async function startBill(msg: TgMessage, city: PayCity | null, name: string) {
  const all = await loadArrearsLines();
  const lines = matchAthletes(city ? all.filter((l) => l.city === city) : all, name);
  if (name && lines.length === 1) return sendBill(msg.chat.id, lines[0].athleteId, msg.message_id);
  const view = athletePickerView(lines, 0, city, name, "bill");
  return reply(msg.chat.id, view.text, msg.message_id, view.buttons);
}

/** Two messages: a short header, then the plain bill text so it can be copied into WhatsApp as is. */
async function sendBill(chatId: number, athleteId: string, replyTo?: number) {
  const kas = await loadAthleteKas(athleteId);
  if (!kas.payable) return reply(chatId, "❌ Atlet tidak ditemukan, bebas kas, atau vakum.", replyTo);
  const text = billText(kas.name, kas.rows, DEFAULT_APP_URL);
  if (!text) return reply(chatId, `✅ ${escapeHtml(kas.name)} tidak punya tunggakan.`, replyTo);
  await reply(chatId, `📋 Teks tagihan untuk <b>${escapeHtml(kas.name)}</b>. Tekan lama pesan di bawah → Salin, lalu kirim ke WhatsApp:`, replyTo);
  for (const part of splitForTelegram(text)) {
    const r = await sendTelegramMessage({ chatId: String(chatId), text: part, html: false });
    if (r.status === "failed") console.error(`Telegram webhook: bill send failed (${r.error}).`);
  }
}

/** Writes like the Kas page modal: paidAmount = totalBilled, isSettled = true, on existing rows that still owe. */
async function saveKasPayment(athleteId: string, mask: number, hash: string, by: string): Promise<string> {
  const { adminDb } = await import("@/lib/firebase-admin");
  const athleteRef = adminDb.collection("crown-athletes").doc(athleteId);
  const kasQuery = adminDb.collection("crown-kas-daily").where("athleteId", "==", athleteId);
  try {
    return await adminDb.runTransaction(async (tx) => {
      const [athlete, kas] = await Promise.all([tx.get(athleteRef), tx.get(kasQuery)]);
      const data = athlete.data();
      if (!athlete.exists || !canPayKas({ id: athlete.id, ...data })) return "❌ Atlet tidak ditemukan, bebas kas, atau vakum.";
      const rows = kas.docs.map((d) => ({ ...(d.data() as Omit<KasPayRow, "id">), id: d.id }));
      const plan = planPayment(rows, mask, hash);
      if (!plan.ok) return `❌ ${escapeHtml(plan.reason)}`;
      const refs = new Map(kas.docs.map((d) => [d.id, d.ref]));
      for (const u of plan.updates) {
        tx.update(refs.get(u.id)!, {
          paidAmount: u.paidAmount,
          isSettled: true,
          updatedAt: FieldValue.serverTimestamp(),
          updatedVia: "telegram",
          updatedBy: by,
        });
      }
      return paymentSavedText(String(data?.name ?? "Atlet"), plan, by);
    });
  } catch (error) {
    console.error("Telegram webhook: kas payment failed", error);
    return "❌ Gagal menyimpan pembayaran. Tidak ada yang berubah; coba lagi atau lewat web.";
  }
}

async function handleKasPayCallback(cb: NonNullable<TgUpdate["callback_query"]>, step: PayCallback, by: string) {
  if (step.step === "list") {
    await callTelegram("answerCallbackQuery", { callback_query_id: cb.id });
    const all = await loadArrearsLines();
    const view = athletePickerView(step.city ? all.filter((l) => l.city === step.city) : all, step.page, step.city, "", step.mode);
    return edit(cb.message, view.text, view.buttons);
  }
  if (step.step === "save") {
    await callTelegram("answerCallbackQuery", { callback_query_id: cb.id, text: "Menyimpan…" });
    await edit(cb.message, "⏳ Menyimpan…");
    return edit(cb.message, await saveKasPayment(step.athleteId, step.mask, step.hash, by));
  }
  if (step.step === "bill") {
    await callTelegram("answerCallbackQuery", { callback_query_id: cb.id });
    await edit(cb.message, "📋 Teks tagihan dikirim di bawah.");
    return sendBill(cb.message?.chat.id ?? 0, step.athleteId);
  }
  await callTelegram("answerCallbackQuery", { callback_query_id: cb.id });
  const kas = await loadAthleteKas(step.athleteId);
  if (!kas.payable) return edit(cb.message, "❌ Atlet tidak ditemukan, bebas kas, atau vakum.");
  const mask = "mask" in step ? step.mask : 0;
  if (step.step === "preview") {
    const plan = planPayment(kas.rows, mask);
    if (!plan.ok) return edit(cb.message, `❌ ${escapeHtml(plan.reason)}`);
    const view = paymentPreviewView(kas.name, step.athleteId, mask, plan);
    return edit(cb.message, view.text, view.buttons);
  }
  const { rows, hidden } = unpaidRows(kas.rows);
  const view = sessionPickerView(kas.name, step.athleteId, rows, hidden, mask < 2 ** rows.length ? mask : 0);
  return edit(cb.message, view.text, view.buttons);
}

async function apply(action: Action, by: string): Promise<string> {
  const result = await plan(action, by);
  if (!result.ok) return `❌ ${escapeHtml(result.reason)}`;
  const { adminDb } = await import("@/lib/firebase-admin");
  const col = adminDb.collection("crown-schedules");
  try {
    await adminDb.runTransaction(async (tx) => {
      for (const w of result.writes) {
        if (w.op === "create") tx.create(col.doc(w.id), { ...w.data, createdVia: "telegram", createdAt: new Date().toISOString() });
        else tx.update(col.doc(w.id), { ...w.data, updatedVia: "telegram", updatedAt: new Date().toISOString() });
      }
    });
  } catch (error) {
    if ((error as { code?: number }).code === 6) return "ℹ️ Perubahan ini sudah tersimpan sebelumnya.";
    console.error("Telegram webhook: schedule write failed", error);
    return "❌ Gagal menyimpan jadwal. Coba lagi atau ubah lewat menu Jadwal.";
  }
  // Same as the Jadwal page: bump the calendar version so subscribed calendars refresh (best effort).
  await adminDb.doc("crown-system/calendar-version").set({ version: FieldValue.increment(1), lastUpdated: new Date().toISOString() }, { merge: true }).catch(() => {});
  return `✅ <b>Disimpan</b> oleh ${escapeHtml(by)}\n${result.summary}\n\n${result.kasImpact}`;
}

async function handleCallback(cb: NonNullable<TgUpdate["callback_query"]>) {
  const by = displayName(cb.from);
  const data = cb.data ?? "";
  const help = decodeHelp(data);
  if (help) {
    await callTelegram("answerCallbackQuery", { callback_query_id: cb.id });
    if ("section" in help) {
      const view = helpView(help.section);
      return edit(cb.message, view.text, view.buttons);
    }
    return cb.message ? runShortcut(cb.message, help.shortcut) : undefined;
  }
  const payStep = decodePay(data);
  if (payStep) return handleKasPayCallback(cb, payStep, by);
  if (data === CANCEL_DATA || data === PAY_CANCEL) {
    await callTelegram("answerCallbackQuery", { callback_query_id: cb.id, text: "Dibatalkan" });
    return edit(cb.message, `Dibatalkan oleh ${escapeHtml(by)}.`);
  }
  const decoded = decodeAction(data);
  if (!decoded) return callTelegram("answerCallbackQuery", { callback_query_id: cb.id, text: "Tombol tidak dikenal." });
  if (decoded.step === "p") {
    await callTelegram("answerCallbackQuery", { callback_query_id: cb.id });
    const result = await plan(decoded.action, by);
    return result.ok ? edit(cb.message, previewText(result), confirmButtons(result.action)) : edit(cb.message, `❌ ${escapeHtml(result.reason)}`);
  }
  await callTelegram("answerCallbackQuery", { callback_query_id: cb.id, text: "Menyimpan…" });
  await edit(cb.message, "⏳ Menyimpan…");
  return edit(cb.message, await apply(decoded.action, by));
}

function webhookSecret(): string | undefined {
  // Values pasted into Vercel often carry a trailing newline or space.
  return process.env.TELEGRAM_WEBHOOK_SECRET?.trim() || undefined;
}

/** Setup check without revealing any value: open /api/telegram/webhook in a browser. */
export async function GET() {
  const secret = webhookSecret();
  const users = process.env.TELEGRAM_ALLOWED_USER_IDS?.trim();
  return Response.json({
    botToken: Boolean(process.env.TELEGRAM_BOT_TOKEN?.trim()),
    adminChatId: Boolean(process.env.TELEGRAM_ADMIN_CHAT_ID?.trim()),
    adminChatIdIsGroup: (process.env.TELEGRAM_ADMIN_CHAT_ID?.trim() ?? "").startsWith("-"),
    webhookSecret: Boolean(secret),
    webhookSecretLongEnough: (secret?.length ?? 0) >= 32,
    webhookSecretCharsOk: secret ? /^[A-Za-z0-9_-]+$/.test(secret) : false,
    allowedUsersCount: users ? users.split(",").filter((u) => u.trim()).length : 0,
  });
}

/** A command that was refused gets a short reason, so a setup mistake is visible instead of silent. */
async function explainRefusal(msg: TgMessage) {
  const { adminChatId } = telegramConfig();
  const inAdminGroup = adminChatId !== null && String(msg.chat.id) === adminChatId;
  const text = inAdminGroup
    ? `ID Telegram kamu (${msg.from?.id ?? "?"}) belum ada di TELEGRAM_ALLOWED_USER_IDS.`
    : msg.chat.type === "private"
      ? "Bot ini hanya menjawab di grup admin Crown."
      : `Grup ini (${msg.chat.id}) bukan grup admin. Cek TELEGRAM_ADMIN_CHAT_ID.`;
  await sendTelegramMessage({ text, chatId: String(msg.chat.id), replyToMessageId: msg.message_id });
}

export async function POST(request: Request) {
  const secret = webhookSecret();
  const given = request.headers.get("x-telegram-bot-api-secret-token");
  if (!secretMatches(given, secret)) {
    const reason = !secret ? "TELEGRAM_WEBHOOK_SECRET kosong" : secret.length < 32 ? "secret kurang dari 32 karakter" : !given ? "header secret tidak ada" : "secret tidak cocok";
    console.warn(`Telegram webhook ditolak: ${reason}`);
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }
  const update = (await request.json().catch(() => null)) as TgUpdate | null;
  if (!update) return ok();
  try {
    if (update.callback_query) {
      const cb = update.callback_query;
      if (!allowed(cb.message?.chat.id, cb.from)) {
        await callTelegram("answerCallbackQuery", { callback_query_id: cb.id, text: "Hanya admin yang boleh mengubah jadwal." });
        return ok();
      }
      await handleCallback(cb);
    } else if (update.message && allowed(update.message.chat.id, update.message.from)) {
      await handleMessage(update.message);
    } else if (update.message?.text?.startsWith("/")) {
      await explainRefusal(update.message);
    }
  } catch (error) {
    console.error("Telegram webhook failed", error);
  }
  // Always 200: Telegram retries non-2xx updates, which would repeat replies.
  return ok();
}
