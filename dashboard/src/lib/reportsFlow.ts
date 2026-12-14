// Reports as a review queue: the stage a patch report sits at on the Reports
// page, the short note on its row, and the next step it is waiting on in plain
// words. The rules for what a status allows stay in reports.ts; this file only
// decides where a report shows and what to say about it.
import { dateTime, shortDate } from "./format.ts";
import { openFailures } from "./failures.ts";
import { SEND_GRACE_MS, countdown, reportActions, reportState, thisWeek } from "./reports.ts";
import type { Guide, GuideAction, Stage } from "./pipeline.ts";
import type { ReportRow, ReportStatus } from "./types.ts";

/** What the queue needs to know about a report (every listed report has these). */
export type FlowRow = Pick<ReportRow, "status" | "send_at" | "sent_at" | "claimed_at" | "error" | "is_test" | "cleared_at" | "failure_count" | "failure_notes" | "warnings" | "recipients" | "cc">;

export type ReportStage = "look" | "scheduled" | "held" | "sent" | "tests" | "archived";
/** The stages of a report, in the order you work through them each week. */
export const REPORT_STAGES: Stage<ReportStage>[] = [
  { key: "look", label: "Needs a look", hint: "Check each one before it goes out: failures to check, a send that failed, or one that is late.", empty: "Nothing needs you right now." },
  { key: "scheduled", label: "Scheduled", hint: "Checked and ready. These send on their own at the next send time.", empty: "Nothing is checked and waiting to send." },
  { key: "held", label: "On hold", hint: "These will not send until you resume them. A report made with a warning starts here.", empty: "Nothing is on hold." },
  { key: "sent", label: "Sent", hint: "What went out in the last 4 months, newest first.", empty: "Nothing has been sent in the last 4 months." },
  { key: "tests", label: "Test reports", hint: "Tests go to you only, and only when you press Send now. They delete themselves a week after they are made.", empty: "No test reports.", closed: true },
  { key: "archived", label: "Archived", hint: "Off the list, still kept. Restore one, or delete it for good.", empty: "Nothing archived. Archive a finished report (sent, failed, cancelled or a test) to take it off the list.", closed: true },
];

const dayFmt = new Intl.DateTimeFormat("en-US", { weekday: "short" });
/** "Mon Dec 21, 8:00 AM" */
export const sendDay = (iso: string) => `${dayFmt.format(new Date(iso))} ${dateTime(iso)}`;
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const failures = (n: number) => plural(n, "failure", "failures");
/** A sentence ends with a full stop, whatever the mail server wrote. */
const sentence = (s: string) => (/[.!?]$/.test(s.trim()) ? s.trim() : `${s.trim()}.`);

export type Trouble = "failed" | "stuck" | "missed" | "late";
/** Something went wrong with the send itself, or null. */
export function trouble(r: FlowRow, now = Date.now()): Trouble | null {
  if (r.status === "failed") return "failed";
  const st = reportState(r, now);
  if (r.status === "sending") return st.tone === "bad" ? "stuck" : null;
  if (r.status === "scheduled" && !r.is_test) return st.label === "Missed" ? "missed" : st.label === "Late" ? "late" : null;
  return null;
}

/**
 * Where a report shows. A scheduled report waits at Needs a look until its
 * failures are checked, then moves to Scheduled; holding it moves it to On
 * hold whatever is left to check. open is the count of failures still to
 * check, when the caller has a better one than the list's.
 */
export function reportStage(r: FlowRow, now = Date.now(), open = openFailures(r)): ReportStage {
  if (r.cleared_at) return "archived";
  if (r.is_test) return "tests";
  if (trouble(r, now)) return "look";
  if (r.status === "sent" || r.status === "sending") return "sent";
  if (r.status === "held" || r.status === "cancelled") return "held";
  return open > 0 ? "look" : "scheduled";
}

export type RowNote = { text: string; tone: "" | "warn" | "bad" | "good" };
/** The short note on a report's row: what is wrong or left to do. Null when the stage already says it. */
export function reportNote(r: FlowRow, now = Date.now(), open = openFailures(r)): RowNote | null {
  if (r.cleared_at || r.is_test) return { text: reportState(r, now).label, tone: "" };
  const t = trouble(r, now);
  if (t === "failed") return { text: "Send failed", tone: "bad" };
  if (t === "stuck") return { text: "Stuck sending", tone: "bad" };
  if (t === "missed") return { text: "Missed", tone: "bad" };
  if (t === "late") return { text: "Late", tone: "warn" };
  if (r.status === "sending") return { text: "Sending", tone: "" };
  if (r.status === "cancelled") return { text: "Cancelled", tone: "" };
  if (open > 0) return { text: failures(open), tone: "warn" };
  if (r.status === "held" && r.warnings.length) return { text: "Warning", tone: "warn" };
  return null;
}

/** Under the status at the top of an open report: when it sends, was due, or went out. */
export function whenLine(r: FlowRow, now = Date.now()): string {
  if (r.status === "sent") return dateTime(r.sent_at ?? r.send_at);
  if (r.status === "sending") return r.claimed_at ? `Started ${dateTime(r.claimed_at)}` : "Going out now";
  if (new Date(r.send_at).getTime() <= now) return r.status === "scheduled" && !r.is_test && !trouble(r, now) ? "Due now" : `Was due ${sendDay(r.send_at)}`;
  return r.status === "scheduled" && !r.is_test ? `Sends ${sendDay(r.send_at)}` : `Send time ${sendDay(r.send_at)}`;
}

/** The one line under the page title: when the next send is and how many go. */
export function sendSummary(rows: (FlowRow & { id?: string })[], now = Date.now(), generateTime = "12:00"): string {
  const live = rows.filter((r) => !r.is_test && !r.cleared_at && now - new Date(r.send_at).getTime() <= SEND_GRACE_MS);
  const going = thisWeek(rows, now).toHold;
  const held = live.filter((r) => r.status === "held").length;
  const next = going.filter((r) => new Date(r.send_at).getTime() > now).sort((a, b) => a.send_at.localeCompare(b.send_at))[0];
  const hold = held ? `${held} on hold` : "";
  if (next) return `Next send ${sendDay(next.send_at)}, ${countdown(next.send_at, now)}. ${[`${going.length} will send`, hold].filter(Boolean).join(", ")}.`;
  if (going.length) return `${plural(going.length, "report is", "reports are")} due now${hold ? `, ${hold}` : ""}.`;
  return `Nothing scheduled${hold ? `, ${hold}` : ""}. New drafts arrive Sunday at ${generateTime} (Pacific).`;
}

/** The statuses a report can be moved to by hand right now, its own first. */
export function reportMoves(r: FlowRow, now = Date.now()): ReportStatus[] {
  const can = reportActions(r, now);
  const out: ReportStatus[] = [r.status];
  if (can.resume) out.push("scheduled");
  if (can.hold) out.push("held");
  if (can.cancel) out.push("cancelled");
  return out;
}

const A = {
  review: (n: number, kind?: GuideAction["kind"]): GuideAction => ({ act: "failures", label: `Review ${failures(n)}`, kind }),
  send: (kind?: GuideAction["kind"], label = "Send now"): GuideAction => ({ act: "send", label, kind }),
  copy: { act: "copy", label: "Send me a copy" } as GuideAction,
  hold: { act: "hold", label: "Hold", kind: "quiet" } as GuideAction,
  resume: (kind?: GuideAction["kind"]): GuideAction => ({ act: "resume", label: "Resume", kind }),
  cancel: { act: "cancel", label: "Cancel report", kind: "quiet" } as GuideAction,
  archive: (kind: GuideAction["kind"] = "quiet"): GuideAction => ({ act: "archive", label: "Archive", kind }),
  pdf: (kind?: GuideAction["kind"]): GuideAction => ({ act: "pdf", label: "Download PDF", kind }),
};

/**
 * The next step for a report. mode says whether a send goes to the client
 * (live) or to you only (preview); open is how many failures are still to check.
 */
export function reportGuide(r: FlowRow, ctx: { now?: number; mode?: "preview" | "live"; open?: number } = {}): Guide {
  const now = ctx.now ?? Date.now();
  const open = ctx.open ?? openFailures(r);
  const can = reportActions(r, now);
  const due = sendDay(r.send_at);
  const people = `${r.recipients.join(", ")}${r.cc.length ? `, cc ${r.cc.join(", ")}` : ""}`;
  const who = r.is_test || ctx.mode !== "live" ? "to you only (preview mode)" : `to ${people}`;
  // Failures still to check get a button on every step that doesn't lead with one.
  const withReview = (g: Guide): Guide =>
    open > 0 && !r.is_test && !g.actions.some((a) => a.act === "failures") ? { ...g, actions: [g.actions[0], A.review(open), ...g.actions.slice(1)].filter((a): a is GuideAction => !!a) } : g;

  if (r.cleared_at) return { title: "This report is archived", say: "It is off the list and still kept. Restore it to put it back with the others.", actions: [{ act: "restore", label: "Restore", kind: "primary" }, A.pdf()] };
  if (r.status === "sending") {
    return trouble(r, now) === "stuck"
      ? { title: `Stuck sending since ${dateTime(r.claimed_at!)}`, say: "It started and has not finished. Look in Sent Items of reports@cyberx.la for its subject, then say which it was.", actions: [{ act: "marksent", label: "Mark as sent", kind: "primary" }, { act: "marknotsent", label: "Mark as not sent" }] }
      : { title: "Sending now", say: "It shows Sent in a minute or two. It can't be edited while it goes out.", actions: [], working: true };
  }
  if (r.status === "sent") {
    const went = `It went out ${dateTime(r.sent_at ?? r.send_at)} to ${people}. Sent reports can't be changed.`;
    const tail = can.clear ? [A.archive()] : [];
    return open > 0 && !r.is_test
      ? { title: `Sent ${shortDate(r.sent_at ?? r.send_at)}. ${failures(open)} still to check`, say: `${went} Your answers to the failures are internal, so they can still be added.`, actions: [A.review(open, "primary"), A.pdf(), A.copy, ...tail] }
      : { title: `Sent ${shortDate(r.sent_at ?? r.send_at)}`, say: went, actions: [A.pdf("primary"), A.copy, ...tail] };
  }
  if (r.status === "failed") return withReview({ title: "The send failed", say: `${sentence(r.error || "The send failed")} Retry sends it now, ${who}.`, actions: [A.send("primary", "Retry send"), A.archive()] });
  if (r.is_test) return { title: "Test report. It sends only when you press Send now", say: `It goes to you only, tagged for ${people}. Test reports delete themselves a week after they are made.`, actions: [A.send("primary"), A.copy, A.archive()] };
  if (r.status === "cancelled") {
    return withReview(can.resume
      ? { title: "Cancelled. It will not send", say: `Archive takes it off the list. Resume puts it back on the schedule for ${due}.`, actions: [A.archive("primary"), A.resume(), A.send()] }
      : { title: "Cancelled. It did not send", say: `It was due ${due}. Archive takes it off the list.`, actions: [A.archive("primary"), A.send()] });
  }
  if (r.status === "held") {
    const warn = r.warnings.length ? `${sentence(r.warnings[0]!)} ` : "";
    if (!can.resume) return withReview({ title: "On hold. Its send time has passed", say: `${warn}It was due ${due}. Resuming would never send it, so send it now or cancel it.`, actions: [A.send("primary"), A.cancel] });
    const back = new Date(r.send_at).getTime() > now ? `Resume to send it ${due} (${countdown(r.send_at, now)})` : "Resume and the next hourly send run picks it up";
    return open > 0
      ? { title: `On hold. ${failures(open)} to check`, say: `${warn}It will not send until you resume it. ${back}.`, actions: [A.review(open, "primary"), A.resume(), A.send()] }
      : { title: "On hold. It will not send", say: `${warn}${back}, or send it now.`, actions: [A.resume("primary"), A.send()] };
  }
  // Scheduled.
  const t = trouble(r, now);
  if (t === "missed") return withReview({ title: "Missed its send time", say: `It was due ${due} and will not go out on its own. Send now sends it, ${who}.`, actions: [A.send("primary"), A.cancel] });
  if (t === "late") return withReview({ title: `Late. It was due ${due}`, say: "The next hourly send run (Mondays until 3 PM) picks it up, or send it now.", actions: [A.send("primary"), A.hold] });
  // Its time has come (or Send now was pressed) and the send run is about to take it.
  if (new Date(r.send_at).getTime() <= now) return { title: "Going out on the next send run", say: `Its send time has come, so it goes out ${who} and shows Sent in a minute or two. Hold stops it if it has not started.`, actions: open > 0 ? [A.review(open), A.hold] : [A.hold] };
  if (open > 0) return { title: `Check ${failures(open)} before this sends`, say: `It sends ${due} (${countdown(r.send_at, now)}), ${who}, whether or not they are checked. Mark each one Fixed or Not a problem.`, actions: [A.review(open, "primary"), A.hold] };
  return { title: `Ready. Sends ${due}`, say: `That is ${countdown(r.send_at, now)}, ${who}. Nothing more to do unless you want to change it.`, actions: [A.send(), A.copy, A.hold] };
}
