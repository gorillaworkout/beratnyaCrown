// /help as a button menu: a welcome screen, one screen per topic, and shortcut buttons that run the read-only
// commands (or open the /bayarkas and /tagih pickers) without typing. Pure so node:test can run it.
import type { InlineButton } from "./telegram.ts";

export type HelpSection = "menu" | "jadwal" | "kas" | "ultah";
export type HelpShortcut = "kas" | "bayar" | "tagih" | "minggu" | "ultah" | "ultahtes";

const SECTIONS: HelpSection[] = ["menu", "jadwal", "kas", "ultah"];
const SHORTCUTS: HelpShortcut[] = ["kas", "bayar", "tagih", "minggu", "ultah", "ultahtes"];

export const helpData = (section: HelpSection) => `h1|s|${section}`;
export const shortcutData = (shortcut: HelpShortcut) => `h1|r|${shortcut}`;

export function decodeHelp(data: string): { section: HelpSection } | { shortcut: HelpShortcut } | null {
  const [v, kind, value] = data.split("|");
  if (v !== "h1") return null;
  if (kind === "s" && SECTIONS.includes(value as HelpSection)) return { section: value as HelpSection };
  if (kind === "r" && SHORTCUTS.includes(value as HelpShortcut)) return { shortcut: value as HelpShortcut };
  return null;
}

const back: InlineButton[] = [{ text: "← Menu utama", callback_data: helpData("menu") }];

export function helpView(section: HelpSection): { text: string; buttons: InlineButton[][] } {
  switch (section) {
    case "jadwal":
      return {
        text: [
          "📅 <b>Jadwal latihan</b>",
          "",
          "<b>Lihat</b>",
          "<code>/minggu</code> · <code>/minggu bandung</code>: jadwal 7 hari ke depan",
          "",
          "<b>Ubah</b> (selalu ada pratinjau dan dampak kas sebelum ✅)",
          "<code>/jadwal latihan jakarta tambahan sabtu 19:00-22:00</code>",
          "<code>/jadwal libur bandung besok</code>",
          "<code>/jadwal ubah jakarta sabtu jam 18:00-21:00</code>",
          "",
          "Tanggal bisa ditulis: hari ini, besok, lusa, sabtu, sabtu depan, 27/12, 27 des.",
          "Pengingat \"Latihan hari ini\" dikirim otomatis setiap pukul 09.00 WIB.",
        ].join("\n"),
        buttons: [[{ text: "📅 Jadwal 7 hari", callback_data: shortcutData("minggu") }], back],
      };
    case "kas":
      return {
        text: [
          "💰 <b>Kas</b>",
          "",
          "<code>/kas</code> · <code>/kas jakarta</code>: daftar tunggakan (sama dengan tab Tunggakan)",
          "<code>/bayarkas</code> · <code>/bayarkas firly</code>: catat pembayaran, pilih atlet lalu centang tanggalnya",
          "<code>/tagih</code> · <code>/tagih firly</code>: teks tagihan siap kirim ke WhatsApp",
          "",
          "Rekap tunggakan dikirim otomatis setiap Senin pukul 09.00 WIB.",
        ].join("\n"),
        buttons: [
          [{ text: "📋 Lihat tunggakan", callback_data: shortcutData("kas") }],
          [{ text: "✅ Bayar kas", callback_data: shortcutData("bayar") }, { text: "✉️ Buat tagihan", callback_data: shortcutData("tagih") }],
          back,
        ],
      };
    case "ultah":
      return {
        text: [
          "🎂 <b>Ulang tahun atlet</b>",
          "",
          "<code>/ultah</code> · <code>/ultah 60</code>: yang berulang tahun 30 (atau 60) hari ke depan",
          "<code>/ultah tes</code>: contoh pesan pengingatnya",
          "",
          "Pengingat dikirim otomatis pukul 09.00 WIB: sehari sebelumnya (untuk siapkan konten) dan di hari H.",
        ].join("\n"),
        buttons: [[{ text: "🎂 30 hari ke depan", callback_data: shortcutData("ultah") }, { text: "🧪 Contoh pengingat", callback_data: shortcutData("ultahtes") }], back],
      };
    default:
      return {
        text: [
          "👑 <b>Welcome to Crown Allstar!</b>",
          "Asisten admin untuk jadwal latihan, kas, dan ulang tahun atlet.",
          "",
          "Pilih menu di bawah, atau langsung ketik perintahnya.",
          "Perubahan data selalu ditampilkan dulu dan baru disimpan setelah kamu tekan ✅.",
        ].join("\n"),
        buttons: [
          [{ text: "📅 Jadwal", callback_data: helpData("jadwal") }, { text: "💰 Kas", callback_data: helpData("kas") }],
          [{ text: "🎂 Ulang tahun", callback_data: helpData("ultah") }, { text: "🌐 Buka web", url: "https://app.crownallstar.com/dashboard" }],
        ],
      };
  }
}

/** Shown in Telegram's "/" menu (setMyCommands). */
export const BOT_COMMANDS = [
  { command: "help", description: "Menu utama" },
  { command: "minggu", description: "Jadwal 7 hari ke depan" },
  { command: "jadwal", description: "Tambah, liburkan, atau ubah jam latihan" },
  { command: "kas", description: "Daftar tunggakan kas" },
  { command: "bayarkas", description: "Catat pembayaran kas" },
  { command: "tagih", description: "Teks tagihan untuk WhatsApp" },
  { command: "ultah", description: "Ulang tahun 30 hari ke depan" },
];
