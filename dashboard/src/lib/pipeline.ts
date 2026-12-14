// The pipeline in one place: the stages a prospect and a lead move through,
// what each is called on screen, the next step a record is waiting on in
// plain words, and the list of things that need you today (the Home page).
import { quoteNo, statusLabel } from "./quotes.ts";
import type { AuditRow, Client, Lead, LeadStatus, Prospect, ProspectStatus, ProposalRow } from "./types.ts";

/** A stage in a pipeline. Closed stages (Lost, Archived) are ways out, shown quieter at the end. */
export type Stage<K extends string> = { key: K; label: string; hint: string; empty: string; closed?: boolean };

export type LeadStage = LeadStatus | "archived";
/** The stages of a lead, in the order it moves through them. */
export const LEAD_STAGES: Stage<LeadStage>[] = [
  { key: "new", label: "New", hint: "Reach out to each one, then mark them contacted.", empty: "No new leads. Quote requests from the website land here on their own." },
  { key: "contacted", label: "Contacted", hint: "You have talked. Send each one a quote.", empty: "Nobody is waiting on a quote." },
  { key: "proposal", label: "Quote sent", hint: "Waiting on their answer. Accepting a quote moves them to Won.", empty: "No quotes are out with leads right now." },
  { key: "won", label: "Won", hint: "They said yes. Make each one a client.", empty: "No won leads yet." },
  { key: "lost", label: "Lost", hint: "Reopen one if they come back.", empty: "No lost leads.", closed: true },
  { key: "archived", label: "Archived", hint: "Out of your pipeline and stats. Nothing is deleted.", empty: "Nothing is archived.", closed: true },
];
export const leadStage = (l: Lead): LeadStage => (l.archived_at ? "archived" : l.status);

/** A lead's stage in words. "Proposal" in the database is a quote that went out. */
export const LEAD_LABEL: Record<LeadStatus, string> = { new: "New", contacted: "Contacted", proposal: "Quote sent", won: "Won", lost: "Lost" };

export type ProspectStage = "new" | "audited" | "contacted" | "responded" | "converted" | "declined" | "archived";
/** The steps of a prospect, in order. A scan in progress still counts as To scan. */
export const PROSPECT_STAGES: Stage<ProspectStage>[] = [
  { key: "new", label: "To scan", hint: "Scan each website. It reads only what is public and takes about a minute.", empty: "Nothing to scan. Add a business or scan a website to start." },
  { key: "audited", label: "Ready to send", hint: "The audit is done. Review it and send them the report.", empty: "No audits are waiting to be sent." },
  { key: "contacted", label: "Awaiting reply", hint: "The report went out. Mark each one when they answer.", empty: "No reports are out right now." },
  { key: "responded", label: "Replied", hint: "They answered. Make each one a lead.", empty: "No replies waiting on you." },
  { key: "converted", label: "Became leads", hint: "These continue on the Leads page.", empty: "No prospect has become a lead yet." },
  { key: "declined", label: "Not interested", hint: "Reopen one if they change their mind.", empty: "Nobody has said no.", closed: true },
  { key: "archived", label: "Archived", hint: "Off your list. Nothing is deleted.", empty: "Nothing is archived.", closed: true },
];
export const prospectStage = (p: Prospect): ProspectStage => (p.archived_at ? "archived" : p.status === "auditing" ? "new" : p.status);

/** A prospect's step in words: what it is waiting on, not a database word. */
export const PROSPECT_LABEL: Record<ProspectStatus, string> = {
  new: "To scan", auditing: "Scanning", audited: "Ready to send", contacted: "Awaiting reply",
  responded: "Replied", converted: "Became a lead", declined: "Not interested",
};

const OPEN_QUOTE = ["sent", "viewed", "changes_requested", "scheduled"];

/** The quote that matters most for a lead right now: an open one, else a draft, else the newest. */
export function leadQuote(leadId: string, proposals: ProposalRow[]): ProposalRow | null {
  const mine = proposals.filter((p) => p.lead_id === leadId && !p.archived_at).sort((a, b) => b.number - a.number);
  return mine.find((p) => OPEN_QUOTE.includes(p.status)) ?? mine.find((p) => p.status === "draft") ?? mine[0] ?? null;
}

/** One button on a record's next step. With an href it is a link; otherwise the page runs act. */
export type GuideAction = { act: string; label: string; href?: string; kind?: "primary" | "quiet" };
/** What a record is waiting on, in plain words, and the buttons that move it on. */
export type Guide = { title: string; say: string; actions: GuideAction[]; working?: boolean };

const first = (name: string) => name.trim().split(/\s+/)[0] || "them";
const telHref = (p: string) => "tel:" + p.replace(/[^0-9+]/g, "");

/** The next step for a lead. */
export function leadGuide(l: Lead, ctx: { clients: Client[]; proposals: ProposalRow[] }): Guide {
  if (l.archived_at) return { title: "This lead is archived", say: "It is out of your pipeline and stats. Nothing was deleted.", actions: [{ act: "restore", label: "Restore", kind: "primary" }] };
  if (l.status === "lost") return { title: "Marked lost", say: "Reopen it if they come back.", actions: [{ act: "reopen", label: "Reopen", kind: "primary" }] };
  if (l.status === "won") {
    const c = ctx.clients.find((x) => x.lead_id === l.id);
    return c
      ? { title: "Won. They are a client now", say: "Their services, projects and reports are on the client's page.", actions: [{ act: "link", label: "Open client", href: `#/clients/${c.id}`, kind: "primary" }] }
      : { title: "Won. Make them a client", say: "Creates the client with their contact details and the services from their request. You can change anything after.", actions: [{ act: "convert", label: "Convert to client", kind: "primary" }] };
  }
  const q = leadQuote(l.id, ctx.proposals);
  const lost: GuideAction = { act: "lost", label: "Mark lost", kind: "quiet" };
  if (q?.status === "draft") return { title: `Finish quote ${quoteNo(q)}`, say: "The draft is saved. Finish it and send it. Sending moves this lead to Quote sent.", actions: [{ act: "link", label: "Finish quote", href: `#/quotes/${q.id}`, kind: "primary" }, lost] };
  if (q?.status === "changes_requested") return { title: `They asked for changes to ${quoteNo(q)}`, say: "Read what they asked for, revise the quote, and send it again.", actions: [{ act: "link", label: "Revise quote", href: `#/quotes/${q.id}`, kind: "primary" }, lost] };
  if (q && OPEN_QUOTE.includes(q.status)) return { title: `Waiting on their answer to ${quoteNo(q)}`, say: `${statusLabel(q)}. When they accept it online this lead moves to Won on its own.`, actions: [{ act: "link", label: "Open quote", href: `#/quotes/${q.id}`, kind: "primary" }, { act: "won", label: "Mark won" }, lost] };
  if (l.status === "new") {
    const actions: GuideAction[] = [{ act: "contacted", label: "Mark contacted", kind: "primary" }, { act: "link", label: "Email", href: `mailto:${l.email}` }];
    if (l.phone) actions.push({ act: "link", label: "Call", href: telHref(l.phone) });
    return { title: `Reach out to ${first(l.name)}`, say: "Email or call them, then mark them contacted so you know who is left.", actions };
  }
  return { title: "Send them a quote", say: "Build it from what they asked for. Sending it moves this lead to Quote sent.", actions: [{ act: "link", label: "Create quote", href: `#/quotes?new=lead:${l.id}`, kind: "primary" }, lost] };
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

/** The next step for a prospect. live says whether Send goes to the business or only to you. */
export function prospectGuide(p: Prospect, audit: AuditRow | undefined, live = false): Guide {
  const no: GuideAction = { act: "declined", label: "Not interested", kind: "quiet" };
  if (p.archived_at) return { title: "This prospect is archived", say: "It is off your list. Nothing was deleted.", actions: [{ act: "restore", label: "Restore", kind: "primary" }] };
  if (p.status === "declined") return { title: "Not interested", say: "Reopen it if they change their mind.", actions: [{ act: "reopen", label: "Reopen", kind: "primary" }] };
  if (p.status === "converted") return { title: "This prospect became a lead", say: "The conversation continues on the lead's page.", actions: p.lead_id ? [{ act: "link", label: "Open lead", href: `#/leads/${p.lead_id}`, kind: "primary" }] : [] };
  if (p.status === "responded") return p.email
    ? { title: "They replied. Make them a lead", say: "Creates a lead with their contact details, so you can send a quote.", actions: [{ act: "convert", label: "Convert to lead", kind: "primary" }, no] }
    : { title: "Add their email to make them a lead", say: "They replied, but a lead needs an email address.", actions: [{ act: "edit", label: "Add email", kind: "primary" }, no] };
  if (p.status === "contacted") return { title: "Waiting for a reply", say: "The report went out. Mark it here when they answer.", actions: [{ act: "replied", label: "Mark replied", kind: "primary" }, no] };
  if (audit && (audit.scan_status === "queued" || audit.scan_status === "running")) return { title: `Scanning ${p.domain ?? "the website"}`, say: "This takes about a minute. The grade shows here when it finishes.", actions: [{ act: "cancel", label: "Cancel scan" }], working: true };
  if (p.status === "audited" && audit?.scan_status === "done") return { title: "Review and send the report", say: live ? "Check the findings and the email below, then send it to the business." : "Check the findings and the email below. Preview mode is on, so Send goes to you only.", actions: [{ act: "send", label: live ? "Send report" : "Send preview", kind: "primary" }, no] };
  if (audit?.scan_status === "failed") return { title: "The scan failed", say: audit.scan_error ?? "The scan didn't finish.", actions: [{ act: "scan", label: "Try again", kind: "primary" }, no] };
  if (!p.website) return { title: "Add their website", say: "The website is what gets scanned.", actions: [{ act: "edit", label: "Add website", kind: "primary" }] };
  return { title: `Scan ${p.domain ?? "their website"}`, say: "It reads only what is public, so it needs no permission. It takes about a minute.", actions: [{ act: "scan", label: "Scan website", kind: "primary" }] };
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
  if (changes.length) out.push({ key: "changes", count: changes.length, title: changes.length === 1 ? "A client asked for changes to a quote" : `${changes.length} quotes have changes requested`, detail: names(changes.map(owner)), href: one(changes, (p) => `#/quotes/${p.id}`, "#/quotes?stage=changes_requested"), action: "Revise" });

  const fresh = leads.filter((l) => l.status === "new");
  if (fresh.length) out.push({ key: "new-leads", count: fresh.length, title: fresh.length === 1 ? "1 new lead to contact" : `${fresh.length} new leads to contact`, detail: names(fresh.map((l) => l.company || l.name)), href: one(fresh, (l) => `#/leads/${l.id}`, "#/leads?stage=new"), action: "Reach out" });

  const replied = prospects.filter((p) => p.status === "responded");
  if (replied.length) out.push({ key: "replied", count: replied.length, title: replied.length === 1 ? "A prospect replied" : `${replied.length} prospects replied`, detail: names(replied.map((p) => p.business_name)), href: one(replied, (p) => `#/prospects/${p.id}`, "#/prospects?stage=responded"), action: "Convert to lead" });

  const drafts = quotes.filter((p) => p.status === "draft");
  if (drafts.length) out.push({ key: "drafts", count: drafts.length, title: drafts.length === 1 ? "1 quote is still a draft" : `${drafts.length} quotes are still drafts`, detail: names(drafts.map(owner)), href: one(drafts, (p) => `#/quotes/${p.id}`, "#/quotes?stage=draft"), action: "Finish and send" });

  const noQuote = leads.filter((l) => l.status === "contacted" && !quotes.some((p) => p.lead_id === l.id));
  if (noQuote.length) out.push({ key: "to-quote", count: noQuote.length, title: noQuote.length === 1 ? "1 contacted lead has no quote yet" : `${noQuote.length} contacted leads have no quote yet`, detail: names(noQuote.map((l) => l.company || l.name)), href: one(noQuote, (l) => `#/leads/${l.id}`, "#/leads?stage=contacted"), action: "Create quote" });

  const ready = prospects.filter((p) => p.status === "audited");
  if (ready.length) out.push({ key: "ready", count: ready.length, title: ready.length === 1 ? "1 audit is ready to send" : `${ready.length} audits are ready to send`, detail: names(ready.map((p) => p.business_name)), href: one(ready, (p) => `#/prospects/${p.id}`, "#/prospects?stage=audited"), action: "Review and send" });

  const won = leads.filter((l) => l.status === "won" && !d.clients.some((c) => c.lead_id === l.id));
  if (won.length) out.push({ key: "won", count: won.length, title: won.length === 1 ? "1 won lead is not a client yet" : `${won.length} won leads are not clients yet`, detail: names(won.map((l) => l.company || l.name)), href: one(won, (l) => `#/leads/${l.id}`, "#/leads?stage=won"), action: "Convert to client" });

  const { latest } = latestAudits(d.audits);
  const failed = prospects.filter((p) => latest.get(p.id)?.scan_status === "failed" && ["new", "auditing"].includes(p.status));
  if (failed.length) out.push({ key: "failed", count: failed.length, title: failed.length === 1 ? "1 scan failed" : `${failed.length} scans failed`, detail: names(failed.map((p) => p.business_name)), href: one(failed, (p) => `#/prospects/${p.id}`, "#/prospects?stage=new"), action: "Scan again" });

  return out;
}

/** A typed web address: "example.com", "https://example.com/page". Not an email, not a sentence. */
export function looksLikeSite(text: string): string | null {
  const t = text.trim();
  if (!t || /\s/.test(t) || t.includes("@")) return null;
  const m = t.match(/^(?:https?:\/\/)?((?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,})(?:[/:?#].*)?$/i);
  return m ? m[1]!.replace(/^www\./i, "").toLowerCase() : null;
}
