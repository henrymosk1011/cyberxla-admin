<script lang="ts">
  // A report's Internal tab: what the internal PDF says (failures, other
  // things to review, the numbers, and every computer's detail), read from the
  // model the report was made from, plus a way to work through the failures.
  // None of this is ever on the client's PDF or email.
  import { tick, untrack } from "svelte";
  import db from "$db";
  import Modal from "./Modal.svelte";
  import ReportPill from "./ReportPill.svelte";
  import { messageOf, toast } from "../lib/toast.svelte.ts";
  import { dateTime, shortDate } from "../lib/format.ts";
  import { KIND_HELP, KIND_LABEL, STATUS_LABEL, failureList, fromLastReport, sameProblem, setNotes, type FailureItem } from "../lib/failures.ts";
  import type { StateTone } from "../lib/reports.ts";
  import type { FailureNote, FailureNotes, FailureStatus, Report, ReportContent, ReportDevice, ReportRow } from "../lib/types.ts";

  let { report, content, onchanged, oncomputer, ondownload }: {
    report: Report;
    /** The client report as it stands here, to say which computers are hidden on it. */
    content: ReportContent;
    /** After a save: reload the report. */
    onchanged: () => Promise<void> | void;
    /** Open this computer (by its name on the client report) on the Computers tab. */
    oncomputer: (name: string) => void;
    ondownload: () => void;
  } = $props();

  const data = $derived(report.data ?? null);
  const monthly = $derived(report.period === "monthly");
  const items = $derived(failureList(data, report.failure_notes ?? {}));
  const openItems = $derived(items.filter((i) => !i.note));
  const groups = $derived(sameProblem(items));
  const others = $derived((data?.actions ?? []).filter((a) => !a.failure));
  const rows = $derived(data?.rows ?? []);
  const kpi = $derived(data?.kpi ?? null);

  // The client's report before this one, for answers that carry over (the same
  // problem on the same computer, like a detection that shows every week).
  let previous = $state<Pick<ReportRow, "id" | "period_key" | "failure_notes"> | null>(null);
  const prevFor = $derived(`${report.id}|${report.client_id}|${report.period}|${report.created_at}`);
  $effect(() => {
    void prevFor;
    const r = untrack(() => ({ id: report.id, client_id: report.client_id, period: report.period, created_at: report.created_at }));
    let live = true;
    previous = null;
    db.previousReport(r).then((p) => { if (live) previous = p; }).catch(() => { /* optional: no carry over */ });
    return () => { live = false; };
  });
  const carry = $derived(fromLastReport(items, previous?.failure_notes));

  /** The computer as it is on the client report: its name there and whether it's hidden. Null if it was deleted there. */
  const squash = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
  function onReport(device: string): { name: string; hidden: boolean } | null {
    const row = rows.find((r) => r.name === device);
    const list = content.computers.list;
    const c = (row && list.find((x) => x.id && x.id === row.id)) || list.find((x) => squash(x.name) === squash(device));
    return c ? { name: c.name, hidden: !!c.hidden } : null;
  }
  const knownDevice = (device: string) => rows.some((r) => r.name === device);

  let saving = $state(false);
  async function save(next: FailureNotes, ok: string, focusId?: string) {
    saving = true;
    try {
      // A plain copy: the notes come from live page state.
      await db.updateReport(report.id, { failure_notes: $state.snapshot(next) as FailureNotes });
      toast.success(ok);
      await onchanged();
      if (focusId) {
        await tick();
        document.getElementById(focusId)?.focus();
      }
      return true;
    } catch (e) {
      toast.error(messageOf(e, "Couldn't save. Try again."));
      return false;
    } finally {
      saving = false;
    }
  }

  // Marking: a dialog for the status and a note, for one failure or every open one in a group.
  let dlg = $state<{ list: FailureItem[]; status: FailureStatus; note: string; focus: string } | null>(null);
  async function mark(list: FailureItem[], status: FailureStatus, focus: string) {
    const one = list.length === 1 ? list[0]!.note : null;
    dlg = { list, status: one?.status ?? status, note: one?.note ?? "", focus };
    // Start on the chosen answer (the dialog would otherwise start on its close button).
    await tick();
    (document.querySelector('input[name="fail-status"]:checked') as HTMLInputElement | null)?.focus();
  }
  async function confirmMark() {
    if (!dlg) return;
    const { list, status, note, focus } = dlg;
    const n = list.length;
    const ok = await save(setNotes(report.failure_notes ?? {}, list.map((i) => i.key), status, note),
      n === 1 ? `${list[0]!.device}: ${STATUS_LABEL[status]}.` : `${n} failures marked ${STATUS_LABEL[status].toLowerCase()}.`);
    if (!ok) return;
    // Close first: closing the dialog moves focus, so put it on the failure after.
    dlg = null;
    await tick();
    document.getElementById(focus)?.focus();
  }
  const reopen = (i: FailureItem, focus: string) => save(setNotes(report.failure_notes ?? {}, [i.key], null), `${i.device}: open again.`, focus);
  async function useLast() {
    const at = new Date().toISOString();
    const next: FailureNotes = { ...(report.failure_notes ?? {}) };
    for (const c of carry) next[c.key] = { ...c.note, at };
    await save(next, `${carry.length} ${carry.length === 1 ? "answer" : "answers"} copied from ${previous?.period_key ?? "the last report"}.`, "fail-head");
  }

  const noteTone = (n: FailureNote | null): StateTone => (!n ? "warn" : n.status === "fixed" ? "good" : "muted");
  const noteLabel = (n: FailureNote | null) => (!n ? "Open" : STATUS_LABEL[n.status]);
  const lastAnswer = (c: { note: FailureNote }) => STATUS_LABEL[c.note.status].toLowerCase();
  const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
  const when = (iso: string | null | undefined) => (iso ? dateTime(iso) : "Unknown");
  const day = (ymd: string) => shortDate(`${ymd}T12:00:00Z`);
  const ok = (status: string | undefined) => /^success$/i.test(status ?? "");
  const nOrNa = (v: number | null | undefined) => (v === null || v === undefined ? "n/a" : String(v));
  const runPill = (r: ReportDevice): { label: string; tone: StateTone } =>
    monthly
      ? { label: `${r.okRuns} of ${kpi?.runs ?? r.runResults.length} runs OK`, tone: r.okRuns === (kpi?.runs ?? r.runResults.length) ? "good" : "warn" }
      : ok(r.latest?.status) ? { label: "Run OK", tone: "good" } : { label: r.latest?.status === "No result" ? "No result" : "Run failed", tone: "bad" };
  const STATUS_TONE: Record<string, StateTone> = { good: "good", warn: "warn", bad: "bad", info: "info", lime: "lime" };
  const runFailed = $derived(rows.filter((r) => !ok(r.latest?.status)).length);
  const scanDate = (iso: string) => shortDate(iso);
  // Failures numbered for focus after a save (fail-0, fail-1, ...).
  const idOf = (i: FailureItem) => `fail-${items.indexOf(i)}`;
</script>

<div class="internal">
  <section class="card intro">
    <div class="card-head">
      <h2>Internal</h2>
      <button type="button" class="btn sm" onclick={ondownload}>Download internal PDF</button>
    </div>
    <p class="hint">For you only: never on the client's PDF or email. It's what the Sunday run found in Action1{data?.asOf ? ` on ${dateTime(data.asOf)}` : ""}{!monthly && data?.latestRunDate ? `, for the patch window on ${shortDate(data.latestRunDate)}` : ""}. Edits on the other tabs change only what the client sees.</p>
    {#if kpi}
      <dl class="kpis">
        <div><dt>Computers</dt><dd>{kpi.n}</dd></div>
        {#if monthly}
          <div><dt>Run success</dt><dd>{kpi.monthRate}%</dd></div>
          <div><dt>Had a failure</dt><dd>{kpi.n - kpi.perfectDevices}</dd></div>
        {:else}
          <div><dt>Run OK</dt><dd>{kpi.patched}</dd></div>
          <div><dt>Run failed</dt><dd>{runFailed}</dd></div>
        {/if}
        <div><dt>Pending updates</dt><dd>{kpi.pending}</dd></div>
        <div><dt>Critical CVEs, typical computer</dt><dd>{nOrNa(kpi.typicalCritical)}</dd></div>
        <div><dt>High CVEs, typical computer</dt><dd>{nOrNa(kpi.typicalHigh)}</dd></div>
      </dl>
    {/if}
  </section>

  {#if !data}
    <section class="card"><p class="muted">No internal detail was saved with this report.</p></section>
  {:else}
    <section class="card" aria-labelledby="fail-head">
      <div class="card-head">
        <h2 id="fail-head" tabindex="-1">Failures to check</h2>
        <span class="sub">{items.length ? (openItems.length ? `${openItems.length} open of ${items.length}` : `All ${items.length} checked`) : "None"}</span>
      </div>
      {#if !items.length}
        <p class="muted">Nothing failed this period.</p>
      {:else}
        <p class="hint">Mark each one Fixed or Not a problem once you've looked at it, with a note for the record. The Reports list counts only the open ones. Your answers are internal and can change any time, even after the report is sent.</p>
        {#if carry.length && previous}
          <div class="carry" role="note">
            <p><strong>{plural(carry.length, "of these was", "of these were")} answered on the last report ({previous.period_key}).</strong> The same problem on the same computer: {carry.length === 1 ? `it was marked ${lastAnswer(carry[0]!)}` : "copy each answer and its note"}.</p>
            <button type="button" class="btn sm" disabled={saving} onclick={useLast}>Use the same {carry.length === 1 ? "answer" : "answers"}</button>
          </div>
        {/if}
        {#if !openItems.length}
          <p class="allok" role="status">Every failure on this report has been checked.</p>
        {/if}
        <ul class="groups">
          {#each groups as g, gi (g.text)}
            {@const open = g.items.filter((i) => !i.note)}
            <li class="group">
              <div class="ghead">
                <p class="kind">{KIND_LABEL[g.kind]}{g.items.length > 1 ? ` · ${g.items.length} computers` : ""}</p>
                <h3>{g.text}</h3>
                <details class="how">
                  <summary>How to fix</summary>
                  <p>{KIND_HELP[g.kind]}</p>
                </details>
                {#if open.length > 1}
                  <div class="gacts">
                    <button type="button" class="btn sm" disabled={saving} onclick={() => mark(open, "fixed", `grp-${gi}`)}>Mark all {open.length} fixed</button>
                    <button type="button" class="btn sm ghost" disabled={saving} onclick={() => mark(open, "ok", `grp-${gi}`)}>All {open.length} not a problem</button>
                  </div>
                {/if}
              </div>
              <ul class="fails" id="grp-{gi}" tabindex="-1" aria-label="{g.text}: computers">
                {#each g.items as i (i.key)}
                  {@const where = onReport(i.device)}
                  <li class="fail" id={idOf(i)} tabindex="-1">
                    <div class="who">
                      <strong>{i.device}</strong>
                      {#if where?.hidden}<span class="tag">Hidden on the client report</span>{:else if !where && knownDevice(i.device)}<span class="tag">Not on the client report</span>{/if}
                    </div>
                    <div class="state"><ReportPill label={noteLabel(i.note)} tone={noteTone(i.note)} /></div>
                    {#if i.note}
                      <p class="said">{i.note.note ? i.note.note : "No note."}{#if i.note.at}<span class="muted">{" · "}{dateTime(i.note.at)}</span>{/if}</p>
                    {/if}
                    <div class="acts">
                      {#if i.note}
                        <button type="button" class="btn sm ghost" disabled={saving} onclick={() => mark([i], i.note!.status, idOf(i))}>Edit<span class="sr-only">{" "}the answer for {i.device}</span></button>
                        <button type="button" class="btn sm ghost" disabled={saving} onclick={() => reopen(i, idOf(i))}>Reopen<span class="sr-only">{" "}{i.device}</span></button>
                      {:else}
                        <button type="button" class="btn sm" disabled={saving} onclick={() => mark([i], "fixed", idOf(i))}>Fixed<span class="sr-only">: {i.device}</span></button>
                        <button type="button" class="btn sm ghost" disabled={saving} onclick={() => mark([i], "ok", idOf(i))}>Not a problem<span class="sr-only">: {i.device}</span></button>
                      {/if}
                      {#if where}<button type="button" class="btn sm ghost" onclick={() => oncomputer(where.name)}>Edit on the report<span class="sr-only">: {where.name}</span></button>{/if}
                    </div>
                  </li>
                {/each}
              </ul>
            </li>
          {/each}
        </ul>
      {/if}
    </section>

    {#if others.length}
      <section class="card">
        <div class="card-head"><h2>Other things to review</h2><span class="sub">{others.length}</span></div>
        <p class="hint">On the internal PDF too. These don't count as failures.</p>
        <ul class="others">
          {#each others as a, i (i)}
            <li>
              <ReportPill label={a.tone === "warn" ? "Review" : "Note"} tone={a.tone === "warn" ? "warn" : "info"} />
              <strong>{a.device}</strong>
              <span>{a.text}</span>
            </li>
          {/each}
        </ul>
      </section>
    {/if}

    {#if data.scans !== undefined}
      <section class="card">
        <div class="card-head"><h2>Antivirus and malware scans</h2></div>
        {#if data.scans}
          <p class="hint">{data.scans.checked} of {data.scans.computers} computers answered the check run {day(data.scans.run.date)}. Avast on and current on {data.scans.avastOk}. Avast weekly scan in the last 8 days on {data.scans.avScanRecent ?? 0}. Microsoft Safety Scanner in the last 8 days on {data.scans.msRecent ?? 0}. Malwarebytes (monthly) in the last 35 days on {data.scans.mbRecent}. Each computer's detail is below.</p>
        {:else}
          <p class="muted">No antivirus check results with this report. They come from the weekly read only check in Action1 (Scan status workflow).</p>
        {/if}
      </section>
    {/if}

    {#if data.unifi}
      {@const u = data.unifi}
      <section class="card">
        <div class="card-head"><h2>Network (UniFi)</h2></div>
        {#if u.error}
          <p class="muted">UniFi couldn't be read on Sunday: {u.error}</p>
        {:else if !u.found}
          <p class="muted">UniFi had no console named "{u.console}" on Sunday.</p>
        {:else}
          <p class="hint">{u.console}: {plural(u.devices.length, "device", "devices")}. {u.updates.length ? `Updated this period: ${u.updates.map((x) => `${x.isConsole ? "router" : x.name} ${x.from} to ${x.to} (${shortDate(x.at)})`).join("; ")}.` : "No UniFi software updates this period."} The UniFi tab has the current status.</p>
        {/if}
      </section>
    {/if}

    <section class="card">
      <div class="card-head"><h2>Computers</h2><span class="sub">{rows.length}</span></div>
      <p class="hint">Everything Action1 reported for each computer. Open one for its detail.</p>
      <ul class="devs">
        {#each rows as r, ri (r.id ?? ri)}
          {@const rp = runPill(r)}
          {@const where = onReport(r.name)}
          <li>
            <details>
              <summary>
                <strong>{r.name}</strong>
                <ReportPill label={rp.label} tone={rp.tone} />
                <span class="muted">{nOrNa(r.pending)} pending · {nOrNa(r.cveCritical)} critical · {nOrNa(r.cveHigh)} high CVEs{where?.hidden ? " · hidden on the client report" : !where ? " · not on the client report" : ""}</span>
              </summary>
              <div class="dev">
                <dl class="facts2">
                  <div><dt>Status</dt><dd><ReportPill label={r.status} tone={STATUS_TONE[r.tone] ?? "muted"} /></dd></div>
                  {#if r.host}<div><dt>Computer name</dt><dd>{r.host}</dd></div>{/if}
                  <div><dt>User</dt><dd>{r.user || "None"}</dd></div>
                  <div><dt>Windows</dt><dd>{r.os || "Unknown"}</dd></div>
                  <div><dt>Last seen</dt><dd>{when(r.lastSeen)}{r.daysSilent !== null && r.daysSilent > 3 ? ` (${r.daysSilent} days ago)` : ""}</dd></div>
                  <div><dt>Last boot</dt><dd>{when(r.lastBoot)}</dd></div>
                  <div><dt>Restart after the run</dt><dd>{r.reboot ? `${r.reboot.status}${r.reboot.description && !ok(r.reboot.status) ? `: ${r.reboot.description}` : ""}` : "None this run"}</dd></div>
                  <div><dt>Restart still needed</dt><dd>{r.rebootRequired ? "Yes" : "No"}</dd></div>
                </dl>

                <div class="block">
                  <h4>{monthly ? "Patch runs" : "Patch run"}</h4>
                  <ul class="lines">
                    {#each monthly ? r.runResults : [r.latest] as run, k (k)}
                      {#if run}
                        <li>
                          <span class:bad={!ok(run.status)}>{run.date ? `${day(run.date)}: ` : ""}{run.status}</span>{#if !ok(run.status) || run.firstTry}<span class="muted">{" · "}{run.description}</span>{/if}
                          {#if run.failedUpdates?.length}
                            <ul class="sub">{#each run.failedUpdates as f, j (j)}<li><span class="bad">Failed:</span> {f.name}{#if f.reason}<span class="muted">{" · "}{f.reason}</span>{/if}</li>{/each}</ul>
                          {:else if !ok(run.status) && run.failed?.length}
                            <ul class="sub">{#each run.failed as f, j (j)}<li>{f}</li>{/each}</ul>
                          {/if}
                          {#if run.firstTry}<p class="muted">First try failed on {run.firstTry.failedUpdates.map((f) => f.name).join(", ")}; a rerun installed it.</p>{/if}
                          {#if run.reruns?.length}
                            <ul class="sub">{#each run.reruns as x, j (j)}<li>Rerun {day(x.date)}: {x.status}{x.installed.length ? ` · installed ${x.installed.join(", ")}` : ""}{x.failed.length ? ` · failed ${x.failed.join(", ")}` : ""}</li>{/each}</ul>
                          {/if}
                        </li>
                      {/if}
                    {/each}
                  </ul>
                </div>

                <div class="block">
                  <h4>Installed ({r.installCount})</h4>
                  {#if r.installed.length}
                    <ul class="lines">{#each r.installed as u, j (j)}<li>{u.name}{#if (u.count ?? 1) > 1}<span class="muted">{` (${u.count} times)`}</span>{/if}{#if u.severity && u.severity !== "Unspecified"}<span class="muted">{" · "}{u.severity}</span>{/if}</li>{/each}</ul>
                  {:else}<p class="muted">None</p>{/if}
                </div>

                <div class="block">
                  <h4>Missing updates ({nOrNa(r.pending)})</h4>
                  {#if r.missing.length}
                    <ul class="lines">{#each r.missing as u, j (j)}<li>{u.name}<span class="muted">{[u.update_type, u.severity && u.severity !== "Unspecified" ? u.severity : null, u.approval_status, u.sla_status, u.sla_deadline ? `due ${u.sla_deadline}` : null].filter(Boolean).map((x) => ` · ${x}`).join("")}</span></li>{/each}</ul>
                  {:else}<p class="muted">None</p>{/if}
                </div>

                <div class="block">
                  <h4>Top CVEs ({nOrNa(r.cveTotal)} total)</h4>
                  {#if r.topCves.length}
                    <ul class="lines">{#each r.topCves as c, j (j)}<li><span class="mono">{c.cve_id}</span> <strong>{c.cvss}</strong> {c.product}{#if c.kev === "Yes"}<span class="bad">{" · "}known exploited</span>{/if}{#if c.remediation_status}<span class="muted">{" · "}{c.remediation_status}</span>{/if}</li>{/each}</ul>
                  {:else}<p class="muted">None</p>{/if}
                </div>

                {#if r.scan !== undefined}
                  <div class="block">
                    <h4>Antivirus and malware</h4>
                    {#if r.scan}
                      {@const s = r.scan}
                      <dl class="facts2">
                        <div><dt>Avast</dt><dd>{!s.avast ? "Not listed by Windows" : !s.avast.on ? "Turned off" : !s.avast.current ? "On, definitions out of date" : "On and current"}</dd></div>
                        <div><dt>Avast scan</dt><dd>{s.avastReport ? `${scanDate(s.avastReport.at)}, ${s.avastReport.infected ? `${s.avastReport.infected} infected` : "clean"}` : "None yet"}</dd></div>
                        <div><dt>Microsoft Safety Scanner</dt><dd>{s.msert ? `${scanDate(s.msert.at)}, ${s.msert.threats ? `${s.msert.threats} found${s.msert.names.length ? ` (${s.msert.names.join("; ")})` : ""}` : "clean"}` : "None yet"}</dd></div>
                        <div><dt>Malwarebytes</dt><dd>{!s.mb.installed ? "Not installed" : s.mb.last ? `${scanDate(s.mb.last.at)}, ${s.mb.last.threats ? `${s.mb.last.threats} found` : s.mb.last.result || "done"}` : "No scans saved"}</dd></div>
                      </dl>
                      {#if s.attention.length}<ul class="lines">{#each s.attention as a, j (j)}<li>{a}</li>{/each}</ul>{/if}
                    {:else}
                      <p class="muted">{r.scanCheck && /error|fail/i.test(r.scanCheck.status) ? `The check failed on this computer${r.scanCheck.description ? ` (${r.scanCheck.description})` : ""}.` : r.scanCheck && !ok(r.scanCheck.status) ? "The computer was off when the check ran." : "No check result (computer off or not checked yet)."}</p>
                    {/if}
                  </div>
                {/if}

                {#if where}<div><button type="button" class="btn sm ghost" onclick={() => oncomputer(where.name)}>Edit on the report<span class="sr-only">: {where.name}</span></button></div>{/if}
              </div>
            </details>
          </li>
        {/each}
      </ul>
    </section>
  {/if}
</div>

<Modal open={!!dlg} title={dlg && dlg.list.length > 1 ? `${dlg.list.length} computers` : (dlg?.list[0]?.device ?? "")} onclose={() => (dlg = null)} persistent={!!dlg?.note.trim()}>
  {#if dlg}
    <form class="mark" onsubmit={(e) => { e.preventDefault(); confirmMark(); }}>
      <p class="what">{dlg.list[0]?.text}</p>
      {#if dlg.list.length > 1}<p class="hint">On {dlg.list.map((i) => i.device).join(", ")}.</p>{/if}
      <fieldset>
        <legend class="eyebrow">What you found</legend>
        <label class="opt"><input type="radio" name="fail-status" value="fixed" bind:group={dlg.status} /> Fixed <span class="muted">it's been dealt with</span></label>
        <label class="opt"><input type="radio" name="fail-status" value="ok" bind:group={dlg.status} /> Not a problem <span class="muted">expected, or nothing to do</span></label>
      </fieldset>
      <div class="field">
        <label for="fail-note">Note (optional)</label>
        <textarea id="fail-note" class="input" rows="3" maxlength="2000" bind:value={dlg.note} aria-describedby="fail-note-h"></textarea>
        <span id="fail-note-h" class="hint">For your records only. For example: Reran it from Action1 on Monday and it installed.</span>
      </div>
      <div class="row">
        <button type="button" class="btn ghost" onclick={() => (dlg = null)}>Cancel</button>
        <button type="submit" class="btn primary" disabled={saving}>{saving ? "Saving…" : "Save"}</button>
      </div>
    </form>
  {/if}
</Modal>

<style>
  .internal { display: flex; flex-direction: column; gap: 16px; }
  .card { display: flex; flex-direction: column; gap: 12px; }
  .card-head { margin-bottom: 0; flex-wrap: wrap; gap: 8px; }
  .hint { font-size: var(--fs-xs); color: var(--muted); }
  [tabindex="-1"]:focus { outline: none; }
  [tabindex="-1"]:focus-visible { outline: 2px solid var(--lime); outline-offset: 2px; border-radius: var(--radius-sm); }
  .kpis { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 10px; margin-bottom: 16px; }
  .kpis div { border: 1px solid var(--line); border-radius: var(--radius-md); padding: 10px 12px; min-width: 0; }
  .kpis dt { font-size: var(--fs-xs); color: var(--text-2); }
  .kpis dd { font-size: var(--fs-lg); font-weight: 650; font-variant-numeric: tabular-nums; }
  .carry { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px 12px; padding: 12px 14px; border: 1px solid var(--line-2); border-radius: var(--radius-md); background: var(--surface-2); font-size: var(--fs-md); }
  .carry p { flex: 1 1 260px; color: var(--text-2); }
  .carry strong { color: var(--text); }
  .allok { font-size: var(--fs-md); color: var(--text-2); }
  .groups { list-style: none; display: flex; flex-direction: column; gap: 12px; }
  .group { border: 1px solid var(--line); border-radius: var(--radius-md); overflow: hidden; }
  .ghead { padding: 12px 14px; display: flex; flex-direction: column; gap: 6px; background: var(--surface-2); }
  .ghead h3 { font-size: var(--fs-base); font-weight: 600; overflow-wrap: anywhere; }
  .kind { font-size: var(--fs-xs); font-weight: 600; letter-spacing: 0.06em; text-transform: uppercase; color: var(--text-2); }
  .how summary { cursor: pointer; font-size: var(--fs-sm); color: var(--lime); width: fit-content; }
  .how p { margin-top: 4px; font-size: var(--fs-sm); color: var(--text-2); max-width: 70ch; }
  .gacts { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 2px; }
  .fails { list-style: none; }
  .fail { display: grid; grid-template-columns: minmax(0, 1fr) auto; grid-template-areas: "who state" "said said" "acts acts"; gap: 6px 12px; padding: 12px 14px; border-top: 1px solid var(--line); }
  .who { grid-area: who; display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 10px; min-width: 0; }
  .who strong { overflow-wrap: anywhere; }
  .state { grid-area: state; }
  .said { grid-area: said; font-size: var(--fs-md); color: var(--text-2); overflow-wrap: anywhere; }
  .fail .acts { grid-area: acts; display: flex; flex-wrap: wrap; gap: 6px; }
  .tag { font-size: var(--fs-xs); color: var(--text-2); border: 1px solid var(--line-2); border-radius: var(--radius-pill); padding: 1px 8px; }
  .others { list-style: none; display: flex; flex-direction: column; }
  .others li { display: grid; grid-template-columns: 90px minmax(0, 160px) minmax(0, 1fr); gap: 6px 12px; align-items: baseline; padding: 8px 0; border-top: 1px solid var(--line); font-size: var(--fs-md); }
  .others li:first-child { border-top: 0; }
  .others span { color: var(--text-2); overflow-wrap: anywhere; }
  .devs { list-style: none; display: flex; flex-direction: column; gap: 8px; }
  .devs > li { border: 1px solid var(--line); border-radius: var(--radius-md); }
  .devs summary { cursor: pointer; padding: 12px 14px; display: flex; flex-wrap: wrap; gap: 4px 12px; align-items: baseline; }
  .devs summary .muted { font-size: var(--fs-sm); }
  .dev { padding: 4px 14px 14px; display: flex; flex-direction: column; gap: 14px; }
  .facts2 { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px 20px; }
  .facts2 div { min-width: 0; }
  .facts2 dt { font-size: var(--fs-xs); color: var(--muted); margin-bottom: 2px; }
  .facts2 dd { font-size: var(--fs-md); overflow-wrap: anywhere; }
  .block { display: flex; flex-direction: column; gap: 6px; border-top: 1px solid var(--line); padding-top: 12px; }
  h4 { font-size: var(--fs-xs); font-weight: 600; letter-spacing: 0.06em; text-transform: uppercase; color: var(--text-2); }
  .lines { list-style: none; display: flex; flex-direction: column; gap: 4px; font-size: var(--fs-md); overflow-wrap: anywhere; }
  .lines .sub { margin-top: 4px; padding-left: 14px; list-style: disc; font-size: var(--fs-sm); }
  .bad { color: var(--critical); }
  .mono { font-family: var(--mono); font-size: var(--fs-xs); }
  .mark { display: flex; flex-direction: column; gap: 16px; }
  .mark .what { font-weight: 600; overflow-wrap: anywhere; }
  .mark fieldset { border: 0; padding: 0; margin: 0; display: flex; flex-direction: column; gap: 8px; }
  .mark legend { margin-bottom: 8px; padding: 0; }
  .opt { display: flex; align-items: center; flex-wrap: wrap; gap: 4px 9px; font-size: var(--fs-md); cursor: pointer; min-height: 32px; }
  .opt .muted { font-size: var(--fs-sm); }
  .field { display: flex; flex-direction: column; gap: 6px; }
  .input { width: 100%; }
  .row { display: flex; justify-content: flex-end; gap: 8px; }
  @media (max-width: 640px) {
    .kpis { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .facts2 { grid-template-columns: 1fr; }
    .others li { grid-template-columns: 1fr; }
  }
</style>
