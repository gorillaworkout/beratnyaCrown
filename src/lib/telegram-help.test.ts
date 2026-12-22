import assert from "node:assert/strict";
import test from "node:test";
import { BOT_COMMANDS, decodeHelp, helpData, helpView, shortcutData } from "./telegram-help.ts";

test("help menu: welcome, sections, shortcuts, back buttons", () => {
  const menu = helpView("menu");
  assert.match(menu.text, /Welcome to Crown Allstar/);
  const data = menu.buttons.flat().map((b) => b.callback_data).filter(Boolean);
  assert.deepEqual(data, [helpData("jadwal"), helpData("kas"), helpData("ultah")]);
  for (const section of ["jadwal", "kas", "ultah"] as const) {
    const view = helpView(section);
    const buttons = view.buttons.flat();
    assert.ok(buttons.some((b) => b.callback_data === helpData("menu")), section);
    for (const b of buttons) {
      assert.ok(b.callback_data && Buffer.byteLength(b.callback_data) <= 64);
      assert.notEqual(decodeHelp(b.callback_data), null);
    }
  }
  assert.ok(helpView("kas").buttons.flat().some((b) => b.callback_data === shortcutData("bayar")));
  assert.deepEqual(decodeHelp("h1|r|tagih"), { shortcut: "tagih" });
  assert.equal(decodeHelp("h1|r|hapus"), null);
  assert.equal(decodeHelp("k1|x"), null);
  assert.ok(BOT_COMMANDS.every((c) => /^[a-z]{1,32}$/.test(c.command) && c.description.length <= 256));
});
