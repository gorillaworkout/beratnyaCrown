// Telegram bot sender, shared by every reminder (Strava leaderboard now, athlete birthdays later).
// Env (Vercel, set by an admin, never committed):
//   TELEGRAM_BOT_TOKEN      token from @BotFather
//   TELEGRAM_ADMIN_CHAT_ID  chat id of the admin group (negative number, e.g. -1001234567890)
// Never throws and never logs the token: callers get a result object and decide what to report.

export type TelegramResult =
  | { status: "sent"; messageId: number }
  | { status: "skipped"; reason: string }
  | { status: "failed"; error: string };

export type InlineButton = { text: string; callback_data?: string; url?: string };

export type TelegramMessage = {
  text: string;
  /** Defaults to TELEGRAM_ADMIN_CHAT_ID. */
  chatId?: string;
  /** Text is HTML (escape user data with escapeHtml). Default true. */
  html?: boolean;
  silent?: boolean;
  /** Inline keyboard rows (callback buttons). */
  buttons?: InlineButton[][];
  replyToMessageId?: number;
};

type Fetch = typeof fetch;

const MAX_TEXT = 4096; // Telegram limit per message

/** Escape &, <, > for parse_mode HTML. */
export function escapeHtml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

export function telegramConfig(env: Record<string, string | undefined> = process.env) {
  const token = env.TELEGRAM_BOT_TOKEN?.trim() || null;
  const adminChatId = env.TELEGRAM_ADMIN_CHAT_ID?.trim() || null;
  return { token, adminChatId };
}

export async function sendTelegramMessage(
  message: TelegramMessage,
  options: { env?: Record<string, string | undefined>; fetchImpl?: Fetch; timeoutMs?: number } = {},
): Promise<TelegramResult> {
  const { token, adminChatId } = telegramConfig(options.env);
  const chatId = message.chatId ?? adminChatId;
  if (!token) return { status: "skipped", reason: "TELEGRAM_BOT_TOKEN is not set" };
  if (!chatId) return { status: "skipped", reason: "TELEGRAM_ADMIN_CHAT_ID is not set" };
  if (!message.text.trim()) return { status: "skipped", reason: "empty message" };
  if (message.text.length > MAX_TEXT) return { status: "failed", error: `message longer than ${MAX_TEXT} characters` };

  const body = {
    chat_id: chatId,
    text: message.text,
    disable_web_page_preview: true,
    ...(message.html === false ? {} : { parse_mode: "HTML" }),
    ...(message.silent ? { disable_notification: true } : {}),
    ...(message.buttons ? { reply_markup: { inline_keyboard: message.buttons } } : {}),
    ...(message.replyToMessageId ? { reply_parameters: { message_id: message.replyToMessageId, allow_sending_without_reply: true } } : {}),
  };
  try {
    const res = await (options.fetchImpl ?? fetch)(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(options.timeoutMs ?? 10_000),
    });
    const data = (await res.json().catch(() => null)) as { ok?: boolean; description?: string; result?: { message_id?: number } } | null;
    if (!res.ok || !data?.ok) {
      // description is Telegram's own text (e.g. "Bad Request: chat not found"), it never contains the token
      return { status: "failed", error: `HTTP ${res.status}${data?.description ? `: ${data.description}` : ""}` };
    }
    return { status: "sent", messageId: data.result?.message_id ?? 0 };
  } catch (err) {
    const name = err instanceof Error ? err.name : "Error";
    return { status: "failed", error: name === "TimeoutError" ? "timeout" : `network error (${name})` };
  }
}

/**
 * Any other Bot API method (answerCallbackQuery, editMessageText, ...). Same guarantees as sendTelegramMessage:
 * never throws, never exposes the token.
 */
export async function callTelegram(
  method: string,
  body: Record<string, unknown>,
  options: { env?: Record<string, string | undefined>; fetchImpl?: Fetch; timeoutMs?: number } = {},
): Promise<TelegramResult> {
  const { token } = telegramConfig(options.env);
  if (!token) return { status: "skipped", reason: "TELEGRAM_BOT_TOKEN is not set" };
  if (!/^[a-zA-Z]+$/.test(method)) return { status: "failed", error: "invalid method" };
  try {
    const res = await (options.fetchImpl ?? fetch)(`https://api.telegram.org/bot${token}/${method}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(options.timeoutMs ?? 10_000),
    });
    const data = (await res.json().catch(() => null)) as { ok?: boolean; description?: string; result?: { message_id?: number } } | null;
    if (!res.ok || !data?.ok) return { status: "failed", error: `HTTP ${res.status}${data?.description ? `: ${data.description}` : ""}` };
    return { status: "sent", messageId: data.result?.message_id ?? 0 };
  } catch (err) {
    const name = err instanceof Error ? err.name : "Error";
    return { status: "failed", error: name === "TimeoutError" ? "timeout" : `network error (${name})` };
  }
}

/** Splits a long message on line breaks so each part fits Telegram's 4096-character limit. */
export function splitForTelegram(text: string, limit = 3800): string[] {
  const parts: string[] = [];
  let current = "";
  for (const line of text.split("\n")) {
    if (current && current.length + line.length + 1 > limit) {
      parts.push(current);
      current = "";
    }
    current = current ? `${current}\n${line}` : line.slice(0, limit);
  }
  if (current) parts.push(current);
  return parts;
}
