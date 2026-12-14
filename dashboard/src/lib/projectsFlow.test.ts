import test from "node:test";
import assert from "node:assert/strict";
import { PROJECT_LABEL, PROJECT_STAGES, dayLabel, daysUntil, dueCue, isOpen, projectGuide, projectsSummary, startStage } from "./projectsFlow.ts";
import { PROJECT_STATUSES, type Project, type ProjectStatus } from "./types.ts";

const TODAY = "2026-12-14";
const project = (o: Partial<Project>): Project => ({ id: "p1", created_at: "2026-11-01", updated_at: "2026-11-01", lead_id: null, client_id: "c1", name: "Office network refresh", status: "potential", due_on: null, notes: null, ...o });
const ctx = { today: TODAY, priced: true };
const main = (g: { actions: { label: string; kind?: string }[] }) => g.actions.find((a) => a.kind === "primary")?.label;
const labels = (g: { actions: { label: string }[] }) => g.actions.map((a) => a.label);
const counts = (o: Partial<Record<ProjectStatus, number>>) => ({ potential: 0, proposed: 0, in_progress: 0, on_hold: 0, done: 0, cancelled: 0, ...o });

test("the stages are every status, in order, with Cancelled as the way out", () => {
  assert.deepEqual(PROJECT_STAGES.map((s) => s.key), [...PROJECT_STATUSES]);
  assert.deepEqual(PROJECT_STAGES.filter((s) => s.closed).map((s) => s.key), ["cancelled"]);
  assert.equal(PROJECT_LABEL.in_progress, "In progress");
  assert.equal(isOpen(project({ status: "on_hold" })), true);
  assert.equal(isOpen(project({ status: "done" })), false);
  assert.equal(isOpen(project({ status: "cancelled" })), false);
});

test("the page opens on the work under way, else the first stage with anything in it", () => {
  assert.equal(startStage(counts({ potential: 3, in_progress: 1 })), "in_progress");
  assert.equal(startStage(counts({ proposed: 2, done: 5 })), "proposed");
  assert.equal(startStage(counts({ cancelled: 1 })), "cancelled");
  assert.equal(startStage(counts({})), "potential");
});

test("days are counted on the calendar, across months and years", () => {
  assert.equal(daysUntil("2026-12-23", TODAY), 9);
  assert.equal(daysUntil("2026-12-11", TODAY), -3);
  assert.equal(daysUntil("2027-01-04", TODAY), 21);
  assert.equal(dayLabel("2026-12-23", TODAY), "Dec 23");
  assert.equal(dayLabel("2027-01-04", TODAY), "Jan 4, 2027");
});

test("a due date is said in words, with a tone only while the project is open", () => {
  assert.deepEqual(dueCue(project({}), TODAY), { text: "No due date", tone: "" });
  assert.deepEqual(dueCue(project({ status: "in_progress", due_on: "2026-12-11" }), TODAY), { text: "Overdue by 3 days", tone: "late" });
  assert.deepEqual(dueCue(project({ status: "in_progress", due_on: "2026-12-13" }), TODAY), { text: "Overdue by 1 day", tone: "late" });
  assert.deepEqual(dueCue(project({ status: "proposed", due_on: TODAY }), TODAY), { text: "Due today", tone: "soon" });
  assert.deepEqual(dueCue(project({ due_on: "2026-12-15" }), TODAY), { text: "Due tomorrow", tone: "soon" });
  assert.deepEqual(dueCue(project({ due_on: "2026-12-28" }), TODAY), { text: "Due in 14 days", tone: "soon" });
  assert.deepEqual(dueCue(project({ due_on: "2026-12-29" }), TODAY), { text: "Due Dec 29", tone: "" });
  assert.deepEqual(dueCue(project({ status: "done", due_on: "2026-11-14" }), TODAY), { text: "Was due Nov 14", tone: "" });
  assert.deepEqual(dueCue(project({ status: "cancelled", due_on: "2026-11-14" }), TODAY), { text: "Was due Nov 14", tone: "" });
});

test("a potential project is proposed with a quote for whoever it is for", () => {
  const forClient = projectGuide(project({}), ctx);
  assert.equal(forClient.title, "Propose it");
  assert.deepEqual(forClient.actions, [{ act: "link", label: "Create quote", href: "#/quotes?new=client:c1", kind: "primary" }, { act: "proposed", label: "Mark proposed" }]);
  assert.equal(projectGuide(project({ client_id: null, lead_id: "l1" }), ctx).actions[0]!.href, "#/quotes?new=lead:l1");
  assert.match(projectGuide(project({}), { today: TODAY, priced: false }).say, /^Add the services/);
  // Made from a quote already: open that one instead of starting another.
  assert.deepEqual(projectGuide(project({}), { ...ctx, quote: { id: "q1", number: 1004 } }).actions[0], { act: "link", label: "Open quote Q1004", href: "#/quotes/q1", kind: "primary" });
  // Nobody to quote: marking it proposed is the step.
  assert.deepEqual(projectGuide(project({ client_id: null }), ctx).actions, [{ act: "proposed", label: "Mark proposed", kind: "primary" }]);
});

test("a proposed project waits for a yes", () => {
  const g = projectGuide(project({ status: "proposed", due_on: "2027-01-04" }), ctx);
  assert.equal(g.title, "Waiting for a yes");
  assert.match(g.say, /Due Jan 4, 2027\.$/);
  assert.deepEqual(g.actions, [{ act: "in_progress", label: "Start work", kind: "primary" }, { act: "cancelled", label: "Cancel project", kind: "quiet" }]);
  assert.deepEqual(labels(projectGuide(project({ status: "proposed" }), { ...ctx, quote: { id: "q1", number: 1004 } })), ["Start work", "Open quote Q1004", "Cancel project"]);
});

test("work in progress leads with its due date", () => {
  const acts = [{ act: "done", label: "Mark done", kind: "primary" }, { act: "on_hold", label: "Put on hold", kind: "quiet" }];
  const soon = projectGuide(project({ status: "in_progress", due_on: "2026-12-23" }), ctx);
  assert.equal(soon.title, "In progress, due Dec 23");
  assert.match(soon.say, /^Due in 9 days\./);
  assert.deepEqual(soon.actions, acts);
  const late = projectGuide(project({ status: "in_progress", due_on: "2026-12-11" }), ctx);
  assert.equal(late.title, "Overdue by 3 days");
  assert.match(late.say, /^It was due Dec 11\./);
  assert.deepEqual(labels(late), ["Mark done", "Change due date", "Put on hold"]);
  assert.equal(late.actions[1]!.act, "due");
  assert.equal(projectGuide(project({ status: "in_progress", due_on: TODAY }), ctx).title, "Due today");
  assert.equal(projectGuide(project({ status: "in_progress", due_on: "2027-03-01" }), ctx).title, "In progress, due Mar 1, 2027");
  assert.equal(projectGuide(project({ status: "in_progress", due_on: "2027-03-01" }), ctx).say, "Mark it done when the work is finished.");
  const open = projectGuide(project({ status: "in_progress" }), ctx);
  assert.equal(open.title, "In progress");
  assert.deepEqual(open.actions, [acts[0], { act: "due", label: "Set due date" }, acts[1]]);
});

test("held, finished and cancelled projects each have a way back", () => {
  const held = projectGuide(project({ status: "on_hold" }), ctx);
  assert.equal(held.title, "On hold");
  assert.deepEqual(held.actions, [{ act: "in_progress", label: "Resume", kind: "primary" }, { act: "cancelled", label: "Cancel project", kind: "quiet" }]);
  const done = projectGuide(project({ status: "done", due_on: "2026-11-14" }), ctx);
  assert.equal(done.title, "Done");
  assert.deepEqual(done.actions, [{ act: "in_progress", label: "Reopen", kind: "quiet" }]);
  const cancelled = projectGuide(project({ status: "cancelled" }), ctx);
  assert.equal(cancelled.title, "Cancelled");
  assert.deepEqual(cancelled.actions, [{ act: "potential", label: "Reopen", kind: "primary" }]);
});

test("every status has a step, and every button that isn't a link moves to a real status or to the due date", () => {
  // House rule: no dashes as punctuation in what the page says.
  const dash = new RegExp(`[${String.fromCharCode(0x2013, 0x2014)}]| - `);
  for (const [status, due_on] of PROJECT_STATUSES.flatMap((st) => [[st, "2026-12-20"], [st, "2026-12-01"], [st, null]] as const)) {
    const g = projectGuide(project({ status, due_on }), ctx);
    assert.ok(g.title && g.say && g.actions.length, status);
    for (const a of g.actions) {
      if (a.href) assert.equal(a.act, "link");
      else assert.ok(a.act === "due" || ((PROJECT_STATUSES as readonly string[]).includes(a.act) && a.act !== status), `${status}: ${a.act}`);
    }
    assert.ok(g.actions.filter((a) => a.kind === "primary").length <= 1, status);
    assert.equal(new Set(labels(g)).size, g.actions.length, status);
    assert.doesNotMatch(`${g.title} ${g.say} ${labels(g).join(" ")}`, dash, status);
  }
  assert.equal(main(projectGuide(project({ status: "on_hold" }), ctx)), "Resume");
});

test("the summary says what is in progress, its worth, and what is due next", () => {
  const totals = new Map([["a", { once: 5500, monthly: 0, n: 2 }], ["b", { once: 1000, monthly: 150, n: 2 }]]);
  assert.equal(projectsSummary([], totals, TODAY), "Work you are pitching or doing for a client or a lead.");
  assert.equal(projectsSummary([project({ id: "x" })], totals, TODAY), "Nothing in progress");
  const a = project({ id: "a", name: "Risk analysis", status: "in_progress", due_on: "2026-12-23" });
  const b = project({ id: "b", name: "Wi-Fi refresh", status: "in_progress", due_on: "2026-12-11" });
  assert.equal(projectsSummary([a, project({ id: "x", status: "proposed", due_on: "2026-12-15" })], totals, TODAY), "1 in progress worth $5,500 · Risk analysis is due in 9 days");
  assert.equal(projectsSummary([a, b], totals, TODAY), "2 in progress worth $6,500 + $150/mo · Wi-Fi refresh is overdue by 3 days");
  assert.equal(projectsSummary([a, b, project({ id: "c", status: "in_progress", due_on: "2026-12-01" })], totals, TODAY), "3 in progress worth $6,500 + $150/mo · 2 overdue");
  assert.equal(projectsSummary([project({ id: "n", status: "in_progress" })], totals, TODAY), "1 in progress");
});
