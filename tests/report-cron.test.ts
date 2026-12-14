import { test } from "node:test";
import assert from "node:assert/strict";
import { alertEmail, alertRequest, checkRequest, clock, daysLeft, JOB_NAMES, JOBS, pacific, refusalReason, startRequest, tokenAlert, tokenExpiry, type Alert } from "../supabase/functions/report-cron/lib.ts";

const ID = "6f1c2b9e-1d2a-4c3b-9e8f-0a1b2c3d4e5f";
const late = (client: string, ref = ID): Alert => ({ kind: "alert_late", ref, client, period: "weekly", period_key: "2026-W50", send_at: "2026-12-14T16:00:00Z" });

test("Send reports starts on main with no inputs, the same as its timer", () => {
  const { url, init } = startRequest("acme/reports", "send", "tok");
  assert.equal(url, "https://api.github.com/repos/acme/reports/actions/workflows/send.yml/dispatches");
  assert.equal(init.method, "POST");
  assert.deepEqual(JSON.parse(init.body), { ref: "main" });
  assert.equal(init.headers.Authorization, "Bearer tok");
});

test("Generate reports starts as a scheduled run, never as a test or forced run", () => {
  const { url, init } = startRequest("acme/reports", "generate", "tok");
  assert.equal(url, "https://api.github.com/repos/acme/reports/actions/workflows/generate.yml/dispatches");
  assert.deepEqual(JSON.parse(init.body), { ref: "main", inputs: { scheduled: "true" } });
});

test("Scan audit and Check UniFi status start on main with no inputs, the same as their timers", () => {
  const audit = startRequest("acme/reports", "audit", "tok");
  assert.equal(audit.url, "https://api.github.com/repos/acme/reports/actions/workflows/audit-scan.yml/dispatches");
  assert.deepEqual(JSON.parse(audit.init.body), { ref: "main" });
  const unifi = startRequest("acme/reports", "unifi", "tok");
  assert.equal(unifi.url, "https://api.github.com/repos/acme/reports/actions/workflows/unifi-check.yml/dispatches");
  assert.deepEqual(JSON.parse(unifi.init.body), { ref: "main" });
  assert.deepEqual(Object.keys(JOB_NAMES).sort(), Object.keys(JOBS).sort());
  assert.equal(JOB_NAMES.unifi, "Check UniFi status");
});

test("refuses a bad repo or an unknown job", () => {
  assert.throws(() => startRequest("not a repo", "send", "tok"), /owner\/name/);
  assert.throws(() => checkRequest("a/b/c", "tok"), /owner\/name/);
  // deno-lint-ignore no-explicit-any
  assert.throws(() => startRequest("a/b", "render" as any, "tok"), /unknown job/);
});

test("the daily check reads and starts nothing", () => {
  const { url, init } = checkRequest("acme/reports", "tok");
  assert.equal(url, "https://api.github.com/repos/acme/reports/actions/workflows/send.yml");
  assert.equal(init.method, "GET");
});

test("says why GitHub refused", () => {
  assert.match(refusalReason(401), /expired or was revoked/);
  assert.match(refusalReason(403), /isn't allowed/);
  assert.match(refusalReason(404), /can't find/);
  assert.match(refusalReason(422), /rejected/);
  assert.equal(refusalReason(500), "GitHub answered 500");
});

test("reads the token's end date from GitHub's header", () => {
  assert.equal(tokenExpiry("2027-01-10 08:00:00 UTC")?.toISOString(), "2027-01-10T08:00:00.000Z");
  assert.equal(tokenExpiry("2027-01-10 00:00:00 -0800")?.toISOString(), "2027-01-10T08:00:00.000Z");
  assert.equal(tokenExpiry(null), null);
  assert.equal(tokenExpiry("soon"), null);
});

test("warns about the token at 14 days, 7 days, and daily from 3 days", () => {
  const now = new Date("2026-12-14T15:00:00Z");
  const inDays = (n: number) => new Date(now.getTime() + n * 86400000 + 3600000);
  assert.equal(daysLeft(inDays(20), now), 20);
  assert.equal(tokenAlert(inDays(20), now), null);
  assert.equal(tokenAlert(null, now), null);
  const refs = [14, 10, 8, 7, 5, 4, 3, 2, 1, 0, -1, -5].map((n) => tokenAlert(inDays(n), new Date(now))!.ref.split(":")[1]);
  assert.deepEqual(refs, ["w2", "w2", "w2", "w1", "w1", "w1", "d3", "d2", "d1", "d0", "d-1", "d-1"]);
  const a = tokenAlert(inDays(5), now)!;
  assert.equal(a.kind, "alert_token");
  assert.equal((a as { days: number }).days, 5);
});

test("times read in Pacific", () => {
  assert.equal(pacific("2026-12-14T16:00:00Z"), "Monday 8:00 AM");
  assert.equal(pacific("2026-07-13T15:00:00Z"), "Monday 8:00 AM");
  assert.equal(clock("12:00"), "12:00 PM");
  assert.equal(clock("00:30"), "12:30 AM");
  assert.equal(clock("15:05"), "3:05 PM");
});

test("a late report alert names each report and what to do", () => {
  const one = alertEmail([late("Acme Dental")]);
  assert.equal(one.subject, "[Action needed] A patch report is late: not sent yet");
  assert.match(one.text, /This report was due and has not gone out:/);
  assert.match(one.text, /\* Acme Dental, weekly 2026-W50, due Monday 8:00 AM Pacific/);
  assert.match(one.text, /Send now/);
  const three = alertEmail([late("Acme Dental"), late("Birch & Co", "b"), late("Cedar <Law>", "c")]);
  assert.equal(three.subject, "[Action needed] Patch reports are late: 3 not sent yet");
  assert.match(three.text, /These reports were due and have not gone out:\n\* Acme Dental, weekly/);
  assert.match(three.text, /\* Birch & Co, weekly/);
});

test("the other alerts", () => {
  const gen = alertEmail([{ kind: "alert_generate", ref: "2026-12-13", missing: ["Acme Dental, weekly"], generate_time: "12:00" }]);
  assert.equal(gen.subject, "[Action needed] Sunday patch reports are missing");
  assert.match(gen.text, /made at 12:00 PM Pacific today\. An hour later this one is still missing:/);
  const gh = alertEmail([{ kind: "alert_github", ref: "send:2026-12-14", what: "Starting Send reports", reason: refusalReason(401) }]);
  assert.equal(gh.subject, "[Action needed] The schedule can't start a run: GitHub said no");
  assert.match(alertEmail([{ kind: "alert_github", ref: "unifi:2026-12-14", what: `Starting ${JOB_NAMES.unifi}`, reason: refusalReason(403) }]).text, /\* Starting Check UniFi status: the GitHub token isn't allowed/);
  assert.match(gh.text, /\* Starting Send reports: the GitHub token has expired or was revoked/);
  assert.match(gh.text, /GH_ACTIONS_TOKEN/);
  const tok = alertEmail([{ kind: "alert_token", ref: "x", days: 7, expires: "2026-12-21T20:00:00Z" }]);
  assert.equal(tok.subject, "[Action needed] The patch report GitHub token expires in 7 days");
  assert.match(tok.text, /Monday, December 21, 2026/);
  assert.equal(alertEmail([{ kind: "alert_token", ref: "x", days: 1, expires: "2026-12-15T20:00:00Z" }]).subject, "[Action needed] The patch report GitHub token expires in 1 day");
  assert.equal(alertEmail([{ kind: "alert_token", ref: "x", days: 0, expires: "2026-12-14T23:00:00Z" }]).subject, "[Action needed] The patch report GitHub token expires today");
  assert.equal(alertEmail([{ kind: "alert_token", ref: "x", days: -1, expires: "2026-12-13T20:00:00Z" }]).subject, "[Action needed] The patch report GitHub token has expired");
  const t = alertEmail([{ kind: "test", ref: "test", github: "GitHub accepts the token", days: 40 }]);
  assert.equal(t.subject, "Test: patch report alerts are working");
  assert.match(t.text, /GitHub token: 40 days left/);
  assert.throws(() => alertEmail([]), /no alerts/);
});

test("several problems go in one email, the late reports first", () => {
  const m = alertEmail([
    { kind: "alert_token", ref: "x", days: 7, expires: "2026-12-21T20:00:00Z" },
    { kind: "alert_github", ref: "send:2026-12-14", what: "Starting Send reports", reason: "GitHub answered 500" },
    late("Acme Dental"),
  ]);
  assert.equal(m.subject, "[Action needed] A patch report is late: not sent yet (and 2 more)");
  assert.ok(m.text.indexOf("late") < m.text.indexOf("GitHub said no"));
  assert.ok(m.text.indexOf("GitHub said no") < m.text.indexOf("expires in 7 days"));
});

test("house rules: no dashes as punctuation, and the wordmark is cyberxLA", () => {
  const m = alertEmail([
    late("Acme Dental"),
    { kind: "alert_generate", ref: "2026-12-13", missing: ["Acme Dental, weekly", "Birch, monthly"], generate_time: "12:00" },
    { kind: "alert_github", ref: "a", what: "Daily GitHub check", reason: refusalReason(403) },
    { kind: "alert_token", ref: "x", days: 2, expires: "2026-12-16T20:00:00Z" },
    { kind: "test", ref: "test", github: "GitHub accepts the token", days: null },
  ]);
  for (const s of [m.subject, m.text]) assert.doesNotMatch(s.replace(/2026-W50/g, ""), /[–—]| - /);
  assert.match(m.text, /cyberxLA/);
});

test("alerts go to Henry through the reports repo's Alert Henry workflow", () => {
  const { url, init } = alertRequest("acme/reports", "tok", "[Action needed] A patch report is late", "This report was due.");
  assert.equal(url, "https://api.github.com/repos/acme/reports/actions/workflows/alert.yml/dispatches");
  assert.deepEqual(JSON.parse(init.body), { ref: "main", inputs: { subject: "[Action needed] A patch report is late", text: "This report was due." } });
  assert.equal(JSON.parse(alertRequest("acme/reports", "tok", "s".repeat(500), "t".repeat(30000)).init.body).inputs.subject.length, 200);
  assert.throws(() => alertRequest("nope", "tok", "s", "t"), /owner\/name/);
});
