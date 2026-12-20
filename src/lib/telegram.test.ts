import assert from "node:assert/strict";
import test from "node:test";
import { escapeHtml, sendTelegramMessage } from "./telegram.ts";
import { stravaDeadline, stravaReminderText } from "./strava-reminder.ts";

const env = { TELEGRAM_BOT_TOKEN: "123:abc", TELEGRAM_ADMIN_CHAT_ID: "-100555" };

function fakeFetch(status: number, json: unknown) {
  const calls: { url: string; body: Record<string, unknown> }[] = [];
  const impl = (async (url: string, init: RequestInit) => {
    calls.push({ url, body: JSON.parse(String(init.body)) });
    return new Response(JSON.stringify(json), { status });
  }) as unknown as typeof fetch;
  return { impl, calls };
}

test("escapeHtml escapes Telegram HTML specials", () => {
  assert.equal(escapeHtml("a < b & c > d"), "a &lt; b &amp; c &gt; d");
});

test("skipped when token or chat id missing, no request made", async () => {
  const f = fakeFetch(200, { ok: true });
  assert.deepEqual(await sendTelegramMessage({ text: "hi" }, { env: {}, fetchImpl: f.impl }), { status: "skipped", reason: "TELEGRAM_BOT_TOKEN is not set" });
  assert.deepEqual(await sendTelegramMessage({ text: "hi" }, { env: { TELEGRAM_BOT_TOKEN: "x" }, fetchImpl: f.impl }), { status: "skipped", reason: "TELEGRAM_ADMIN_CHAT_ID is not set" });
  assert.equal(f.calls.length, 0);
});

test("sends to the admin chat with HTML parse mode", async () => {
  const f = fakeFetch(200, { ok: true, result: { message_id: 42 } });
  const r = await sendTelegramMessage({ text: "<b>hi</b>" }, { env, fetchImpl: f.impl });
  assert.deepEqual(r, { status: "sent", messageId: 42 });
  assert.equal(f.calls[0].url, "https://api.telegram.org/bot123:abc/sendMessage");
  assert.equal(f.calls[0].body.chat_id, "-100555");
  assert.equal(f.calls[0].body.parse_mode, "HTML");
});

test("explicit chatId overrides the admin chat (e.g. a future birthday group)", async () => {
  const f = fakeFetch(200, { ok: true, result: { message_id: 1 } });
  await sendTelegramMessage({ text: "x", chatId: "-200", html: false }, { env, fetchImpl: f.impl });
  assert.equal(f.calls[0].body.chat_id, "-200");
  assert.equal("parse_mode" in f.calls[0].body, false);
});

test("Telegram error is reported without the token", async () => {
  const f = fakeFetch(400, { ok: false, description: "Bad Request: chat not found" });
  const r = await sendTelegramMessage({ text: "x" }, { env, fetchImpl: f.impl });
  assert.deepEqual(r, { status: "failed", error: "HTTP 400: Bad Request: chat not found" });
  assert.equal(JSON.stringify(r).includes("123:abc"), false);
});

test("network error becomes failed, never throws", async () => {
  const impl = (async () => { throw new TypeError("fetch failed"); }) as unknown as typeof fetch;
  assert.deepEqual(await sendTelegramMessage({ text: "x" }, { env, fetchImpl: impl }), { status: "failed", error: "network error (TypeError)" });
});

test("Strava reminder: deadline is the Sunday after the missing week", () => {
  assert.equal(stravaDeadline("2026-W50"), "2026-12-20"); // W50 = 7–13 Dec, tab gone Sun 20 Dec 23:59
});

test("Strava reminder text names the week, deadline and page", () => {
  const text = stravaReminderText({ week: "2026-W50", daysLeft: 7 }, "https://app.example.com/");
  assert.match(text, /Minggu ke-2/);
  assert.match(text, /Minggu, 20 Desember 2026 23\.59 WIB/);
  assert.match(text, /7 hari lagi/);
  assert.match(text, /https:\/\/app\.example\.com\/dashboard\/lari/);
  assert.ok(text.length < 4096);
});
