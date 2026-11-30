// Failures to check: the failures on a report's internal side (data.failures,
// from the reports repo's model) and what was done about each (failure_notes).
// A failure is open until it is marked Fixed or Not a problem.
import type { FailureNote, FailureNotes, FailureStatus, ReportAction, ReportData } from "./types.ts";

export type FailureKind = "patch" | "offline" | "restart" | "threat" | "antivirus" | "other";

export type FailureItem = {
  key: string;
  device: string;
  text: string;
  kind: FailureKind;
  /** null while open */
  note: FailureNote | null;
};

export const STATUS_LABEL: Record<FailureStatus, string> = { fixed: "Fixed", ok: "Not a problem" };

export const KIND_LABEL: Record<FailureKind, string> = {
  patch: "Patch run",
  offline: "Offline",
  restart: "Restart",
  threat: "Threat found",
  antivirus: "Antivirus",
  other: "Other",
};

/** What usually fixes each kind of failure. */
export const KIND_HELP: Record<FailureKind, string> = {
  patch: "Rerun the failed update on this computer in Action1 (Deploy Updates). A rerun before the next patch window counts toward this run: to show it on this report, delete the draft and run Generate reports again with Test reports off. Or change what the client sees on the Computers tab.",
  offline: "Check that the computer is on and connected and that the Action1 agent is running. If it was retired, leave it off future reports on the Computers tab.",
  restart: "Restart it by hand or from Action1 once the open apps are closed.",
  threat: "Look at the scan on the computer and quarantine or remove what it found. When the same detection shows on several computers at once it usually has one cause, so check one of them first.",
  antivirus: "Turn Avast back on, or reinstall it, and let it update its definitions.",
  other: "Check it in Action1.",
};

/** What kind of failure a line from the reports repo's model is (lib/model.js words them). */
export function failureKind(text: string): FailureKind {
  if (/^Patch run failed|^Failed \d+ of \d+ patch runs/i.test(text)) return "patch";
  if (/^Not seen for/i.test(text)) return "offline";
  if (/^Restart failed/i.test(text)) return "restart";
  if (/found \d+ (threat|infected)/i.test(text)) return "threat";
  if (/avast|antivirus/i.test(text)) return "antivirus";
  return "other";
}

/**
 * A failure's key in failure_notes: the computer and the failure's text, as
 * generated (data never changes after Sunday). The same text on the same
 * computer a second time gets a #2. Next week's report has the same key for
 * the same problem, so its answer can be reused.
 */
export const failureKey = (device: string, text: string, n = 1) => `${device}\n${text}${n > 1 ? `\n#${n}` : ""}`;

/** The report's failures with what was done about each, in the model's order. */
export function failureList(data: Pick<ReportData, "failures" | "actions"> | null | undefined, notes: FailureNotes = {}): FailureItem[] {
  const list: ReportAction[] = data?.failures ?? data?.actions?.filter((a) => a.failure) ?? [];
  const seen = new Map<string, number>();
  return list.map((a) => {
    const device = String(a.device ?? "");
    const text = String(a.text ?? "");
    const n = (seen.get(`${device}\n${text}`) ?? 0) + 1;
    seen.set(`${device}\n${text}`, n);
    const key = failureKey(device, text, n);
    return { key, device, text, kind: failureKind(text), note: notes[key] ?? null };
  });
}

/** How many failures are still open, from a listed report (no data needed). */
export function openFailures(r: { failure_count: number; failure_notes?: FailureNotes | null }): number {
  return Math.max(0, r.failure_count - Object.keys(r.failure_notes ?? {}).length);
}

/** Notes with these failures marked (status), or reopened (status null). */
export function setNotes(notes: FailureNotes, keys: string[], status: FailureStatus | null, note = "", at = new Date().toISOString()): FailureNotes {
  const out: FailureNotes = { ...notes };
  for (const k of keys) {
    if (!status) delete out[k];
    else out[k] = note.trim() ? { status, note: note.trim().slice(0, 2000), at } : { status, at };
  }
  return out;
}

/** Open failures that were answered on the last report (same computer, same text), with that answer. */
export function fromLastReport(items: FailureItem[], previous: FailureNotes | null | undefined): { key: string; note: FailureNote }[] {
  if (!previous) return [];
  return items.filter((i) => !i.note && previous[i.key]).map((i) => ({ key: i.key, note: previous[i.key]! }));
}

/** Failures grouped by their text (the same problem on several computers), largest group first, keeping order otherwise. */
export function sameProblem(items: FailureItem[]): { text: string; kind: FailureKind; items: FailureItem[] }[] {
  const groups = new Map<string, FailureItem[]>();
  for (const i of items) groups.set(i.text, [...(groups.get(i.text) ?? []), i]);
  return [...groups.entries()].map(([text, list]) => ({ text, kind: list[0]!.kind, items: list })).sort((a, b) => b.items.length - a.items.length);
}
