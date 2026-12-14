import test from "node:test";
import assert from "node:assert/strict";
import { CLIENT_STAGES, clientGuide, clientNeed, clientNote, clientsSummary, dayLabel, daysBetween, reportsReady, type ClientContext } from "./clientsFlow.ts";
import type { Client, Project, ProposalRow } from "./types.ts";

const TODAY = "2026-12-14";
const client = (o: Partial<Client> = {}): Client => ({
  id: "c1", created_at: "2026-01-01", updated_at: "2026-01-01", company: "Harbor Dental", contact_name: "Sam Lee", email: "sam@harbor.example", phone: null, address: null,
  status: "active", started_on: "2026-01-01", workstations: 8, servers: 1, notes: null, lead_id: null,
  action1_group: "Harbor", report_recipients: ["sam@harbor.example"], report_cc: [], reports_enabled: true, report_exclude: [], unifi_console: null, ...o,
});
const quote = (o: Partial<ProposalRow> = {}): ProposalRow => ({ id: "q1", number: 1002, lead_id: null, client_id: "c1", status: "sent", archived_at: null, link_only: false, ...o } as ProposalRow);
const project = (o: Partial<Project> = {}): Project => ({ id: "p1", created_at: "2026-11-01", updated_at: "2026-11-01", lead_id: null, client_id: "c1", name: "Office network refresh", status: "in_progress", due_on: null, notes: null, ...o });
const ctx = (o: Partial<ClientContext> = {}): ClientContext => ({ services: 2, projects: [], proposals: [], today: TODAY, ...o });

const main = (g: { actions: { label: string; kind?: string }[] }) => g.actions.find((a) => a.kind === "primary")?.label;

test("the stages are Active and Paused, with Former as the way out", () => {
  assert.deepEqual(CLIENT_STAGES.map((s) => s.key), ["active", "paused", "former"]);
  assert.deepEqual(CLIENT_STAGES.filter((s) => s.closed).map((s) => s.key), ["former"]);
});

test("an active client with nothing waiting is all set, with the two common actions", () => {
  const g = clientGuide(client(), ctx());
  assert.equal(g.title, "All set");
  assert.deepEqual(g.actions, [{ act: "link", label: "New quote", href: "#/quotes?new=client:c1" }, { act: "project", label: "Add a project" }]);
  assert.equal(clientNote(client(), ctx()), "");
});

test("no services comes before reports, quotes and projects", () => {
  const c = client({ reports_enabled: false });
  const all = ctx({ services: 0, proposals: [quote()], projects: [project()] });
  assert.equal(clientGuide(c, all).title, "Add what they pay for");
  assert.equal(main(clientGuide(c, all)), "Add a service");
  assert.equal(clientNote(c, all), "No services yet");
});

test("reports that are off come next, until you say the client doesn't get them", () => {
  const never = client({ reports_enabled: false, action1_group: null, report_recipients: [] });
  const g = clientGuide(never, ctx({ proposals: [quote()] }));
  assert.equal(g.title, "Turn on their patch reports");
  assert.deepEqual(g.actions.map((a) => a.label), ["Set up reports", "They don't get reports"]);
  assert.equal(g.actions[1]!.kind, "quiet");
  assert.equal(clientNote(never, ctx()), "Reports off");

  const ready = client({ reports_enabled: false });
  assert.equal(reportsReady(ready), true);
  assert.equal(main(clientGuide(ready, ctx())), "Turn on reports");

  assert.equal(clientGuide(never, ctx({ noReports: true })).title, "All set");
  assert.equal(clientNote(never, ctx({ noReports: true })), "");
  assert.equal(clientGuide(never, ctx({ noReports: true, proposals: [quote()] })).title, "Quote Q1002 is out");
});

test("a quote follows its status, and changes asked for come before everything", () => {
  assert.equal(clientGuide(client(), ctx({ proposals: [quote({ status: "viewed" })] })).title, "Quote Q1002 is out");
  assert.deepEqual(clientGuide(client(), ctx({ proposals: [quote()] })).actions, [{ act: "link", label: "Open quote", href: "#/quotes/q1", kind: "primary" }]);
  assert.equal(clientNote(client(), ctx({ proposals: [quote()] })), "Q1002 is out");
  assert.equal(clientGuide(client(), ctx({ proposals: [quote({ status: "scheduled" })] })).title, "Quote Q1002 is scheduled");
  assert.equal(main(clientGuide(client(), ctx({ proposals: [quote({ status: "draft" })] }))), "Finish quote");
  assert.equal(clientNote(client(), ctx({ proposals: [quote({ status: "draft" })] })), "Q1002 is a draft");

  const asked = ctx({ services: 0, proposals: [quote({ status: "changes_requested" }), quote({ id: "q2", number: 1005 })] });
  assert.equal(clientGuide(client({ reports_enabled: false }), asked).title, "They asked for changes to Q1002");
  assert.equal(main(clientGuide(client(), asked)), "Revise quote");
  assert.equal(clientNote(client(), asked), "Q1002 needs changes");
});

test("quotes that are archived, finished, or someone else's don't count", () => {
  const others = [quote({ archived_at: "2026-12-01" }), quote({ id: "q2", status: "accepted" }), quote({ id: "q3", status: "declined" }), quote({ id: "q4", client_id: "c9" }), quote({ id: "q5", client_id: null, lead_id: "l1" })];
  assert.equal(clientGuide(client(), ctx({ proposals: others })).title, "All set");
});

test("a project in progress or due soon is next, the nearest date first", () => {
  const running = clientGuide(client(), ctx({ projects: [project()] }));
  assert.equal(running.title, "Project in progress");
  assert.equal(running.say, "Office network refresh is in progress.");
  assert.deepEqual(running.actions, [{ act: "link", label: "Open project", href: "#/projects/p1", kind: "primary" }]);
  assert.equal(clientNote(client(), ctx({ projects: [project()] })), "1 project in progress");
  assert.equal(clientNote(client(), ctx({ projects: [project(), project({ id: "p2" })] })), "2 projects in progress");

  const due = ctx({ projects: [project({ due_on: "2026-12-23" }), project({ id: "p2", name: "Later", due_on: "2027-02-01" })] });
  assert.equal(clientGuide(client(), due).title, "Project due Dec 23");
  assert.equal(clientGuide(client(), due).say, "Office network refresh is in progress. 1 more project is open below.");
  assert.equal(clientNote(client(), due), "Project due Dec 23");

  assert.equal(clientGuide(client(), ctx({ projects: [project({ due_on: "2026-12-02" })] })).title, "Project overdue since Dec 2");
  assert.equal(clientNote(client(), ctx({ projects: [project({ due_on: "2026-12-02" })] })), "Project overdue");
  assert.equal(clientGuide(client(), ctx({ projects: [project({ due_on: TODAY })] })).title, "Project due today");
  assert.equal(clientGuide(client(), ctx({ projects: [project({ due_on: "2027-03-03" })] })).say, "Office network refresh is in progress, due Mar 3, 2027.");

  // Not started, but due inside two weeks.
  const planned = clientGuide(client(), ctx({ projects: [project({ status: "proposed", due_on: "2026-12-20" })] }));
  assert.equal(planned.title, "Project due Dec 20");
  assert.equal(planned.say, "Office network refresh has not started.");
});

test("projects that are far off, on hold, finished, or someone else's don't count", () => {
  const quiet = [
    project({ status: "potential", due_on: "2027-06-01" }), project({ id: "p2", status: "potential" }), project({ id: "p3", status: "on_hold", due_on: "2026-12-15" }),
    project({ id: "p4", status: "done", due_on: "2026-12-01" }), project({ id: "p5", status: "cancelled" }), project({ id: "p6", client_id: "c9" }), project({ id: "p7", client_id: null, lead_id: "l1" }),
  ];
  assert.equal(clientNeed(client(), ctx({ projects: quiet })), null);
});

test("a paused client says whether anything still goes out, and resumes in one step", () => {
  const off = clientGuide(client({ status: "paused", reports_enabled: false }), ctx({ services: 0, proposals: [quote()] }));
  assert.equal(off.title, "Paused. Nothing is billed or sent");
  assert.deepEqual(off.actions, [{ act: "resume", label: "Resume", kind: "primary" }]);
  const on = clientGuide(client({ status: "paused" }), ctx());
  assert.equal(on.title, "Paused, but their patch reports still go out");
  assert.deepEqual(on.actions.map((a) => a.act), ["resume", "stopreports"]);
  assert.equal(clientNote(client({ status: "paused", reports_enabled: false }), ctx({ services: 0 })), "");
});

test("a former client can be reactivated", () => {
  const g = clientGuide(client({ status: "former" }), ctx({ services: 0 }));
  assert.equal(g.title, "Former client");
  assert.deepEqual(g.actions, [{ act: "reactivate", label: "Reactivate", kind: "primary" }]);
  assert.equal(clientNote(client({ status: "former" }), ctx({ services: 0 })), "");
});

test("the summary counts active clients and what they pay", () => {
  const list = [client(), client({ id: "c2" }), client({ id: "c3", status: "paused" })];
  const pay = (id: string) => ({ c1: 1200, c2: 800, c3: 5000 })[id] ?? 0;
  assert.equal(clientsSummary(list, pay), "2 active · $2,000/mo recurring · $24,000/yr");
  assert.equal(clientsSummary(list, () => 0), "2 active");
  assert.equal(clientsSummary([client({ status: "former" })], pay), "No active clients");
  assert.equal(clientsSummary([], pay), "");
});

test("dates are counted and written in local days", () => {
  assert.equal(daysBetween("2026-12-14", "2026-12-23"), 9);
  assert.equal(daysBetween("2026-12-14", "2026-12-02"), -12);
  assert.equal(daysBetween("2026-12-31", "2027-01-01"), 1);
  assert.equal(dayLabel("2026-12-23", TODAY), "Dec 23");
  assert.equal(dayLabel("2027-01-05", TODAY), "Jan 5, 2027");
});
