// report-cron: keeps patch reports on time, woken by the database (pg_cron runs
// reporting.tick every minute, which calls this only when something is due).
//
// GitHub starts its own timers hours late or skips them, so the database keeps
// the time and this function starts the runs in the reports repo:
//   Send reports        the minute a scheduled report's send time passes
//   Generate reports    on Sunday at the generate time (Scheduled run on)
//   Scan audit          when a prospect audit has sat queued for 5 minutes
//   Check UniFi status  once a day from 5:00 AM Pacific
// and it emails Henry, once each, when a report is still waiting 15 minutes
// after its send time, when Sunday's reports are still missing an hour after
// the generate time, when GitHub refuses a start, or when the GitHub token is
// close to its end date. The email goes out through the reports repo's Alert
// Henry workflow (the reports mailbox, to Henry only). Once a day it checks
// that GitHub still accepts the token, so a dead token is known before Monday.
// If GitHub refuses the alert too, that is recorded and the reports repo's
// Watchdog workflow tells Henry instead (reporting.watchdog).
//
// 1. POST only, server to server: a browser request (with an Origin) is refused.
// 2. The caller must send the key pg_cron keeps in Vault as x-cron-key. The
//    database checks it (reporting.cron_plan returns nothing for a wrong key),
//    so the key exists only in the database. It logs in as quote_intake, which
//    can call only the three reporting.cron_* functions.
// 3. Everything is safe to repeat: a second Send reports run finds nothing due
//    (each report is claimed in one database step), a second Generate reports
//    run finds the reports already made, a second Scan audit finds the queue
//    empty, Check UniFi status only reads, and each alert is recorded once sent.
// 4. { "test": true } sends Henry a test alert and checks GitHub. It starts
//    nothing and never reaches a client.
//
// Secrets: INTAKE_DB_URL (shared with the quote functions), GH_ACTIONS_TOKEN
// and REPORTS_REPO (shared with report-action).

import postgres from "npm:postgres@3.4.5";
import { alertEmail, alertRequest, checkRequest, daysLeft, JOB_NAMES, JOBS, refusalReason, startRequest, tokenAlert, tokenExpiry, type Alert, type Plan } from "./lib.ts";

const env = (k: string) => Deno.env.get(k);
function need(k: string): string {
  const v = env(k);
  if (!v) throw new Error(`missing secret ${k}`);
  return v;
}
let sql: ReturnType<typeof postgres> | null = null;
function db() {
  return (sql ??= postgres(need("INTAKE_DB_URL"), { prepare: false, max: 1, idle_timeout: 20, connect_timeout: 5, ssl: "require" }));
}
const HEADERS = { "Content-Type": "application/json", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };
const reply = (status: number, body: Record<string, unknown>) => new Response(JSON.stringify(body), { status, headers: HEADERS });

/** Calls GitHub; returns the status (0 when it couldn't be reached) and the token's end date if GitHub gave one. */
async function github(req: { url: string; init: RequestInit }): Promise<{ status: number; expires: Date | null }> {
  try {
    const res = await fetch(req.url, { ...req.init, signal: AbortSignal.timeout(10000) });
    await res.body?.cancel();
    return { status: res.status, expires: tokenExpiry(res.headers.get("github-authentication-token-expiration")) };
  } catch (e) {
    console.error("report-cron github", (e as Error).message);
    return { status: 0, expires: null };
  }
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return reply(405, { error: "method not allowed" });
  if (req.headers.has("origin")) return reply(403, { error: "forbidden" });
  const key = req.headers.get("x-cron-key") ?? "";
  let test = false;
  try {
    test = JSON.parse((await req.text()).slice(0, 200))?.test === true;
  } catch {
    // no body, or not JSON: an ordinary tick
  }
  try {
    const [{ plan }] = await db()`select reporting.cron_plan(${key}) as plan` as unknown as [{ plan: Plan | null }];
    if (!plan) return reply(401, { error: "unauthorized" });

    const now = new Date();
    const started: string[] = [];
    const problems: Alert[] = [];
    let expires: Date | null = null;
    let checked = "";

    const token = env("GH_ACTIONS_TOKEN");
    const repo = env("REPORTS_REPO");
    if ((plan.start.length || plan.check || test) && (!token || !repo)) {
      checked = "the GH_ACTIONS_TOKEN or REPORTS_REPO secret is missing";
      problems.push({ kind: "alert_github", ref: `secrets:${plan.ymd}`, what: "Report schedule", reason: checked });
    } else {
      for (const job of plan.start) {
        // A job this version doesn't know (the database is ahead of it) is left for the next deploy.
        if (!(job in JOBS)) {
          console.error("report-cron unknown job", job);
          continue;
        }
        const r = await github(startRequest(repo!, job, token!));
        expires = r.expires ?? expires;
        if (r.status === 204) started.push(job);
        else {
          problems.push({
            kind: "alert_github", ref: `${job}:${plan.ymd}`,
            what: `Starting ${JOB_NAMES[job]}`,
            reason: r.status === 0 ? "GitHub could not be reached" : refusalReason(r.status),
          });
        }
      }
      if (plan.check || test) {
        const r = await github(checkRequest(repo!, token!));
        expires = r.expires ?? expires;
        checked = r.status === 200 ? "GitHub accepts the token" : r.status === 0 ? "GitHub could not be reached" : refusalReason(r.status);
        // One unreachable moment isn't worth an email: a real start that fails still alerts.
        if (r.status !== 200 && r.status !== 0) problems.push({ kind: "alert_github", ref: `check:${plan.ymd}`, what: "Daily GitHub check", reason: checked });
      }
    }
    const expiring = tokenAlert(expires, now);
    if (expiring) problems.push(expiring);

    // Problems only this function can see go out once each; the database knows which have.
    const alerts: Alert[] = [...plan.alerts];
    for (const p of problems) {
      const [{ fresh }] = await db()`select reporting.cron_is_new(${key}, ${p.kind}, ${p.ref}) as fresh`;
      if (fresh) alerts.push(p);
    }
    if (test) alerts.push({ kind: "test", ref: "test", github: checked, days: expires ? daysLeft(expires, now) : null });

    let emailed = 0;
    if (alerts.length) {
      const m = alertEmail(alerts);
      const r = token && repo ? await github(alertRequest(repo, token, m.subject, m.text)) : { status: -1 };
      if (r.status !== 204) {
        // Recorded so alerts wait 10 minutes before the next try, and so the watchdog can tell Henry.
        await db()`select reporting.cron_alerted(${key}, ${db().json([{ kind: "alert_wait", ref: now.toISOString().slice(0, 16) }])})`;
        console.error("report-cron alert not delivered", r.status, JSON.stringify(alerts.map((a) => a.kind)));
        return reply(502, { error: "alert not delivered", started, github: r.status });
      }
      await db()`select reporting.cron_alerted(${key}, ${db().json(alerts.filter((a) => a.kind !== "test").map((a) => ({ kind: a.kind, ref: a.ref })))})`;
      emailed = alerts.length;
    }
    const done = { started, alerts: emailed, github: checked || undefined, token_days: expires ? daysLeft(expires, now) : undefined };
    console.log("report-cron", JSON.stringify(done));
    return reply(200, { ok: true, ...done });
  } catch (e) {
    console.error("report-cron", (e as { code?: string }).code ?? (e as Error).message);
    return reply(500, { error: "failed" });
  }
});
