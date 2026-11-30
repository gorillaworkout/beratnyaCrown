#!/usr/bin/env node
// One-time Strava webhook subscription management (run AFTER the app is deployed).
// Reads STRAVA_CLIENT_ID, STRAVA_CLIENT_SECRET, STRAVA_WEBHOOK_VERIFY_TOKEN from the environment
// (e.g. `node --env-file=.env.strava scripts/strava-webhook-subscribe.mjs create https://app.crownallstar.com`).
// Never prints the secret.
//   create <baseUrl>   -> POST /push_subscriptions with callback <baseUrl>/api/strava/webhook
//   view               -> GET  /push_subscriptions
//   delete <id>        -> DELETE /push_subscriptions/<id>
const API = "https://www.strava.com/api/v3/push_subscriptions";
const [cmd, arg] = process.argv.slice(2);
const id = process.env.STRAVA_CLIENT_ID;
const secret = process.env.STRAVA_CLIENT_SECRET;
const verify = process.env.STRAVA_WEBHOOK_VERIFY_TOKEN;
if (!id || !secret) {
  console.error("Set STRAVA_CLIENT_ID and STRAVA_CLIENT_SECRET in the environment.");
  process.exit(1);
}
async function show(res) {
  const text = await res.text();
  console.log(`HTTP ${res.status}`, text.replaceAll(secret, "***"));
  if (!res.ok) process.exit(1);
}
if (cmd === "create") {
  if (!arg || !verify) {
    console.error("Usage: create https://app.crownallstar.com  (STRAVA_WEBHOOK_VERIFY_TOKEN must be set, same value as in Vercel)");
    process.exit(1);
  }
  const callback = `${arg.replace(/\/$/, "")}/api/strava/webhook`;
  const body = new URLSearchParams({ client_id: id, client_secret: secret, callback_url: callback, verify_token: verify });
  console.log("Creating subscription for", callback);
  await show(await fetch(API, { method: "POST", body }));
} else if (cmd === "view") {
  await show(await fetch(`${API}?${new URLSearchParams({ client_id: id, client_secret: secret })}`));
} else if (cmd === "delete" && arg) {
  await show(await fetch(`${API}/${encodeURIComponent(arg)}?${new URLSearchParams({ client_id: id, client_secret: secret })}`, { method: "DELETE" }));
} else {
  console.error("Usage: create <baseUrl> | view | delete <id>");
  process.exit(1);
}
