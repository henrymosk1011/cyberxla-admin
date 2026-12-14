import test from "node:test";
import assert from "node:assert/strict";
import { REPORT_STAGES, reportGuide, reportMoves, reportNote, reportStage, sendDay, sendSummary, trouble, whenLine, type FlowRow } from "./reportsFlow.ts";
import { failureKey } from "./failures.ts";
import type { FailureNotes } from "./types.ts";

const NOW = Date.parse("2026-11-09T12:00:00Z");
const at = (mins: number) => new Date(NOW + mins * 60_000).toISOString();
const DAY = 60 * 24;
const row = (o: Partial<FlowRow> = {}): FlowRow => ({
  status: "scheduled", send_at: at(240), sent_at: null, claimed_at: null, error: null, is_test: false, cleared_at: null,
  failure_count: 0, failure_notes: {}, warnings: [], recipients: ["office@harbor.example"], cc: [], ...o,
});
const checked = (n: number): FailureNotes => Object.fromEntries(Array.from({ length: n }, (_, i) => [failureKey(`PC ${i}`, "Patch run failed"), { status: "fixed" as const }]));
const ctx = { now: NOW, mode: "preview" as const };
const labels = (r: FlowRow, c: Parameters<typeof reportGuide>[1] = ctx) => reportGuide(r, c).actions.map((a) => a.label);
const main = (r: FlowRow, c: Parameters<typeof reportGuide>[1] = ctx) => reportGuide(r, c).actions.find((a) => a.kind === "primary")?.label;

test("the stages run in review order, with the ways out last", () => {
  assert.deepEqual(REPORT_STAGES.map((s) => s.key), ["look", "scheduled", "held", "sent", "tests", "archived"]);
  assert.deepEqual(REPORT_STAGES.filter((s) => s.closed).map((s) => s.key), ["tests", "archived"]);
});

test("a scheduled report needs a look until its failures are checked", () => {
  assert.equal(reportStage(row(), NOW), "scheduled");
  assert.equal(reportStage(row({ failure_count: 3 }), NOW), "look");
  assert.equal(reportStage(row({ failure_count: 3, failure_notes: checked(2) }), NOW), "look");
  assert.equal(reportStage(row({ failure_count: 3, failure_notes: checked(3) }), NOW), "scheduled");
  // The open report knows its failures exactly; that count wins.
  assert.equal(reportStage(row({ failure_count: 3 }), NOW, 0), "scheduled");
});

test("a send that went wrong needs a look", () => {
  assert.equal(reportStage(row({ status: "failed" }), NOW), "look");
  assert.equal(reportStage(row({ status: "sending", claimed_at: at(-40) }), NOW), "look");
  assert.equal(reportStage(row({ send_at: at(-120) }), NOW), "look");
  assert.equal(reportStage(row({ send_at: at(-25 * 60) }), NOW), "look");
  assert.deepEqual([row({ status: "failed" }), row({ status: "sending", claimed_at: at(-40) }), row({ send_at: at(-25 * 60) }), row({ send_at: at(-120) }), row({ send_at: at(-30) }), row({ status: "sending", claimed_at: at(-2) })].map((r) => trouble(r, NOW)),
    ["failed", "stuck", "missed", "late", null, null]);
});

test("held, sent, test and archived reports each have their place", () => {
  assert.equal(reportStage(row({ status: "held", failure_count: 9 }), NOW), "held");
  assert.equal(reportStage(row({ status: "cancelled" }), NOW), "held");
  assert.equal(reportStage(row({ status: "sent", failure_count: 6 }), NOW), "sent");
  assert.equal(reportStage(row({ status: "sending", claimed_at: at(-2) }), NOW), "sent");
  assert.equal(reportStage(row({ is_test: true, status: "held", failure_count: 9 }), NOW), "tests");
  assert.equal(reportStage(row({ is_test: true, status: "sent", cleared_at: at(-5) }), NOW), "archived");
  assert.equal(reportStage(row({ status: "failed", cleared_at: at(-5) }), NOW), "archived");
});

test("the row says what is wrong or left to do, and nothing when the stage says it", () => {
  assert.equal(reportNote(row(), NOW), null);
  assert.equal(reportNote(row({ status: "sent" }), NOW), null);
  assert.equal(reportNote(row({ status: "held" }), NOW), null);
  assert.deepEqual(reportNote(row({ failure_count: 9 }), NOW), { text: "9 failures", tone: "warn" });
  assert.deepEqual(reportNote(row({ failure_count: 1 }), NOW), { text: "1 failure", tone: "warn" });
  assert.deepEqual(reportNote(row({ status: "sent", failure_count: 6, failure_notes: checked(2) }), NOW), { text: "4 failures", tone: "warn" });
  assert.deepEqual(reportNote(row({ status: "failed", failure_count: 9 }), NOW), { text: "Send failed", tone: "bad" });
  assert.deepEqual(reportNote(row({ status: "held", warnings: ["No patch run this week."] }), NOW), { text: "Warning", tone: "warn" });
  assert.equal(reportNote(row({ status: "cancelled" }), NOW)?.text, "Cancelled");
  assert.equal(reportNote(row({ send_at: at(-120) }), NOW)?.text, "Late");
  assert.equal(reportNote(row({ is_test: true, status: "held" }), NOW)?.text, "On hold");
  assert.equal(reportNote(row({ status: "sent", cleared_at: at(-5) }), NOW)?.text, "Sent");
});

test("failures to check: review them first, hold as the quiet way out", () => {
  const g = reportGuide(row({ failure_count: 9 }), ctx);
  assert.equal(g.title, "Check 9 failures before this sends");
  assert.match(g.say, /to you only \(preview mode\)/);
  assert.deepEqual(g.actions, [{ act: "failures", label: "Review 9 failures", kind: "primary" }, { act: "hold", label: "Hold", kind: "quiet" }]);
  assert.equal(reportGuide(row({ failure_count: 1 }), ctx).title, "Check 1 failure before this sends");
  // The open report's own count wins over the list's.
  assert.match(reportGuide(row({ failure_count: 9 }), { ...ctx, open: 0 }).title, /^Ready\./);
});

test("scheduled and clean: ready, with nothing pushed", () => {
  const g = reportGuide(row(), ctx);
  assert.equal(g.title, `Ready. Sends ${sendDay(at(240))}`);
  assert.match(g.say, /in 4h 0m/);
  assert.deepEqual(g.actions.map((a) => [a.act, a.label, a.kind]), [["send", "Send now", undefined], ["copy", "Send me a copy", undefined], ["hold", "Hold", "quiet"]]);
  assert.match(reportGuide(row({ cc: ["jo@harbor.example"] }), { now: NOW, mode: "live" }).say, /to office@harbor\.example, cc jo@harbor\.example/);
});

test("on hold: resume, or review what is left first", () => {
  const g = reportGuide(row({ status: "held" }), ctx);
  assert.equal(g.title, "On hold. It will not send");
  assert.deepEqual(labels(row({ status: "held" })), ["Resume", "Send now"]);
  assert.equal(main(row({ status: "held" })), "Resume");
  const open = reportGuide(row({ status: "held", failure_count: 4, warnings: ["No patch run this week"] }), ctx);
  assert.equal(open.title, "On hold. 4 failures to check");
  assert.match(open.say, /^No patch run this week\. It will not send until you resume it\./);
  assert.deepEqual(open.actions.map((a) => a.label), ["Review 4 failures", "Resume", "Send now"]);
  // Past the send window a resume would never send.
  const stale = row({ status: "held", send_at: at(-30 * 60) });
  assert.equal(reportGuide(stale, ctx).title, "On hold. Its send time has passed");
  assert.deepEqual(labels(stale), ["Send now", "Cancel report"]);
  // Due, but still inside the window: the hourly run takes it.
  assert.match(reportGuide(row({ status: "held", send_at: at(-30) }), ctx).say, /next hourly send run/);
});

test("sent: the PDF, a copy, and any failures still open", () => {
  const sent = row({ status: "sent", send_at: at(-7 * DAY), sent_at: at(-7 * DAY + 2) });
  assert.match(reportGuide(sent, ctx).title, /^Sent \w{3} \d+$/);
  assert.match(reportGuide(sent, ctx).say, /to office@harbor\.example\. Sent reports can't be changed\.$/);
  assert.deepEqual(labels(sent), ["Download PDF", "Send me a copy", "Archive"]);
  assert.equal(main(sent), "Download PDF");
  const open = { ...sent, failure_count: 6 };
  assert.match(reportGuide(open, ctx).title, /6 failures still to check$/);
  assert.deepEqual(labels(open), ["Review 6 failures", "Download PDF", "Send me a copy", "Archive"]);
  assert.equal(labels(sent).includes("Send now"), false);
});

test("failed or stuck: what went wrong, and the way to retry", () => {
  const failed = reportGuide(row({ status: "failed", error: "Graph sendMail failed: HTTP 403 ErrorAccessDenied", failure_count: 2 }), ctx);
  assert.equal(failed.title, "The send failed");
  assert.match(failed.say, /^Graph sendMail failed: HTTP 403 ErrorAccessDenied\. Retry sends it now, to you only/);
  assert.deepEqual(failed.actions.map((a) => [a.act, a.label]), [["send", "Retry send"], ["failures", "Review 2 failures"], ["archive", "Archive"]]);
  const stuck = reportGuide(row({ status: "sending", claimed_at: at(-40) }), ctx);
  assert.match(stuck.title, /^Stuck sending since /);
  assert.deepEqual(stuck.actions.map((a) => a.label), ["Mark as sent", "Mark as not sent"]);
  const going = reportGuide(row({ status: "sending", claimed_at: at(-2) }), ctx);
  assert.equal(going.working, true);
  assert.deepEqual(going.actions, []);
  assert.deepEqual(labels(row({ send_at: at(-25 * 60) })), ["Send now", "Cancel report"]);
  assert.deepEqual(labels(row({ send_at: at(-120), failure_count: 1 })), ["Send now", "Review 1 failure", "Hold"]);
});

test("cancelled, test and archived reports", () => {
  assert.deepEqual(labels(row({ status: "cancelled" })), ["Archive", "Resume", "Send now"]);
  assert.deepEqual(labels(row({ status: "cancelled", send_at: at(-30 * 60) })), ["Archive", "Send now"]);
  const t = reportGuide(row({ is_test: true, status: "held", failure_count: 9 }), { now: NOW, mode: "live" });
  assert.match(t.title, /^Test report/);
  assert.match(t.say, /to you only, tagged for office@harbor\.example/);
  assert.deepEqual(t.actions.map((a) => a.label), ["Send now", "Send me a copy", "Archive"]);
  assert.deepEqual(labels(row({ status: "sent", cleared_at: at(-5) })), ["Restore", "Download PDF"]);
});

test("every step only offers what the status allows", () => {
  const all: FlowRow[] = [
    row(), row({ failure_count: 2 }), row({ status: "held" }), row({ status: "held", send_at: at(-30 * 60) }), row({ status: "failed" }),
    row({ status: "sending", claimed_at: at(-2) }), row({ status: "sending", claimed_at: at(-40) }), row({ status: "sent", sent_at: at(-1) }),
    row({ status: "cancelled" }), row({ is_test: true, status: "held" }), row({ send_at: at(-25 * 60) }),
  ];
  for (const r of all) {
    const acts = reportGuide(r, ctx).actions.map((a) => a.act);
    assert.equal(new Set(reportGuide(r, ctx).actions.map((a) => a.label)).size, acts.length, "labels are unique");
    if (r.status === "sent" || r.status === "sending") assert.equal(acts.includes("send"), false);
    if (r.status !== "scheduled") assert.equal(acts.includes("hold"), false);
    if (r.status !== "sending") assert.equal(acts.includes("marksent"), false);
    if (acts.includes("resume")) assert.ok(["held", "cancelled"].includes(r.status) && !r.is_test);
  }
});

test("moving by hand follows the buttons", () => {
  assert.deepEqual(reportMoves(row(), NOW), ["scheduled", "held", "cancelled"]);
  assert.deepEqual(reportMoves(row({ status: "held" }), NOW), ["held", "scheduled", "cancelled"]);
  assert.deepEqual(reportMoves(row({ status: "held", send_at: at(-30 * 60) }), NOW), ["held", "cancelled"]);
  assert.deepEqual(reportMoves(row({ status: "sent" }), NOW), ["sent"]);
  assert.deepEqual(reportMoves(row({ status: "failed" }), NOW), ["failed", "cancelled"]);
});

test("the header line says when the next send is and how many go", () => {
  const rows = [row(), row({ failure_count: 3 }), row({ status: "held" }), row({ status: "held", is_test: true }), row({ status: "sent" })];
  assert.equal(sendSummary(rows, NOW), `Next send ${sendDay(at(240))}, in 4h 0m. 2 will send, 1 on hold.`);
  assert.equal(sendSummary([row()], NOW), `Next send ${sendDay(at(240))}, in 4h 0m. 1 will send.`);
  assert.equal(sendSummary([row({ status: "held" }), row({ status: "sent" })], NOW, "12:00"), "Nothing scheduled, 1 on hold. New drafts arrive Sunday at 12:00 (Pacific).");
  assert.equal(sendSummary([], NOW, "11:30"), "Nothing scheduled. New drafts arrive Sunday at 11:30 (Pacific).");
  assert.equal(sendSummary([row({ send_at: at(-20) })], NOW), "1 report is due now.");
});

test("the line under the status", () => {
  assert.equal(whenLine(row(), NOW), `Sends ${sendDay(at(240))}`);
  assert.equal(whenLine(row({ status: "held" }), NOW), `Send time ${sendDay(at(240))}`);
  assert.equal(whenLine(row({ status: "failed", send_at: at(-600) }), NOW), `Was due ${sendDay(at(-600))}`);
  assert.match(whenLine(row({ status: "sending", claimed_at: at(-2) }), NOW), /^Started /);
  assert.doesNotMatch(whenLine(row({ status: "sent", sent_at: at(-3) }), NOW), /Sends|due/);
});

test("due now: its time has come and the send run takes it", () => {
  const due = row({ send_at: at(-5) });
  assert.equal(trouble(due, NOW), null);
  assert.equal(reportStage(due, NOW), "scheduled");
  const g = reportGuide(due, ctx);
  assert.equal(g.title, "Going out on the next send run");
  assert.deepEqual(labels(due), ["Hold"]);
  assert.equal(whenLine(due, NOW), "Due now");
  // Failures are still worth a look while it waits.
  assert.deepEqual(labels(row({ send_at: at(-5), failure_count: 3 })), ["Review 3 failures", "Hold"]);
  // Past the grace it is late, and says when it was due.
  assert.match(whenLine(row({ send_at: at(-3 * 60) }), NOW), /^Was due /);
});
