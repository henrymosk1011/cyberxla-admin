import test from "node:test";
import assert from "node:assert/strict";
import { QUOTE_STAGES, quoteGuide, quoteMissing, quoteMoves, quoteStage, quoteWhen } from "./quotesFlow.ts";
import type { ProposalRow } from "./types.ts";

const NOW = new Date("2026-03-10T18:00:00Z").getTime();
const quote = (o: Partial<ProposalRow>): ProposalRow => ({
  id: "q1", number: 1001, lead_id: "l1", client_id: null, title: "Office email move", status: "draft", archived_at: null, revising: false, version: 0, link_only: false,
  scheduled_at: null, recipient_name: "Sam Lee", recipient_email: "sam@acme.example", valid_until: "2026-04-01", updated_at: "2026-03-09T10:00:00Z",
  last_sent_at: null, first_viewed_at: null, last_viewed_at: null, view_count: 0, changes_requested_at: null, accepted_at: null, ...o,
} as ProposalRow);
const ready = { emailReady: true, missing: [], now: NOW };
const main = (g: { actions: { label: string; kind?: string }[] }) => g.actions.find((a) => a.kind === "primary")?.label;
const labels = (g: { actions: { label: string }[] }) => g.actions.map((a) => a.label);
const draft = { owner: true, title: "Office email move", recipient_email: "sam@acme.example", valid_until: "2026-04-01", problem: "", total: 550000, today: "2026-03-10" };

test("the stages follow a quote's life, with the ways out at the end", () => {
  assert.deepEqual(QUOTE_STAGES.filter((s) => !s.closed).map((s) => s.key), ["draft", "sent", "viewed", "changes_requested", "accepted"]);
  assert.deepEqual(QUOTE_STAGES.filter((s) => s.closed).map((s) => s.key), ["declined", "expired", "revoked", "archived"]);
  assert.equal(quoteStage(quote({ status: "scheduled" })), "draft");
  assert.equal(quoteStage(quote({ status: "viewed" })), "viewed");
  assert.equal(quoteStage(quote({ status: "accepted", archived_at: "2026-03-01" })), "archived");
});

test("a quote moves by hand only where the database lets it", () => {
  assert.deepEqual(quoteMoves(quote({})), ["archived"]);
  assert.deepEqual(quoteMoves(quote({ status: "viewed" })), ["declined", "archived"]);
  assert.deepEqual(quoteMoves(quote({ status: "accepted" })), ["archived"]);
  assert.deepEqual(quoteMoves(quote({ status: "declined" })), ["sent", "archived"]);
  assert.deepEqual(quoteMoves(quote({ status: "declined", first_viewed_at: "2026-03-02" })), ["viewed", "archived"]);
  assert.deepEqual(quoteMoves(quote({ status: "scheduled", archived_at: "2026-03-01" })), ["draft"]);
});

test("a row's time is when the quote reached where it stands", () => {
  assert.equal(quoteWhen(quote({})), "2026-03-09T10:00:00Z");
  assert.equal(quoteWhen(quote({ status: "sent", last_sent_at: "2026-03-05T10:00:00Z" })), "2026-03-05T10:00:00Z");
  assert.equal(quoteWhen(quote({ status: "viewed", last_sent_at: "2026-03-05T10:00:00Z", last_viewed_at: "2026-03-06T10:00:00Z" })), "2026-03-06T10:00:00Z");
  assert.equal(quoteWhen(quote({ status: "accepted", accepted_at: "2026-03-07T10:00:00Z" })), "2026-03-07T10:00:00Z");
  assert.equal(quoteWhen(quote({ status: "sent" })), "2026-03-09T10:00:00Z");
});

test("a draft says what it still needs before it can go out", () => {
  assert.deepEqual(quoteMissing(draft), []);
  assert.deepEqual(quoteMissing({ ...draft, title: " ", recipient_email: "", problem: "Give the quote a title." }).map((m) => m.what), ["a title", "the recipient's email"]);
  assert.deepEqual(quoteMissing({ ...draft, recipient_email: "" })[0], { what: "the recipient's email", fix: "Add their email", section: "client", field: "q-email" });
  const late = quoteMissing({ ...draft, valid_until: "2026-03-01" });
  assert.equal(late[0]!.fix, "Pick a later date");
  assert.equal(late[0]!.sentence, true);
  const bad = quoteMissing({ ...draft, problem: "Tier 2 name is required" });
  assert.deepEqual(bad.map((m) => [m.what, m.section]), [["Tier 2 name is required.", "tiers"]]);
  assert.equal(quoteMissing({ ...draft, problem: "Check the cc address x@." })[0]!.field, "q-cc");
  // A quote that comes to nothing is flagged, but only when nothing else is in the way.
  assert.deepEqual(quoteMissing({ ...draft, total: 0 }).map((m) => [m.what, m.soft]), [["a price", true]]);
  assert.equal(quoteMissing({ ...draft, total: 0, title: "" }).some((m) => m.soft), false);
});

test("a draft's next step: finish it, then send it", () => {
  const unfinished = quoteGuide(quote({}), { ...ready, missing: quoteMissing({ ...draft, title: "", recipient_email: "" }) });
  assert.equal(unfinished.title, "Finish this quote");
  assert.equal(unfinished.say, "Still missing: a title and the recipient's email.");
  assert.deepEqual(unfinished.actions, [{ act: "fix", label: "Add a title", kind: "primary" }]);

  const free = quoteGuide(quote({}), { ...ready, missing: quoteMissing({ ...draft, total: 0 }) });
  assert.deepEqual(labels(free), ["Set the price", "Send anyway"]);

  const go = quoteGuide(quote({}), ready);
  assert.equal(go.title, "Send it to Sam");
  assert.deepEqual(go.actions, [{ act: "send", label: "Send", kind: "primary" }, { act: "publish", label: "Publish without emailing", kind: "quiet" }]);
});

test("without email set up, a draft is published, not sent", () => {
  const g = quoteGuide(quote({}), { ...ready, emailReady: false });
  assert.equal(g.title, "Publish it");
  assert.deepEqual(labels(g), ["Publish"]);
  assert.deepEqual(labels(quoteGuide(quote({}), { emailReady: false, missing: quoteMissing({ ...draft, total: 0 }) })), ["Set the price", "Publish anyway"]);
  // Not known yet counts as set up, so the step doesn't flip while the page loads.
  assert.equal(main(quoteGuide(quote({}), { ...ready, emailReady: null })), "Send");
});

test("a scheduled quote can go now or come off the schedule", () => {
  const g = quoteGuide(quote({ status: "scheduled", scheduled_at: "2026-03-12T17:00:00Z" }), ready);
  assert.match(g.title, /^Scheduled to send Mar 12/);
  assert.deepEqual(g.actions.map((a) => a.act), ["send", "unschedule"]);
});

test("a sent quote waits to be opened, then nudges", () => {
  const fresh = quoteGuide(quote({ status: "sent", version: 1, last_sent_at: "2026-03-09T18:00:00Z" }), ready);
  assert.equal(fresh.title, "Waiting for them to open it");
  assert.equal(main(fresh), undefined);
  assert.deepEqual(labels(fresh), ["Copy link", "Send again", "Mark declined"]);
  assert.match(fresh.say, /^Sent Mar 9 to sam@acme\.example\./);

  const stale = quoteGuide(quote({ status: "sent", version: 1, last_sent_at: "2026-03-05T18:00:00Z" }), ready);
  assert.equal(stale.title, "Not opened after 5 days");
  assert.equal(main(stale), "Send again");

  const published = quoteGuide(quote({ status: "sent", version: 1, link_only: true, last_sent_at: "2026-03-05T18:00:00Z" }), ready);
  assert.equal(published.title, "Published. Send them the link");
  assert.equal(main(published), "Copy link");
  assert.equal(published.actions[1]!.label, "Email it to Sam");
});

test("an opened quote asks for a follow up", () => {
  const g = quoteGuide(quote({ status: "viewed", version: 1, view_count: 2, last_viewed_at: "2026-03-09T18:00:00Z" }), ready);
  assert.equal(g.title, "They have looked. Follow up");
  assert.match(g.say, /^Opened 2 times, last Mar 9\./);
  assert.deepEqual(labels(g), ["Send again", "Copy link", "Convert to project", "Mark declined"]);
  assert.match(quoteGuide(quote({ status: "viewed", view_count: 1 }), ready).say, /^Opened once\./);
  assert.equal(labels(quoteGuide(quote({ status: "viewed", view_count: 1 }), { ...ready, project: { id: "p1", name: "Move" } })).includes("Convert to project"), false);
});

test("a request for changes shows their words, then the revision goes back out", () => {
  const change = { name: "Sam Lee", message: "Can we drop the second tier?" };
  const asked = quoteGuide(quote({ status: "changes_requested", version: 1 }), { ...ready, change });
  assert.equal(asked.title, "Sam Lee asked for changes");
  assert.equal(asked.say, "“Can we drop the second tier?”");
  assert.deepEqual(asked.actions[0], { act: "revise", label: "Edit and send again", kind: "primary" });
  assert.equal(quoteGuide(quote({ status: "changes_requested", version: 1 }), ready).title, "The client asked for changes");

  const revising = quoteGuide(quote({ status: "changes_requested", version: 1, revising: true }), { ...ready, change });
  assert.equal(revising.title, "Make the changes, then send it again");
  assert.equal(revising.say, "Sam Lee asked: “Can we drop the second tier?” The client still sees version 1 until this one goes out.");
  assert.deepEqual(labels(revising), ["Send revision", "Discard revision", "Publish without emailing"]);

  const plain = quoteGuide(quote({ status: "viewed", version: 2, revising: true }), ready);
  assert.equal(plain.title, "Send this revision to Sam");
  assert.match(plain.say, /version 3/);
  assert.equal(quoteGuide(quote({ status: "accepted", version: 1, revising: true }), { ...ready, missing: quoteMissing({ ...draft, title: "" }) }).title, "Finish this revision");
});

test("an accepted quote becomes a project, once", () => {
  const g = quoteGuide(quote({ status: "accepted", version: 1, accepted_at: "2026-03-08T18:00:00Z" }), { ...ready, acceptedBy: "Sam Lee" });
  assert.equal(g.title, "Accepted. Make it a project");
  assert.match(g.say, /^Accepted Mar 8 by Sam Lee\. .*The lead can become a client in the same step\.$/);
  assert.deepEqual(g.actions, [{ act: "convert", label: "Convert to project", kind: "primary" }]);
  assert.doesNotMatch(quoteGuide(quote({ status: "accepted", lead_id: null, client_id: "c1" }), ready).say, /lead/);
  assert.deepEqual(quoteGuide(quote({ status: "accepted" }), { ...ready, project: { id: "p1", name: "Move" } }).actions, [{ act: "link", label: "Open project", href: "#/projects/p1", kind: "primary" }]);
});

test("without email the link is the next step, never a send that cannot go", () => {
  const off = { ...ready, emailReady: false };
  for (const q of [quote({ status: "sent", version: 1, last_sent_at: "2026-03-09T18:00:00Z" }), quote({ status: "sent", version: 1, last_sent_at: "2026-03-01T18:00:00Z" }), quote({ status: "sent", version: 1, link_only: true }), quote({ status: "viewed", version: 1, view_count: 2 })]) {
    const g = quoteGuide(q, off);
    assert.ok(!g.actions.some((a) => a.act === "resend"), g.title);
    assert.ok(g.actions.some((a) => a.act === "copy"), g.title);
    assert.doesNotMatch(g.say, /Send it again|email it from here/);
  }
  assert.equal(main(quoteGuide(quote({ status: "viewed", version: 1, view_count: 1 }), off)), "Copy link");
});

test("the ways out each say how to come back", () => {
  assert.deepEqual(labels(quoteGuide(quote({ status: "declined" }), ready)), ["Reopen", "Duplicate"]);
  const expired = quoteGuide(quote({ status: "expired", valid_until: "2026-03-01" }), ready);
  assert.equal(expired.title, "Expired Mar 1");
  assert.deepEqual(expired.actions.map((a) => a.act), ["extend", "duplicate"]);
  assert.equal(main(quoteGuide(quote({ status: "revoked" }), ready)), "Make a new link");
  // Archived wins over whatever the status is.
  assert.deepEqual(labels(quoteGuide(quote({ status: "viewed", archived_at: "2026-03-02" }), ready)), ["Restore", "Duplicate"]);
});

test("every state has a next step with unique button labels", () => {
  for (const status of ["draft", "scheduled", "sent", "viewed", "changes_requested", "accepted", "declined", "expired", "revoked"] as const) {
    for (const revising of [false, true]) {
      const g = quoteGuide(quote({ status, revising, version: 1, scheduled_at: status === "scheduled" ? "2026-03-12T17:00:00Z" : null }), ready);
      assert.ok(g.title && g.say && g.actions.length, `${status} has a step`);
      assert.equal(new Set(labels(g)).size, g.actions.length, `${status} labels are unique`);
    }
  }
});
