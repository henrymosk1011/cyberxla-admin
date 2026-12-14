// The pipeline in one place: the order a prospect and a lead move through,
// what each step is called on screen, the one next step a record is waiting
// on, and the list of things that need you today (the Home page).
import { quoteNo, statusLabel } from "./quotes.ts";
import type { AuditRow, Client, Lead, LeadStatus, Prospect, ProspectStatus, ProposalRow } from "./types.ts";

/** A group in a pipeline list. Finished groups start folded. */
export type Group<K extends string> = { key: K; label: string; hint: string; folded: boolean };

export const LEAD_GROUPS: Group<LeadStatus | "archived">[] = [
  { key: "new", label: "New", hint: "Reach out", folded: false },
  { key: "contacted", label: "Contacted", hint: "Send a quote", folded: false },
  { key: "proposal", label: "Quote sent", hint: "Waiting on them", folded: false },
  { key: "won", label: "Won", hint: "", folded: true },
  { key: "lost", label: "Lost", hint: "", folded: true },
  { key: "archived", label: "Archived", hint: "", folded: true },
];

/** A lead's stage in words. "Proposal" in the database is a quote that went out. */
export const LEAD_LABEL: Record<LeadStatus, string> = { new: "New", contacted: "Contacted", proposal: "Quote sent", won: "Won", lost: "Lost" };

export const PROSPECT_GROUPS: Group<ProspectStatus | "archived">[] = [
  { key: "responded", label: "Replied", hint: "Turn into a lead", folded: false },
  { key: "audited", label: "Ready to send", hint: "Review the audit and send it", folded: false },
  { key: "new", label: "To scan", hint: "Run the free external audit", folded: false },
  { key: "auditing", label: "Scanning", hint: "Grades fill in as each finishes", folded: false },
  { key: "contacted", label: "Awaiting reply", hint: "Audit sent", folded: false },
  { key: "converted", label: "Converted to leads", hint: "", folded: true },
  { key: "declined", label: "Not interested", hint: "", folded: true },
  { key: "archived", label: "Archived", hint: "", folded: true },
];

/** A prospect's step in words: what it is waiting on, not a database word. */
export const PROSPECT_LABEL: Record<ProspectStatus, string> = {
  new: "To scan", auditing: "Scanning", audited: "Ready to send", contacted: "Awaiting reply",
  responded: "Replied", converted: "Converted", declined: "Not interested",
};

/** The stages a lead walks through, in order (Lost is a way out, not a step). */
export const LEAD_STEPS: readonly LeadStatus[] = ["new", "contacted", "proposal", "won"];
/** The steps a prospect walks through, in order. */
export const PROSPECT_STEPS: readonly ProspectStatus[] = ["new", "auditing", "audited", "contacted", "responded", "converted"];

const OPEN_QUOTE = ["sent", "viewed", "changes_requested", "scheduled"];

/** The quote that matters most for a lead right now: an open one, else a draft, else the newest. */
export function leadQuote(leadId: string, proposals: ProposalRow[]): ProposalRow | null {
  const mine = proposals.filter((p) => p.lead_id === leadId && !p.archived_at).sort((a, b) => b.number - a.number);
  return mine.find((p) => OPEN_QUOTE.includes(p.status)) ?? mine.find((p) => p.status === "draft") ?? mine[0] ?? null;
}

export type LeadStep =
  | { act: "contacted" | "convert" | "reopen" | "restore"; label: string }
  | { act: "link"; label: string; href: string };

/** The one next step for a lead. */
export function leadNext(l: Lead, ctx: { clients: Client[]; proposals: ProposalRow[] }): LeadStep {
  if (l.archived_at) return { act: "restore", label: "Restore" };
  if (l.status === "lost") return { act: "reopen", label: "Reopen" };
  if (l.status === "won") {
    const c = ctx.clients.find((x) => x.lead_id === l.id);
    return c ? { act: "link", label: "View client", href: `#/clients/${c.id}` } : { act: "convert", label: "Convert to client" };
  }
  const q = leadQuote(l.id, ctx.proposals);
  if (q && q.status === "draft") return { act: "link", label: `Finish ${quoteNo(q)}`, href: `#/quotes/${q.id}` };
  if (q && OPEN_QUOTE.includes(q.status)) return { act: "link", label: `${quoteNo(q)} · ${statusLabel(q)}`, href: `#/quotes/${q.id}` };
  if (l.status === "new") return { act: "contacted", label: "Mark contacted" };
  return { act: "link", label: "Create quote", href: `#/quotes?new=lead:${l.id}` };
}

/** The newest audit of each prospect, and how many it has. */
export function latestAudits(audits: AuditRow[]): { latest: Map<string, AuditRow>; count: Map<string, number> } {
  const latest = new Map<string, AuditRow>(), count = new Map<string, number>();
  for (const a of [...audits].sort((x, y) => x.created_at.localeCompare(y.created_at))) {
    latest.set(a.prospect_id, a);
    count.set(a.prospect_id, (count.get(a.prospect_id) ?? 0) + 1);
  }
  return { latest, count };
}

export type ProspectStep =
  | { act: "scan" | "replied" | "convert" | "reopen" | "restore"; label: string }
  | { act: "link"; label: string; href: string }
  | { act: "wait"; label: string };

/** The one next step for a prospect. */
export function prospectNext(p: Prospect, audit: AuditRow | undefined): ProspectStep {
  const page = `#/prospects/${p.id}`;
  if (p.archived_at) return { act: "restore", label: "Restore" };
  if (p.status === "converted") return p.lead_id ? { act: "link", label: "View lead", href: `#/leads/${p.lead_id}` } : { act: "link", label: "Open", href: page };
  if (p.status === "declined") return { act: "reopen", label: "Reopen" };
  if (p.status === "responded") return p.email ? { act: "convert", label: "Convert to lead" } : { act: "link", label: "Add email to convert", href: page };
  if (p.status === "contacted") return { act: "replied", label: "Mark replied" };
  if (audit && (audit.scan_status === "queued" || audit.scan_status === "running")) return { act: "wait", label: "Scanning" };
  if (p.status === "audited" && audit?.scan_status === "done") return { act: "link", label: "Review and send", href: page };
  if (!p.website) return { act: "link", label: "Add website", href: page };
  return { act: "scan", label: audit?.scan_status === "failed" ? "Scan again" : "Scan" };
}

/** Where a prospect goes when it is reopened: back to wherever its audit left it. */
export const reopenedStatus = (audit: AuditRow | undefined): ProspectStatus =>
  audit?.delivery === "sent" ? "contacted" : audit?.scan_status === "done" ? "audited" : "new";

export type Attention = { key: string; title: string; detail: string; href: string; count: number; action: string };

const names = (xs: string[]) => (xs.length <= 2 ? xs.join(" and ") : `${xs.slice(0, 2).join(", ")} and ${xs.length - 2} more`);

/** What is waiting on you, most urgent first. Empty when you are caught up. */
export function attention(d: { leads: Lead[]; clients: Client[]; proposals: ProposalRow[]; prospects: Prospect[]; audits: AuditRow[] }): Attention[] {
  const out: Attention[] = [];
  const leads = d.leads.filter((l) => !l.archived_at);
  const quotes = d.proposals.filter((p) => !p.archived_at);
  const prospects = d.prospects.filter((p) => !p.archived_at);
  const owner = (p: ProposalRow) => {
    const c = d.clients.find((x) => x.id === p.client_id), l = d.leads.find((x) => x.id === p.lead_id);
    return c?.company || c?.contact_name || l?.company || l?.name || quoteNo(p);
  };
  const one = <T,>(list: T[], href: (x: T) => string, all: string) => (list.length === 1 ? href(list[0]!) : all);

  const changes = quotes.filter((p) => p.status === "changes_requested");
  if (changes.length) out.push({ key: "changes", count: changes.length, title: changes.length === 1 ? "A client asked for changes to a quote" : `${changes.length} quotes have changes requested`, detail: names(changes.map(owner)), href: one(changes, (p) => `#/quotes/${p.id}`, "#/quotes"), action: "Revise" });

  const fresh = leads.filter((l) => l.status === "new");
  if (fresh.length) out.push({ key: "new-leads", count: fresh.length, title: fresh.length === 1 ? "1 new lead to contact" : `${fresh.length} new leads to contact`, detail: names(fresh.map((l) => l.company || l.name)), href: one(fresh, (l) => `#/leads/${l.id}`, "#/leads"), action: "Reach out" });

  const replied = prospects.filter((p) => p.status === "responded");
  if (replied.length) out.push({ key: "replied", count: replied.length, title: replied.length === 1 ? "A prospect replied" : `${replied.length} prospects replied`, detail: names(replied.map((p) => p.business_name)), href: one(replied, (p) => `#/prospects/${p.id}`, "#/prospects"), action: "Convert to lead" });

  const drafts = quotes.filter((p) => p.status === "draft");
  if (drafts.length) out.push({ key: "drafts", count: drafts.length, title: drafts.length === 1 ? "1 quote is still a draft" : `${drafts.length} quotes are still drafts`, detail: names(drafts.map(owner)), href: one(drafts, (p) => `#/quotes/${p.id}`, "#/quotes"), action: "Finish and send" });

  const noQuote = leads.filter((l) => l.status === "contacted" && !quotes.some((p) => p.lead_id === l.id));
  if (noQuote.length) out.push({ key: "to-quote", count: noQuote.length, title: noQuote.length === 1 ? "1 contacted lead has no quote yet" : `${noQuote.length} contacted leads have no quote yet`, detail: names(noQuote.map((l) => l.company || l.name)), href: one(noQuote, (l) => `#/leads/${l.id}`, "#/leads"), action: "Create quote" });

  const ready = prospects.filter((p) => p.status === "audited");
  if (ready.length) out.push({ key: "ready", count: ready.length, title: ready.length === 1 ? "1 audit is ready to send" : `${ready.length} audits are ready to send`, detail: names(ready.map((p) => p.business_name)), href: one(ready, (p) => `#/prospects/${p.id}`, "#/prospects"), action: "Review and send" });

  const won = leads.filter((l) => l.status === "won" && !d.clients.some((c) => c.lead_id === l.id));
  if (won.length) out.push({ key: "won", count: won.length, title: won.length === 1 ? "1 won lead is not a client yet" : `${won.length} won leads are not clients yet`, detail: names(won.map((l) => l.company || l.name)), href: one(won, (l) => `#/leads/${l.id}`, "#/leads"), action: "Convert to client" });

  const { latest } = latestAudits(d.audits);
  const failed = prospects.filter((p) => latest.get(p.id)?.scan_status === "failed" && ["new", "auditing"].includes(p.status));
  if (failed.length) out.push({ key: "failed", count: failed.length, title: failed.length === 1 ? "1 scan failed" : `${failed.length} scans failed`, detail: names(failed.map((p) => p.business_name)), href: one(failed, (p) => `#/prospects/${p.id}`, "#/prospects"), action: "Scan again" });

  return out;
}

/** A typed web address: "example.com", "https://example.com/page". Not an email, not a sentence. */
export function looksLikeSite(text: string): string | null {
  const t = text.trim();
  if (!t || /\s/.test(t) || t.includes("@")) return null;
  const m = t.match(/^(?:https?:\/\/)?((?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,})(?:[/:?#].*)?$/i);
  return m ? m[1]!.replace(/^www\./i, "").toLowerCase() : null;
}
