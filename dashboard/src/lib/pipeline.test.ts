import test from "node:test";
import assert from "node:assert/strict";
import { attention, latestAudits, leadNext, looksLikeSite, prospectNext, reopenedStatus } from "./pipeline.ts";
import type { AuditRow, Client, Lead, Prospect, ProposalRow } from "./types.ts";

const lead = (o: Partial<Lead>): Lead => ({ id: "l1", created_at: "2026-01-01", updated_at: "2026-01-01", name: "Sam Lee", company: "Acme", email: "sam@acme.example", phone: null, status: "new", source: "manual", value_monthly: 0, value_one_time: 0, archived_at: null, ...o });
const quote = (o: Partial<ProposalRow>): ProposalRow => ({ id: "q1", number: 1001, lead_id: "l1", client_id: null, status: "draft", archived_at: null, link_only: false, ...o } as ProposalRow);
const prospect = (o: Partial<Prospect>): Prospect => ({ id: "p1", created_at: "2026-01-01", updated_at: "2026-01-01", business_name: "Harbor Dental", website: "https://harbor.example", domain: "harbor.example", contact_name: null, email: null, phone: null, city: null, region: null, industry: null, status: "new", source: "manual", source_ref: null, lead_id: null, notes: null, archived_at: null, ...o });
const audit = (o: Partial<AuditRow>): AuditRow => ({ id: "a1", created_at: "2026-01-02", prospect_id: "p1", scan_status: "done", delivery: "none", ...o } as AuditRow);
const none = { clients: [] as Client[], proposals: [] as ProposalRow[] };

test("a lead's next step follows its stage and its quotes", () => {
  assert.equal(leadNext(lead({}), none).label, "Mark contacted");
  assert.deepEqual(leadNext(lead({ status: "contacted" }), none), { act: "link", label: "Create quote", href: "#/quotes?new=lead:l1" });
  assert.equal(leadNext(lead({ status: "contacted" }), { clients: [], proposals: [quote({})] }).label, "Finish Q1001");
  assert.equal(leadNext(lead({ status: "proposal" }), { clients: [], proposals: [quote({ status: "viewed" })] }).label, "Q1001 · Viewed");
  assert.equal(leadNext(lead({ status: "won" }), none).act, "convert");
  assert.deepEqual(leadNext(lead({ status: "won" }), { clients: [{ id: "c1", lead_id: "l1" } as Client], proposals: [] }), { act: "link", label: "View client", href: "#/clients/c1" });
  assert.equal(leadNext(lead({ status: "lost" }), none).act, "reopen");
  assert.equal(leadNext(lead({ archived_at: "2026-02-01" }), none).act, "restore");
});

test("an archived quote doesn't count as a lead's quote", () => {
  assert.equal(leadNext(lead({ status: "contacted" }), { clients: [], proposals: [quote({ archived_at: "2026-02-01" })] }).label, "Create quote");
});

test("a prospect's next step follows its audit", () => {
  assert.equal(prospectNext(prospect({}), undefined).act, "scan");
  assert.equal(prospectNext(prospect({ website: null }), undefined).label, "Add website");
  assert.equal(prospectNext(prospect({}), audit({ scan_status: "failed" })).label, "Scan again");
  assert.equal(prospectNext(prospect({ status: "auditing" }), audit({ scan_status: "running" })).act, "wait");
  assert.equal(prospectNext(prospect({ status: "audited" }), audit({})).label, "Review and send");
  assert.equal(prospectNext(prospect({ status: "contacted" }), audit({ delivery: "sent" })).act, "replied");
  assert.equal(prospectNext(prospect({ status: "responded" }), audit({})).label, "Add email to convert");
  assert.equal(prospectNext(prospect({ status: "responded", email: "office@harbor.example" }), audit({})).act, "convert");
  assert.deepEqual(prospectNext(prospect({ status: "converted", lead_id: "l9" }), audit({})), { act: "link", label: "View lead", href: "#/leads/l9" });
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
