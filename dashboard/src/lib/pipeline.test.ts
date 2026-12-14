import test from "node:test";
import assert from "node:assert/strict";
import { attention, latestAudits, leadGuide, leadStage, LEAD_STAGES, looksLikeSite, prospectGuide, prospectStage, PROSPECT_STAGES, reopenedStatus } from "./pipeline.ts";
import type { AuditRow, Client, Lead, Prospect, ProposalRow } from "./types.ts";

const lead = (o: Partial<Lead>): Lead => ({ id: "l1", created_at: "2026-01-01", updated_at: "2026-01-01", name: "Sam Lee", company: "Acme", email: "sam@acme.example", phone: null, status: "new", source: "manual", value_monthly: 0, value_one_time: 0, archived_at: null, ...o });
const quote = (o: Partial<ProposalRow>): ProposalRow => ({ id: "q1", number: 1001, lead_id: "l1", client_id: null, status: "draft", archived_at: null, link_only: false, ...o } as ProposalRow);
const prospect = (o: Partial<Prospect>): Prospect => ({ id: "p1", created_at: "2026-01-01", updated_at: "2026-01-01", business_name: "Harbor Dental", website: "https://harbor.example", domain: "harbor.example", contact_name: null, email: null, phone: null, city: null, region: null, industry: null, status: "new", source: "manual", source_ref: null, lead_id: null, notes: null, archived_at: null, ...o });
const audit = (o: Partial<AuditRow>): AuditRow => ({ id: "a1", created_at: "2026-01-02", prospect_id: "p1", scan_status: "done", delivery: "none", ...o } as AuditRow);
const none = { clients: [] as Client[], proposals: [] as ProposalRow[] };

const main = (g: { actions: { label: string; kind?: string }[] }) => g.actions.find((a) => a.kind === "primary")?.label;

test("a lead's next step follows its stage and its quotes", () => {
  const fresh = leadGuide(lead({}), none);
  assert.equal(fresh.title, "Reach out to Sam");
  assert.equal(main(fresh), "Mark contacted");
  assert.deepEqual(fresh.actions.map((a) => a.label), ["Mark contacted", "Email"]);
  assert.deepEqual(leadGuide(lead({ phone: "(310) 555-0100" }), none).actions.at(-1), { act: "link", label: "Call", href: "tel:3105550100" });
  assert.deepEqual(leadGuide(lead({ status: "contacted" }), none).actions[0], { act: "link", label: "Create quote", href: "#/quotes?new=lead:l1", kind: "primary" });
  assert.equal(leadGuide(lead({ status: "contacted" }), { clients: [], proposals: [quote({})] }).title, "Finish quote Q1001");
  assert.equal(leadGuide(lead({ status: "proposal" }), { clients: [], proposals: [quote({ status: "viewed" })] }).title, "Waiting on their answer to Q1001");
  assert.equal(main(leadGuide(lead({ status: "proposal" }), { clients: [], proposals: [quote({ status: "changes_requested" })] })), "Revise quote");
  assert.equal(main(leadGuide(lead({ status: "won" }), none)), "Convert to client");
  assert.deepEqual(leadGuide(lead({ status: "won" }), { clients: [{ id: "c1", lead_id: "l1" } as Client], proposals: [] }).actions, [{ act: "link", label: "Open client", href: "#/clients/c1", kind: "primary" }]);
  assert.equal(main(leadGuide(lead({ status: "lost" }), none)), "Reopen");
  assert.equal(main(leadGuide(lead({ archived_at: "2026-02-01" }), none)), "Restore");
});

test("an archived quote doesn't count as a lead's quote", () => {
  assert.equal(main(leadGuide(lead({ status: "contacted" }), { clients: [], proposals: [quote({ archived_at: "2026-02-01" })] })), "Create quote");
});

test("a prospect's next step follows its audit", () => {
  assert.equal(main(prospectGuide(prospect({}), undefined)), "Scan website");
  assert.equal(main(prospectGuide(prospect({ website: null }), undefined)), "Add website");
  assert.equal(main(prospectGuide(prospect({}), audit({ scan_status: "failed" }))), "Try again");
  const scanning = prospectGuide(prospect({ status: "auditing" }), audit({ scan_status: "running" }));
  assert.equal(scanning.working, true);
  assert.equal(scanning.actions[0]!.act, "cancel");
  assert.equal(main(prospectGuide(prospect({ status: "audited" }), audit({}))), "Send preview");
  assert.equal(main(prospectGuide(prospect({ status: "audited" }), audit({}), true)), "Send report");
  assert.equal(main(prospectGuide(prospect({ status: "contacted" }), audit({ delivery: "sent" }))), "Mark replied");
  assert.equal(main(prospectGuide(prospect({ status: "responded" }), audit({}))), "Add email");
  assert.equal(main(prospectGuide(prospect({ status: "responded", email: "office@harbor.example" }), audit({}))), "Convert to lead");
  assert.deepEqual(prospectGuide(prospect({ status: "converted", lead_id: "l9" }), audit({})).actions, [{ act: "link", label: "Open lead", href: "#/leads/l9", kind: "primary" }]);
});

test("a record sits in one stage", () => {
  assert.equal(leadStage(lead({ status: "proposal" })), "proposal");
  assert.equal(leadStage(lead({ status: "won", archived_at: "2026-02-01" })), "archived");
  assert.equal(prospectStage(prospect({ status: "auditing" })), "new");
  assert.equal(prospectStage(prospect({ status: "responded" })), "responded");
  assert.equal(prospectStage(prospect({ archived_at: "2026-02-01" })), "archived");
  assert.deepEqual(LEAD_STAGES.filter((s) => !s.closed).map((s) => s.key), ["new", "contacted", "proposal", "won"]);
  assert.deepEqual(PROSPECT_STAGES.filter((s) => !s.closed).map((s) => s.key), ["new", "audited", "contacted", "responded", "converted"]);
});

test("a reopened prospect goes back to where its audit left it", () => {
  assert.equal(reopenedStatus(undefined), "new");
  assert.equal(reopenedStatus(audit({})), "audited");
  assert.equal(reopenedStatus(audit({ delivery: "sent" })), "contacted");
});

test("the newest audit wins", () => {
  const { latest, count } = latestAudits([audit({ id: "old", created_at: "2026-01-01" }), audit({ id: "new", created_at: "2026-03-01" })]);
  assert.equal(latest.get("p1")!.id, "new");
  assert.equal(count.get("p1"), 2);
});

test("attention lists what is waiting, and nothing when caught up", () => {
  assert.deepEqual(attention({ leads: [], clients: [], proposals: [], prospects: [], audits: [] }), []);
  const list = attention({
    leads: [lead({}), lead({ id: "l2", status: "contacted", company: "Beta" }), lead({ id: "l3", archived_at: "2026-02-01" })],
    clients: [], proposals: [quote({ id: "q2", lead_id: "l9", status: "changes_requested" })],
    prospects: [prospect({ status: "audited" }), prospect({ id: "p2", status: "responded" })], audits: [audit({})],
  });
  assert.deepEqual(list.map((a) => a.key), ["changes", "new-leads", "replied", "to-quote", "ready"]);
  assert.equal(list[1]!.href, "#/leads/l1");
  assert.equal(list[1]!.count, 1);
});

test("a typed web address is told apart from a name or an email", () => {
  assert.equal(looksLikeSite("example.com"), "example.com");
  assert.equal(looksLikeSite("https://www.Example.com/about"), "example.com");
  assert.equal(looksLikeSite("sam@example.com"), null);
  assert.equal(looksLikeSite("harbor dental"), null);
  assert.equal(looksLikeSite("harbor"), null);
});
