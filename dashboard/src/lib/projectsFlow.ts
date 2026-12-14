// Projects in one place: the stages a project moves through, what its due
// date means today in plain words, the next step a project is waiting on, and
// the one line that sums up the work under way.
import { valueLabel } from "./lines.ts";
import type { Guide, GuideAction, Stage } from "./pipeline.ts";
import type { Project, ProjectStatus } from "./types.ts";

/** The stages of a project, in the order it moves through them. Cancelled is the way out. */
export const PROJECT_STAGES: Stage<ProjectStatus>[] = [
  { key: "potential", label: "Potential", hint: "Work you could pitch. Price each one and send a quote.", empty: "No potential projects. Start one with New project." },
  { key: "proposed", label: "Proposed", hint: "Waiting for a yes. Start the work when they agree.", empty: "Nothing is waiting for a yes." },
  { key: "in_progress", label: "In progress", hint: "Work under way. Mark each one done when it is finished.", empty: "No work is under way." },
  { key: "on_hold", label: "On hold", hint: "Paused. Resume one when it can move again.", empty: "Nothing is on hold." },
  { key: "done", label: "Done", hint: "Finished work. Reopen one if something comes back.", empty: "Nothing is finished yet." },
  { key: "cancelled", label: "Cancelled", hint: "Called off. Reopen one if it comes back.", empty: "Nothing was cancelled.", closed: true },
];

/** A project's stage in words. */
export const PROJECT_LABEL = Object.fromEntries(PROJECT_STAGES.map((s) => [s.key, s.label])) as Record<ProjectStatus, string>;

const FINISHED: ProjectStatus[] = ["done", "cancelled"];
/** Still on the table: anything not done and not cancelled. */
export const isOpen = (p: Pick<Project, "status">) => !FINISHED.includes(p.status);

/** The stage the page opens on: the work under way, else the first stage with anything in it. */
export function startStage(counts: Record<ProjectStatus, number>): ProjectStatus {
  if (counts.in_progress) return "in_progress";
  return PROJECT_STAGES.find((s) => counts[s.key])?.key ?? "potential";
}

const utc = (day: string) => {
  const [y, m, d] = day.split("-").map(Number);
  return Date.UTC(y!, m! - 1, d!);
};
/** Whole days from today to a day (both YYYY-MM-DD). Negative when the day has passed. */
export const daysUntil = (day: string, today: string) => Math.round((utc(day) - utc(today)) / 86400000);

const dayFmt = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
const dayYearFmt = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
/** "Dec 23", with the year when it is not this year. */
export const dayLabel = (day: string, today: string) => (day.slice(0, 4) === today.slice(0, 4) ? dayFmt : dayYearFmt).format(utc(day));

const days = (n: number) => `${n} ${n === 1 ? "day" : "days"}`;
/** Within this many days a due date counts as close. */
export const SOON_DAYS = 14;

/** What a due date means today. The words carry it; the tone only colors them. */
export type Due = { text: string; tone: "late" | "soon" | "" };
export function dueCue(p: Pick<Project, "status" | "due_on">, today: string): Due {
  if (!p.due_on) return { text: "No due date", tone: "" };
  if (!isOpen(p)) return { text: `Was due ${dayLabel(p.due_on, today)}`, tone: "" };
  const d = daysUntil(p.due_on, today);
  if (d < 0) return { text: `Overdue by ${days(-d)}`, tone: "late" };
  if (d === 0) return { text: "Due today", tone: "soon" };
  if (d === 1) return { text: "Due tomorrow", tone: "soon" };
  if (d <= SOON_DAYS) return { text: `Due in ${days(d)}`, tone: "soon" };
  return { text: `Due ${dayLabel(p.due_on, today)}`, tone: "" };
}

/** Who a project is for, as the Quotes page takes it: "client:<id>" or "lead:<id>". */
const ownerOf = (p: Pick<Project, "client_id" | "lead_id">) => (p.client_id ? `client:${p.client_id}` : p.lead_id ? `lead:${p.lead_id}` : "");

/**
 * The next step for a project. A button whose act is a status moves the
 * project there; "due" takes you to the due date; "link" buttons carry their
 * own address.
 */
export function projectGuide(p: Project, ctx: { today: string; priced: boolean; quote?: { id: string; number: number } | null }): Guide {
  const move = (to: ProjectStatus, label: string, kind?: GuideAction["kind"]): GuideAction => ({ act: to, label, ...(kind ? { kind } : {}) });
  const cancel = move("cancelled", "Cancel project", "quiet");
  const due = dueCue(p, ctx.today);
  const q = ctx.quote ?? null;

  if (p.status === "cancelled") return { title: "Cancelled", say: "Called off. Reopen it if it comes back, and it returns to Potential.", actions: [move("potential", "Reopen", "primary")] };
  if (p.status === "done") return { title: "Done", say: "The work is finished. Reopen it if something comes back, and it returns to In progress.", actions: [move("in_progress", "Reopen", "quiet")] };
  if (p.status === "on_hold") return { title: "On hold", say: `Nothing is expected until you resume it.${p.due_on ? ` ${due.text}.` : ""}`, actions: [move("in_progress", "Resume", "primary"), cancel] };

  if (p.status === "in_progress") {
    const done = move("done", "Mark done", "primary"), hold = move("on_hold", "Put on hold", "quiet");
    const actions = [done, hold];
    if (!p.due_on) return { title: "In progress", say: "Mark it done when the work is finished. Give it a due date to see when it is close.", actions: [done, { act: "due", label: "Set due date" }, hold] };
    if (due.tone === "late") return { title: due.text, say: `It was due ${dayLabel(p.due_on, ctx.today)}. Mark it done when the work is finished, or move the date.`, actions: [done, { act: "due", label: "Change due date" }, hold] };
    if (daysUntil(p.due_on, ctx.today) === 0) return { title: "Due today", say: "Mark it done when the work is finished.", actions };
    return { title: `In progress, due ${dayLabel(p.due_on, ctx.today)}`, say: `${due.tone === "soon" ? `${due.text}. ` : ""}Mark it done when the work is finished.`, actions };
  }

  if (p.status === "proposed") {
    const actions = [move("in_progress", "Start work", "primary")];
    if (q) actions.push({ act: "link", label: `Open quote Q${q.number}`, href: `#/quotes/${q.id}` });
    actions.push(cancel);
    return { title: "Waiting for a yes", say: `They have the price. Start work when they agree.${p.due_on ? ` ${due.text}.` : ""}`, actions };
  }

  // Potential: put a price in front of them.
  const proposed = move("proposed", "Mark proposed");
  const say = ctx.priced ? "Send them a quote for it, then mark it proposed so you know it is out." : "Add the services it would cover below, send them a quote, then mark it proposed.";
  if (q) return { title: "Propose it", say, actions: [{ act: "link", label: `Open quote Q${q.number}`, href: `#/quotes/${q.id}`, kind: "primary" }, proposed] };
  const owner = ownerOf(p);
  if (owner) return { title: "Propose it", say, actions: [{ act: "link", label: "Create quote", href: `#/quotes?new=${owner}`, kind: "primary" }, proposed] };
  return { title: "Propose it", say: "Tell them the price, then mark it proposed so you know it is out.", actions: [{ ...proposed, kind: "primary" }] };
}

/** The line under the page title: what is in progress and its worth, and what is due next. */
export function projectsSummary(projects: Project[], totals: Map<string, { once: number; monthly: number; n: number }>, today: string): string {
  if (!projects.length) return "Work you are pitching or doing for a client or a lead.";
  const working = projects.filter((p) => p.status === "in_progress");
  const worth = working.reduce((t, p) => {
    const x = totals.get(p.id);
    return { once: t.once + (x?.once ?? 0), monthly: t.monthly + (x?.monthly ?? 0), n: t.n + 1 };
  }, { once: 0, monthly: 0, n: 0 });
  const parts = [working.length ? `${working.length} in progress${worth.once || worth.monthly ? ` worth ${valueLabel(worth)}` : ""}` : "Nothing in progress"];
  const dated = working.filter((p) => p.due_on).sort((a, b) => a.due_on!.localeCompare(b.due_on!));
  const late = dated.filter((p) => p.due_on! < today);
  const next = dated[0];
  if (late.length > 1) parts.push(`${late.length} overdue`);
  else if (next) {
    const cue = dueCue(next, today).text;
    parts.push(`${next.name} is ${cue.charAt(0).toLowerCase()}${cue.slice(1)}`);
  }
  return parts.join(" · ");
}
