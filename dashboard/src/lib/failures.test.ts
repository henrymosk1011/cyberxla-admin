import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { failureKey, failureKind, failureList, fromLastReport, openFailures, sameProblem, setNotes } from "./failures.ts";
import type { ReportData } from "./types.ts";

// Made up internal models from the reports repo's generator (see the file's _note).
const FIX = JSON.parse(readFileSync(new URL("../../../tests/fixtures/report-data.json", import.meta.url), "utf8"));
const weekly = FIX.weekly as ReportData;
const monthly = FIX.monthly as ReportData;
const THREAT = "Microsoft Safety Scanner found 1 threat (VirTool:Win32/DefenderTamperingRestore).";

test("every failure in the model is listed, open, with its kind", () => {
  const list = failureList(weekly);
  assert.equal(list.length, weekly.failures.length);
  assert.ok(list.every((f) => f.note === null));
  assert.deepEqual([...new Set(list.map((f) => f.kind))].sort(), ["offline", "patch", "restart", "threat"]);
  assert.equal(failureList(monthly).length, monthly.failures.length);
  // Older reports without a failures list fall back to the failure actions.
  assert.equal(failureList({ actions: weekly.actions } as ReportData).length, weekly.failures.length);
  assert.deepEqual(failureList(null), []);
});

test("kinds follow the model's wording", () => {
  assert.equal(failureKind("Patch run failed: Device did not report for this run"), "patch");
  assert.equal(failureKind("Failed 2 of 5 patch runs. 10/03: x."), "patch");
  assert.equal(failureKind("Not seen for 11 days. Check power, network, or agent."), "offline");
  assert.equal(failureKind("Restart failed: Restart was blocked by an open application."), "restart");
  assert.equal(failureKind(THREAT), "threat");
  assert.equal(failureKind("Avast found 3 infected files in its last scan."), "threat");
  assert.equal(failureKind("Avast is turned off."), "antivirus");
  assert.equal(failureKind("Windows does not list Avast as the antivirus."), "antivirus");
  assert.equal(failureKind("Something new"), "other");
});

test("the same text twice on one computer gets its own key", () => {
  const data = { failures: [{ tone: "bad", failure: true, device: "A", text: "x" }, { tone: "bad", failure: true, device: "A", text: "x" }, { tone: "bad", failure: true, device: "B", text: "x" }] } as ReportData;
  assert.deepEqual(failureList(data).map((f) => f.key), [failureKey("A", "x"), failureKey("A", "x", 2), failureKey("B", "x")]);
});

test("marking, reopening, and what the list counts as open", () => {
  const list = failureList(weekly);
  const keys = list.filter((f) => f.text === THREAT).map((f) => f.key);
  const notes = setNotes({}, keys, "ok", "  Checked one by hand.  ", "2026-11-30T20:00:00.000Z");
  assert.deepEqual(notes[keys[0]!], { status: "ok", note: "Checked one by hand.", at: "2026-11-30T20:00:00.000Z" });
  const after = failureList(weekly, notes);
  assert.equal(after.filter((f) => !f.note).length, list.length - keys.length);
  assert.equal(openFailures({ failure_count: list.length, failure_notes: notes }), list.length - keys.length);
  assert.equal(openFailures({ failure_count: 3, failure_notes: null }), 3);
  // No note stores no note.
  assert.deepEqual(setNotes({}, ["k"], "fixed", " ", "t"), { k: { status: "fixed", at: "t" } });
  const back = setNotes(notes, [keys[0]!], null);
  assert.equal(Object.keys(back).length, keys.length - 1);
  assert.ok(!(keys[0]! in back));
});

test("answers from the last report carry over only for open failures with the same computer and text", () => {
  const list = failureList(weekly);
  const threat = list.find((f) => f.text === THREAT)!;
  const restart = list.find((f) => f.kind === "restart")!;
  const previous = { [threat.key]: { status: "ok" as const, note: "Seen before." }, [failureKey("Gone PC", THREAT)]: { status: "fixed" as const } };
  assert.deepEqual(fromLastReport(list, previous), [{ key: threat.key, note: previous[threat.key]! }]);
  const answered = failureList(weekly, { [threat.key]: { status: "fixed" } });
  assert.deepEqual(fromLastReport(answered, previous), []);
  assert.deepEqual(fromLastReport(list, null), []);
  assert.ok(!fromLastReport(list, previous).some((c) => c.key === restart.key));
});

test("the same problem on several computers is grouped, biggest group first", () => {
  const groups = sameProblem(failureList(weekly));
  assert.equal(groups[0]!.text, THREAT);
  assert.equal(groups[0]!.items.length, weekly.failures.filter((f) => f.text === THREAT).length);
  assert.equal(groups.reduce((n, g) => n + g.items.length, 0), weekly.failures.length);
});
