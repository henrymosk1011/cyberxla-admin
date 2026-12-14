// The clients workspace in one place: the three places a client sits (Active,
// Paused, Former), the one thing that is waiting on you for a client, said
// short for the list and in full for the open record's next step.
import { money } from "./format.ts";
import { quoteNo, statusLabel } from "./quotes.ts";
import type { Guide, GuideAction, Stage } from "./pipeline.ts";
import type { Client, ClientStatus, Project, ProposalRow } from "./types.ts";

/** Where a client sits. Not a journey: Former is the way out, quieter at the end. */
export const CLIENT_STAGES: Stage<ClientStatus>[] = [
  { key: "active", label: "Active", hint: "The clients you look after now. A note under the price means something is waiting.", empty: "No active clients. Add one, or convert a won lead from its page." },
  { key: "paused", label: "Paused", hint: "On hold. Left out of your monthly recurring until you resume them.", empty: "Nobody is paused." },
  { key: "former", label: "Former", hint: "No longer clients. Their history is kept and no report goes out.", empty: "No former clients.", closed: true },
];
export const CLIENT_LABEL: Record<ClientStatus, string> = { active: "Active", paused: "Paused", former: "Former" };

export const clientName = (c: Pick<Client, "company" | "contact_name">) => c.company || c.contact_name || "Unnamed client";

/** What the next step is decided from. Projects and quotes may be everyone's: only this client's are read. */
export type ClientContext = {
  /** How many priced services the client has. */
  services: number;
  projects: Project[];
  proposals: ProposalRow[];
  /** Today as YYYY-MM-DD, local time. */
  today: string;
  /** You said this client doesn't get patch reports, so stop suggesting them. */
  noReports?: boolean;
};

/** The one thing waiting on you for an active client, most pressing first. Null when nothing is. */
export type ClientNeed =
  | { kind: "changes"; quote: ProposalRow }
  | { kind: "draft"; quote: ProposalRow }
  | { kind: "quote"; quote: ProposalRow }
  | { kind: "services" }
  | { kind: "reports"; ready: boolean }
  | { kind: "project"; project: Project; days: number | null; more: number; running: number };

/** A project with a date this close (or past it) counts as due soon. */
export const DUE_SOON_DAYS = 14;

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const parts = (ymd: string) => ymd.slice(0, 10).split("-").map(Number) as [number, number, number];
/** Whole days from one YYYY-MM-DD to another. */
export function daysBetween(from: string, to: string): number {
  const [fy, fm, fd] = parts(from), [ty, tm, td] = parts(to);
  return Math.round((Date.UTC(ty, tm - 1, td) - Date.UTC(fy, fm - 1, fd)) / 86400000);
}
/** "Dec 23", with the year when it isn't this one. */
export function dayLabel(ymd: string, today: string): string {
  const [y, m, d] = parts(ymd);
  return `${MONTHS[m - 1]} ${d}${y === parts(today)[0] ? "" : `, ${y}`}`;
}

/** Reports can only be switched on once there is a group to read and someone to send to. */
export const reportsReady = (c: Pick<Client, "action1_group" | "report_recipients">) => !!c.action1_group && (c.report_recipients ?? []).length > 0;

export function clientNeed(c: Client, ctx: ClientContext): ClientNeed | null {
  if (c.status !== "active") return null;
  const quotes = ctx.proposals.filter((p) => p.client_id === c.id && !p.archived_at).sort((a, b) => b.number - a.number);
  const changes = quotes.find((p) => p.status === "changes_requested");
  if (changes) return { kind: "changes", quote: changes };
  if (!ctx.services) return { kind: "services" };
  if (!c.reports_enabled && !ctx.noReports) return { kind: "reports", ready: reportsReady(c) };
  const draft = quotes.find((p) => p.status === "draft");
  if (draft) return { kind: "draft", quote: draft };
  const out = quotes.find((p) => p.status === "sent" || p.status === "viewed" || p.status === "scheduled");
  if (out) return { kind: "quote", quote: out };

  const mine = ctx.projects.filter((p) => p.client_id === c.id);
  const days = (p: Project) => (p.due_on ? daysBetween(ctx.today, p.due_on) : null);
  const waiting = mine
    .filter((p) => p.status === "in_progress" || ((p.status === "potential" || p.status === "proposed") && p.due_on !== null && days(p)! <= DUE_SOON_DAYS))
    .sort((a, b) => (a.due_on ?? "9999").localeCompare(b.due_on ?? "9999") || b.updated_at.localeCompare(a.updated_at));
  const first = waiting[0];
  if (first) return { kind: "project", project: first, days: days(first), more: waiting.length - 1, running: mine.filter((p) => p.status === "in_progress").length };
  return null;
}

const soon = (days: number | null): days is number => days !== null && days <= DUE_SOON_DAYS;

/** The need in a few words, for the client's row in the list. Empty when nothing is waiting. */
export function clientNote(c: Client, ctx: ClientContext): string {
  const n = clientNeed(c, ctx);
  if (!n) return "";
  if (n.kind === "services") return "No services yet";
  if (n.kind === "reports") return "Reports off";
  if (n.kind === "changes") return `${quoteNo(n.quote)} needs changes`;
  if (n.kind === "draft") return `${quoteNo(n.quote)} is a draft`;
  if (n.kind === "quote") return n.quote.status === "scheduled" ? `${quoteNo(n.quote)} scheduled` : `${quoteNo(n.quote)} is out`;
  if (soon(n.days)) return n.days < 0 ? "Project overdue" : n.days === 0 ? "Project due today" : `Project due ${dayLabel(n.project.due_on!, ctx.today)}`;
  return `${n.running} ${n.running === 1 ? "project" : "projects"} in progress`;
}

/** The next step for a client. */
export function clientGuide(c: Client, ctx: ClientContext): Guide {
  if (c.status === "former") return { title: "Former client", say: "Their history is kept. They are left out of your numbers and no report goes out.", actions: [{ act: "reactivate", label: "Reactivate", kind: "primary" }] };
  if (c.status === "paused") {
    const resume: GuideAction = { act: "resume", label: "Resume", kind: "primary" };
    return c.reports_enabled
      ? { title: "Paused, but their patch reports still go out", say: "A paused client is left out of your monthly recurring. Reports keep sending until you turn them off.", actions: [resume, { act: "stopreports", label: "Turn off reports" }] }
      : { title: "Paused. Nothing is billed or sent", say: "Their services stay on file but are left out of your monthly recurring, and no patch report goes out.", actions: [resume] };
  }

  const n = clientNeed(c, ctx);
  if (!n) {
    return {
      title: "All set",
      say: c.reports_enabled ? "Their services are on file and their patch reports go out on their own. Nothing is waiting on you." : "Their services are on file. Nothing is waiting on you.",
      actions: [{ act: "link", label: "New quote", href: `#/quotes?new=client:${c.id}` }, { act: "project", label: "Add a project" }],
    };
  }
  if (n.kind === "changes") return { title: `They asked for changes to ${quoteNo(n.quote)}`, say: "Read what they asked for, revise the quote, and send it again.", actions: [{ act: "link", label: "Revise quote", href: `#/quotes/${n.quote.id}`, kind: "primary" }] };
  if (n.kind === "services") return { title: "Add what they pay for", say: "List their services and prices, so their monthly total and your recurring numbers are right.", actions: [{ act: "services", label: "Add a service", kind: "primary" }] };
  if (n.kind === "reports") {
    return {
      title: "Turn on their patch reports",
      say: n.ready ? "Their Action1 group and recipients are saved, but sending is switched off." : "Add their Action1 group and who gets the report. The weekly and monthly reports then go out on their own.",
      actions: [{ act: "reports", label: n.ready ? "Turn on reports" : "Set up reports", kind: "primary" }, { act: "noreports", label: "They don't get reports", kind: "quiet" }],
    };
  }
  if (n.kind === "draft") return { title: `Finish quote ${quoteNo(n.quote)}`, say: "The draft is saved. Finish it and send it.", actions: [{ act: "link", label: "Finish quote", href: `#/quotes/${n.quote.id}`, kind: "primary" }] };
  if (n.kind === "quote") {
    return n.quote.status === "scheduled"
      ? { title: `Quote ${quoteNo(n.quote)} is scheduled`, say: "It goes out on its own at the time you set.", actions: [{ act: "link", label: "Open quote", href: `#/quotes/${n.quote.id}`, kind: "primary" }] }
      : { title: `Quote ${quoteNo(n.quote)} is out`, say: `${statusLabel(n.quote)}. Waiting on their answer.`, actions: [{ act: "link", label: "Open quote", href: `#/quotes/${n.quote.id}`, kind: "primary" }] };
  }
  const p = n.project;
  const day = p.due_on ? dayLabel(p.due_on, ctx.today) : "";
  const title = !soon(n.days) ? "Project in progress" : n.days < 0 ? `Project overdue since ${day}` : n.days === 0 ? "Project due today" : `Project due ${day}`;
  const state = p.status === "in_progress" ? "is in progress" : "has not started";
  const rest = n.more ? ` ${n.more} more ${n.more === 1 ? "project is" : "projects are"} open below.` : "";
  return {
    title,
    say: `${p.name} ${state}${!soon(n.days) && day ? `, due ${day}` : ""}.${rest}`,
    actions: [{ act: "link", label: "Open project", href: `#/projects/${p.id}`, kind: "primary" }],
  };
}

/** The line under the page title: how many are active, and what they are worth. */
export function clientsSummary(clients: Client[], monthly: (id: string) => number): string {
  if (!clients.length) return "";
  const active = clients.filter((c) => c.status === "active");
  if (!active.length) return "No active clients";
  const mrr = active.reduce((s, c) => s + monthly(c.id), 0);
  return [`${active.length} active`, ...(mrr ? [`${money(mrr)}/mo recurring`, `${money(mrr * 12)}/yr`] : [])].join(" · ");
}
