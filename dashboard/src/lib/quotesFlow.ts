// A quote's life in one place: the stages it moves through, in order, what
// each is called on screen, where it can be moved by hand, what a draft still
// needs before it can go out, and the next step in plain words.
import { dateTime, shortDate } from "./format.ts";
import type { Guide, GuideAction, Stage } from "./pipeline.ts";
import type { ProposalRow } from "./types.ts";

export type QuoteStage = "draft" | "sent" | "viewed" | "changes_requested" | "accepted" | "declined" | "expired" | "revoked" | "archived";

/** The stages of a quote, in the order it moves through them. The ways out sit at the end. */
export const QUOTE_STAGES: Stage<QuoteStage>[] = [
  { key: "draft", label: "Draft", hint: "Not with the client yet. Finish each one and send it.", empty: "No drafts. Start a new quote here, or from a lead or a client." },
  { key: "sent", label: "Sent", hint: "Out with the client and not opened yet.", empty: "Nothing is waiting to be opened." },
  { key: "viewed", label: "Viewed", hint: "They opened it. Follow up while it is fresh.", empty: "No opened quotes are waiting on an answer." },
  { key: "changes_requested", label: "Changes asked", hint: "They asked for changes. Revise each one and send it again.", empty: "Nobody has asked for changes." },
  { key: "accepted", label: "Accepted", hint: "They said yes. Turn each one into a project.", empty: "No accepted quotes yet." },
  { key: "declined", label: "Declined", hint: "Reopen one if they change their mind.", empty: "No declined quotes.", closed: true },
  { key: "expired", label: "Expired", hint: "Past the valid until date. A later date reopens one.", empty: "No expired quotes.", closed: true },
  { key: "revoked", label: "Link off", hint: "The client's link is turned off. A new link turns one back on.", empty: "No quote has its link turned off.", closed: true },
  { key: "archived", label: "Archived", hint: "Out of your lists and stats. Nothing is deleted.", empty: "Nothing is archived.", closed: true },
];

type Standing = Pick<ProposalRow, "status" | "archived_at">;
/** Where a quote stands. A scheduled quote is still a draft: nothing has gone out. */
export const quoteStage = (p: Standing): QuoteStage => (p.archived_at ? "archived" : p.status === "scheduled" ? "draft" : p.status);

export const QUOTE_STAGE_LABEL = Object.fromEntries(QUOTE_STAGES.map((s) => [s.key, s.label])) as Record<QuoteStage, string>;

/**
 * The stages a quote can be moved to by hand. A quote moves on its own when it
 * is sent, opened and accepted, so by hand there is only declining it,
 * reopening it, and archiving or restoring it.
 */
export function quoteMoves(p: Standing & Pick<ProposalRow, "first_viewed_at">): QuoteStage[] {
  if (p.archived_at) return [quoteStage({ status: p.status, archived_at: null })];
  const out: QuoteStage[] = [];
  if (["sent", "viewed", "changes_requested", "expired"].includes(p.status)) out.push("declined");
  if (p.status === "declined") out.push(p.first_viewed_at ? "viewed" : "sent");
  out.push("archived");
  return out;
}

/** The moment that says the most about a quote where it stands: sent, opened, accepted, else last changed. */
export function quoteWhen(p: Pick<ProposalRow, "status" | "archived_at" | "updated_at" | "last_sent_at" | "last_viewed_at" | "changes_requested_at" | "accepted_at">): string {
  const s = quoteStage(p);
  return (s === "sent" ? p.last_sent_at : s === "viewed" ? p.last_viewed_at : s === "changes_requested" ? p.changes_requested_at : s === "accepted" ? p.accepted_at : null) ?? p.updated_at;
}

/** One thing a draft still needs, and where in the editor to add it. */
export type Missing = {
  /** A noun phrase ("a title"), or a whole sentence when sentence is set. */
  what: string;
  sentence?: boolean;
  /** The button that takes you to it. */
  fix: string;
  /** The editor section and the field to focus. */
  section: "client" | "details" | "tiers";
  field: string;
  /** Worth a look, but the quote can go out without it. */
  soft?: boolean;
};

/** What a draft or a revision still needs before it can go out. Empty when it is ready. */
export function quoteMissing(d: {
  owner: boolean; title: string; recipient_email: string; valid_until: string;
  /** The editor's own check of the document ("" when it is fine). */
  problem: string;
  /** What the quote comes to with the tier that opens selected, in cents (one time plus monthly). */
  total: number;
  /** Today as YYYY-MM-DD. */
  today: string;
}): Missing[] {
  const out: Missing[] = [];
  if (!d.owner) out.push({ what: "who it is for", fix: "Pick who it is for", section: "client", field: "q-owner" });
  if (!d.title.trim()) out.push({ what: "a title", fix: "Add a title", section: "details", field: "q-title" });
  if (!d.recipient_email.trim()) out.push({ what: "the recipient's email", fix: "Add their email", section: "client", field: "q-email" });
  if (!d.valid_until) out.push({ what: "a valid until date", fix: "Pick a date", section: "details", field: "q-valid" });
  else if (d.valid_until < d.today) out.push({ what: "The valid until date has passed.", sentence: true, fix: "Pick a later date", section: "details", field: "q-valid" });
  // Anything else the editor found. The ones above already have their own words.
  if (d.problem && !/title|valid until date/i.test(d.problem)) {
    const section = /email|cc /i.test(d.problem) ? "client" : "tiers";
    out.push({ what: /[.!?]$/.test(d.problem) ? d.problem : `${d.problem}.`, sentence: true, fix: "Fix it", section, field: /cc /i.test(d.problem) ? "q-cc" : section === "client" ? "q-email" : "" });
  }
  if (!out.length && d.total <= 0) out.push({ what: "a price", fix: "Set the price", section: "tiers", field: "", soft: true });
  return out;
}

export type QuoteContext = {
  /** Is quote email set up? null while that isn't known. */
  emailReady: boolean | null;
  /** What a draft still needs (quoteMissing). */
  missing?: Missing[];
  /** The project made from this quote, if one was. */
  project?: { id: string; name: string } | null;
  /** The newest request for changes: who asked, and their words. */
  change?: { name: string; message: string } | null;
  /** Who accepted it. */
  acceptedBy?: string | null;
  now?: number;
};

type Guided = Pick<ProposalRow, "status" | "archived_at" | "revising" | "version" | "link_only" | "scheduled_at" | "recipient_name" | "recipient_email"
  | "last_sent_at" | "last_viewed_at" | "view_count" | "valid_until" | "accepted_at" | "lead_id">;

const first = (name: string) => name.trim().split(/\s+/)[0] || "them";
const list = (xs: string[]) => (xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}`);
const daysSince = (iso: string, now: number) => Math.max(0, Math.floor((now - new Date(iso).getTime()) / 86400000));

/** The next step for a quote. */
export function quoteGuide(p: Guided, ctx: QuoteContext): Guide {
  const now = ctx.now ?? Date.now();
  const who = first(p.recipient_name);
  const duplicate: GuideAction = { act: "duplicate", label: "Duplicate" };
  const declined: GuideAction = { act: "declined", label: "Mark declined", kind: "quiet" };
  const copy: GuideAction = { act: "copy", label: "Copy link" };

  if (p.archived_at) return { title: "This quote is archived", say: "It is out of your lists and stats. Nothing was deleted.", actions: [{ act: "restore", label: "Restore", kind: "primary" }, duplicate] };

  // Not with the client yet: a draft, or a revision of a quote they already have.
  if (p.status === "draft" || p.status === "scheduled" || p.revising) {
    const rev = p.revising;
    const still = rev ? ` The client still sees version ${p.version} until this one goes out.` : "";
    const discard: GuideAction[] = rev ? [{ act: "discard", label: "Discard revision" }] : [];
    const email = ctx.emailReady !== false;
    const missing = ctx.missing ?? [];
    if (missing.length) {
      const nouns = missing.filter((m) => !m.sentence).map((m) => m.what);
      const say = [nouns.length ? `Still missing: ${list(nouns)}.` : "", ...missing.filter((m) => m.sentence).map((m) => m.what)].filter(Boolean).join(" ");
      const anyway: GuideAction[] = missing.every((m) => m.soft) ? [email ? { act: "send", label: "Send anyway" } : { act: "publish", label: "Publish anyway" }] : [];
      return { title: rev ? "Finish this revision" : "Finish this quote", say: say + still, actions: [{ act: "fix", label: missing[0]!.fix, kind: "primary" }, ...anyway, ...discard] };
    }
    if (p.scheduled_at) {
      return {
        title: `Scheduled to send ${dateTime(p.scheduled_at)}`,
        say: `It goes to ${p.recipient_email ?? "the client"} on its own.${still} Send it now, or cancel the schedule to keep working on it.`,
        actions: [email ? { act: "send", label: "Send now", kind: "primary" } : { act: "publish", label: "Publish now", kind: "primary" }, { act: "unschedule", label: "Cancel the schedule" }, ...discard],
      };
    }
    const asked = rev && p.status === "changes_requested" && ctx.change ? ctx.change : null;
    if (!email) {
      return {
        title: rev ? "Publish this revision" : "Publish it",
        say: `${asked ? `${asked.name} asked: “${asked.message}” ` : ""}Email isn't set up yet, so nobody is emailed. Publishing makes the link live and copies it, ready for you to send.${still}`,
        actions: [{ act: "publish", label: rev ? "Publish revision" : "Publish", kind: "primary" }, ...discard],
      };
    }
    return {
      title: asked ? "Make the changes, then send it again" : rev ? `Send this revision to ${who}` : `Send it to ${who}`,
      say: asked ? `${asked.name} asked: “${asked.message}”${still}`
        : rev ? `They get an email with the same link, now showing version ${p.version + 1}. You see the email before it goes.`
        : "They get an email with a link to the quote. You see the email before it goes.",
      actions: [{ act: "send", label: rev ? "Send revision" : "Send", kind: "primary" }, ...discard, { act: "publish", label: "Publish without emailing", kind: "quiet" }],
    };
  }

  // Without email there is nothing to send again from here: the link is the way.
  const noEmail = ctx.emailReady === false;

  if (p.status === "sent") {
    if (p.link_only) {
      return {
        title: "Published. Send them the link",
        say: noEmail ? "Nobody was emailed. Copy the link and send it yourself." : "Nobody was emailed. Copy the link and send it yourself, or email it from here.",
        actions: [{ ...copy, kind: "primary" }, ...(noEmail ? [] : [{ act: "resend", label: `Email it to ${who}` }]), declined],
      };
    }
    const sent = p.last_sent_at ? `Sent ${shortDate(p.last_sent_at)} to ${p.recipient_email ?? who}.` : "";
    const days = p.last_sent_at ? daysSince(p.last_sent_at, now) : 0;
    if (days >= 3) {
      if (noEmail) return { title: `Not opened after ${days} days`, say: `${sent} Copy the link and message ${who} yourself.`.trim(), actions: [{ ...copy, kind: "primary" }, declined] };
      return { title: `Not opened after ${days} days`, say: `${sent} Send it again, or copy the link and message ${who} yourself.`.trim(), actions: [{ act: "resend", label: "Send again", kind: "primary" }, copy, declined] };
    }
    return { title: "Waiting for them to open it", say: `${sent} It moves to Viewed on its own when they open it.`.trim(), actions: [copy, ...(noEmail ? [] : [{ act: "resend", label: "Send again" }]), declined] };
  }

  if (p.status === "viewed") {
    const opened = `Opened ${p.view_count === 1 ? "once" : `${p.view_count} times`}${p.last_viewed_at ? `, last ${shortDate(p.last_viewed_at)}` : ""}.`;
    const convert: GuideAction[] = ctx.project ? [] : [{ act: "convert", label: "Convert to project" }];
    if (noEmail) return { title: "They have looked. Follow up", say: `${opened} Call ${who} while it is fresh, or copy the link into a message of your own.`, actions: [{ ...copy, kind: "primary" }, ...convert, declined] };
    return { title: "They have looked. Follow up", say: `${opened} Send it again with a short note, or call ${who} while it is fresh.`, actions: [{ act: "resend", label: "Send again", kind: "primary" }, copy, ...convert, declined] };
  }

  if (p.status === "changes_requested") {
    const c = ctx.change;
    return {
      title: `${c?.name || "The client"} asked for changes`,
      say: c?.message ? `“${c.message}”` : "Their message is under History.",
      actions: [{ act: "revise", label: "Edit and send again", kind: "primary" }, declined],
    };
  }

  if (p.status === "accepted") {
    const when = `Accepted${p.accepted_at ? ` ${shortDate(p.accepted_at)}` : ""}${ctx.acceptedBy ? ` by ${ctx.acceptedBy}` : ""}.`;
    if (ctx.project) return { title: "Accepted. The work is a project now", say: `${when} Track it on the project's page.`, actions: [{ act: "link", label: "Open project", href: `#/projects/${ctx.project.id}`, kind: "primary" }] };
    return {
      title: "Accepted. Make it a project",
      say: `${when} The project gets what they picked, at the accepted prices.${p.lead_id ? " The lead can become a client in the same step." : ""}`,
      actions: [{ act: "convert", label: "Convert to project", kind: "primary" }],
    };
  }

  if (p.status === "declined") return { title: "Marked declined", say: "Reopen it if they change their mind, or copy it into a new draft.", actions: [{ act: "reopen", label: "Reopen", kind: "primary" }, duplicate] };
  if (p.status === "expired") return { title: `Expired ${shortDate(`${p.valid_until}T12:00:00`)}`, say: "The client can no longer accept it. A later valid until date reopens it, or copy it into a new draft.", actions: [{ act: "extend", label: "Set a new date", kind: "primary" }, duplicate] };
  return { title: "The link is off", say: "The client sees that this quote isn't available. A new link turns it back on.", actions: [{ act: "newlink", label: "Make a new link", kind: "primary" }, duplicate] };
}
