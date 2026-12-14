// What report-cron starts and what it tells Henry, kept apart from the HTTP
// handler so it can be tested.

export const REPO = /^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/;
export const ADMIN_URL = "https://admin.cyberx.la/#/reports";
export const TZ = "America/Los_Angeles";
/** Warn when the GitHub token has this many days left, or fewer. */
export const TOKEN_WARN_DAYS = 14;

export type Job = "send" | "generate" | "audit" | "unifi";
export const JOBS: Record<Job, string> = { send: "send.yml", generate: "generate.yml", audit: "audit-scan.yml", unifi: "unifi-check.yml" };
/** Each workflow's name as GitHub Actions shows it. */
export const JOB_NAMES: Record<Job, string> = { send: "Send reports", generate: "Generate reports", audit: "Scan audit", unifi: "Check UniFi status" };

export type Alert =
  | { kind: "alert_late"; ref: string; client: string; period: string; period_key: string; send_at: string }
  | { kind: "alert_generate"; ref: string; missing: string[]; generate_time: string }
  | { kind: "alert_github"; ref: string; what: string; reason: string }
  | { kind: "alert_token"; ref: string; days: number; expires: string }
  | { kind: "test"; ref: string; github: string; days: number | null };

/** What reporting.cron_plan returns. */
export type Plan = { ymd: string; start: Job[]; alerts: Alert[]; check: boolean; notify: string };

const headers = (token: string) => ({
  "Authorization": `Bearer ${token}`,
  "Accept": "application/vnd.github+json",
  "X-GitHub-Api-Version": "2022-11-28",
  "Content-Type": "application/json",
  "User-Agent": "cyberxla-admin-report-cron",
});

/**
 * The GitHub call that starts a run the way its timer would: Send reports with
 * no report id (everything due), Generate reports with Scheduled run on (real
 * reports, once per client, only on Sunday after the generate time), Scan audit
 * with no audit id (everything queued), Check UniFi status with no client id
 * (every client with a console).
 */
export function startRequest(repo: string, job: Job, token: string) {
  if (!REPO.test(repo)) throw new Error("REPORTS_REPO must look like owner/name");
  if (!(job in JOBS)) throw new Error("unknown job");
  return {
    url: `https://api.github.com/repos/${repo}/actions/workflows/${JOBS[job]}/dispatches`,
    init: { method: "POST", headers: headers(token), body: JSON.stringify(job === "generate" ? { ref: "main", inputs: { scheduled: "true" } } : { ref: "main" }) },
  };
}

/** A read that proves GitHub still accepts the token (and starts nothing). */
export function checkRequest(repo: string, token: string) {
  if (!REPO.test(repo)) throw new Error("REPORTS_REPO must look like owner/name");
  return { url: `https://api.github.com/repos/${repo}/actions/workflows/${JOBS.send}`, init: { method: "GET", headers: headers(token) } };
}

/**
 * The GitHub call that emails Henry: the reports repo's Alert Henry workflow
 * sends the subject and text to him (only him) from the reports mailbox.
 */
export function alertRequest(repo: string, token: string, subject: string, text: string) {
  if (!REPO.test(repo)) throw new Error("REPORTS_REPO must look like owner/name");
  return {
    url: `https://api.github.com/repos/${repo}/actions/workflows/alert.yml/dispatches`,
    init: { method: "POST", headers: headers(token), body: JSON.stringify({ ref: "main", inputs: { subject: subject.slice(0, 200), text: text.slice(0, 20000) } }) },
  };
}

/** Why GitHub said no, in words Henry can act on. */
export function refusalReason(status: number): string {
  if (status === 401) return "the GitHub token has expired or was revoked";
  if (status === 403) return "the GitHub token isn't allowed to run Actions on the reports repo";
  if (status === 404) return "GitHub can't find the reports repo or the workflow with this token";
  if (status === 422) return "GitHub rejected the request (the workflow on main doesn't accept it)";
  return `GitHub answered ${status}`;
}

/** When the token ends, from GitHub's github-authentication-token-expiration header ("2027-01-10 08:00:00 UTC"), or null. */
export function tokenExpiry(header: string | null): Date | null {
  if (!header) return null;
  const m = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})\s*(UTC|Z|[+-]\d{2}:?\d{2})?$/.exec(header.trim());
  if (!m) return null;
  const zone = !m[3] || m[3] === "UTC" || m[3] === "Z" ? "Z" : m[3].length === 5 ? `${m[3].slice(0, 3)}:${m[3].slice(3)}` : m[3];
  const d = new Date(`${m[1]}T${m[2]}${zone}`);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** Whole days until the token ends (0 on its last day, negative once it has ended). */
export const daysLeft = (expires: Date, now: Date) => Math.floor((expires.getTime() - now.getTime()) / 86400000);

/**
 * The alert for a token close to its end, or null. Its ref changes at 14 days,
 * at 7 days, and each day from 3 days out, so Henry hears then and not daily.
 */
export function tokenAlert(expires: Date | null, now: Date): Alert | null {
  if (!expires) return null;
  const days = daysLeft(expires, now);
  if (days > TOKEN_WARN_DAYS) return null;
  const step = days <= 3 ? `d${Math.max(days, -1)}` : days <= 7 ? "w1" : "w2";
  return { kind: "alert_token", ref: `${expires.toISOString().slice(0, 10)}:${step}`, days, expires: expires.toISOString() };
}

const when = new Intl.DateTimeFormat("en-US", { timeZone: TZ, weekday: "long", hour: "numeric", minute: "2-digit" });
const day = new Intl.DateTimeFormat("en-US", { timeZone: TZ, weekday: "long", month: "long", day: "numeric", year: "numeric" });
/** "Monday 8:00 AM" Pacific. */
export const pacific = (iso: string) => when.format(new Date(iso)).replace(/[\u202f\u00a0]/g, " ").replace(",", "").replace(" at ", " ");
/** "12:00" to "12:00 PM". */
export function clock(hm: string): string {
  const [h, m] = hm.split(":").map(Number);
  return `${h % 12 || 12}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
}
const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);

type Section = { subject: string; intro: string; items: string[]; todo: string };

function section(kind: Alert["kind"], list: Alert[]): Section {
  if (kind === "alert_late") {
    const l = list as Extract<Alert, { kind: "alert_late" }>[];
    return {
      subject: l.length === 1 ? "A patch report is late: not sent yet" : `Patch reports are late: ${l.length} not sent yet`,
      intro: `${plural(l.length, "This report was", "These reports were")} due and ${plural(l.length, "has", "have")} not gone out:`,
      items: l.map((a) => `${a.client}, ${a.period} ${a.period_key}, due ${pacific(a.send_at)} Pacific`),
      todo: `Open ${ADMIN_URL} and use Send now on each one. The schedule also keeps trying every 10 minutes for 24 hours.`,
    };
  }
  if (kind === "alert_generate") {
    const a = list[0] as Extract<Alert, { kind: "alert_generate" }>;
    return {
      subject: "Sunday patch reports are missing",
      intro: `Reports were due to be made at ${clock(a.generate_time)} Pacific today. An hour later ${plural(a.missing.length, "this one is", "these are")} still missing:`,
      items: a.missing,
      todo: "Open GitHub, the reports repo, Actions, Generate reports. Check the latest run for an error, or start it with Scheduled run checked. Nothing will send on Monday for a report that was never made.",
    };
  }
  if (kind === "alert_github") {
    const l = list as Extract<Alert, { kind: "alert_github" }>[];
    return {
      subject: "The schedule can't start a run: GitHub said no",
      intro: "The schedule tried to reach GitHub and was refused:",
      items: l.map((a) => `${a.what}: ${a.reason}`),
      todo: "If the token expired, make a new fine grained token (the reports repo only, Actions read and write) and save it as GH_ACTIONS_TOKEN in Supabase, Edge Functions, Secrets. Until then, start the run by hand in GitHub Actions (the reports repo).",
    };
  }
  if (kind === "alert_token") {
    const a = list[0] as Extract<Alert, { kind: "alert_token" }>;
    const left = a.days < 0 ? "has expired" : a.days === 0 ? "expires today" : `expires in ${a.days} ${plural(a.days, "day", "days")}`;
    return {
      subject: `The patch report GitHub token ${left}`,
      intro: `The token that lets the schedule and the admin panel start report runs ${left} (${day.format(new Date(a.expires)).replace(/[\u202f\u00a0]/g, " ")}). After that, reports stop generating and sending on their own.`,
      items: [],
      todo: "Make a new fine grained token (the reports repo only, Actions read and write) and save it as GH_ACTIONS_TOKEN in Supabase, Edge Functions, Secrets.",
    };
  }
  const a = list[0] as Extract<Alert, { kind: "test" }>;
  return {
    subject: "Test: patch report alerts are working",
    intro: "This is a test of the alert you get when a patch report is late. Nothing is wrong and nothing was sent to a client.",
    items: [`GitHub check: ${a.github}`, a.days === null ? "GitHub token end date: none reported" : `GitHub token: ${a.days} ${plural(a.days, "day", "days")} left`],
    todo: "Nothing to do.",
  };
}

const ORDER: Alert["kind"][] = ["alert_late", "alert_generate", "alert_github", "alert_token", "test"];

/**
 * One email for everything that needs Henry now, as a subject and plain text
 * (a blank line starts a paragraph, ** marks bold); Alert Henry turns it into
 * the usual email. The most urgent problem names the subject.
 */
export function alertEmail(alerts: Alert[]): { subject: string; text: string } {
  const sections = ORDER.map((k) => [k, alerts.filter((a) => a.kind === k)] as const).filter(([, l]) => l.length).map(([k, l]) => section(k, l));
  if (!sections.length) throw new Error("no alerts");
  const first = sections[0].subject;
  const subject = `${alerts.every((a) => a.kind === "test") ? "" : "[Action needed] "}${first}${sections.length === 1 ? "" : ` (and ${sections.length - 1} more)`}`;
  const text = sections.map((s) => [`**${s.subject}**`, [s.intro, ...s.items.map((i) => `* ${i}`)].join("\n"), `What to do: ${s.todo}`].join("\n\n")).join("\n\n")
    + "\n\nSent by the cyberxLA report schedule.";
  return { subject, text };
}
