<script lang="ts">
  // The reports workspace. Each Sunday's drafts are a review queue: the stages
  // run across the top in the order you work through them (needs a look,
  // scheduled, on hold, sent); the reports at the chosen stage are on the left;
  // the open report, with its next step, its editors and its preview, is on
  // the right. Nothing opens on another page.
  import db from "$db";
  import Confirm from "../components/Confirm.svelte";
  import Menu, { type MenuItem } from "../components/Menu.svelte";
  import EmptyState from "../components/EmptyState.svelte";
  import StageBar from "../components/StageBar.svelte";
  import LoadState from "../components/LoadState.svelte";
  import ReportDetail from "./ReportDetail.svelte";
  import { arrival } from "../lib/nav.svelte.ts";
  import { messageOf, toast } from "../lib/toast.svelte.ts";
  import { dateTime } from "../lib/format.ts";
  import { by, text } from "../lib/sort.ts";
  import { periodLabel, reportActions, thisWeek } from "../lib/reports.ts";
  import { REPORT_STAGES, reportNote, reportStage, sendSummary, type ReportStage } from "../lib/reportsFlow.ts";
  import { reportsView as v } from "../lib/view.svelte.ts";
  import type { Client, ReportRow, ReportSettings } from "../lib/types.ts";

  let { clients, selected = null, stage = "", tab = "" }: {
    clients: Client[];
    /** The report in the address, if one is. */
    selected?: string | null;
    /** The stage in the address, if one is. */
    stage?: string;
    /** The tab the address asks the open report for (?tab=internal). */
    tab?: string;
  } = $props();

  const SORTS = [
    { key: "send", label: "Send time" },
    { key: "client", label: "Client" },
    { key: "made", label: "Newest made" },
  ];

  let rows = $state<ReportRow[]>([]);
  let settings = $state<ReportSettings | null>(null);
  let loaded = $state(false);
  let loadError = $state("");
  let busy = $state(false);
  let now = $state(Date.now());
  let confirm: Confirm;

  // Two panes need room. Below this the list and the record take turns.
  let wide = $state(matchMedia("(min-width: 1100px)").matches);
  $effect(() => {
    const mq = matchMedia("(min-width: 1100px)");
    const on = () => (wide = mq.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  });

  async function load() {
    try {
      [rows, settings] = await Promise.all([db.reports(), db.reportSettings()]);
      now = Date.now();
      loaded = true;
      loadError = "";
    } catch (e) {
      const m = messageOf(e, "Check your connection and try again.");
      if (!loaded) loadError = m;
      else toast.error(`Couldn't refresh reports. ${m}`);
    }
  }
  $effect(() => {
    load();
    let pending: ReturnType<typeof setTimeout> | undefined;
    const unsub = db.subscribeReports(() => {
      clearTimeout(pending);
      pending = setTimeout(load, 300);
    });
    const tick = setInterval(() => (now = Date.now()), 30_000);
    return () => { unsub(); clearInterval(tick); clearTimeout(pending); };
  });

  const isStage = (s: string): s is ReportStage => REPORT_STAGES.some((x) => x.key === s);
  const stageOf = (r: ReportRow) => reportStage(r, now);
  const counts = $derived(Object.fromEntries(REPORT_STAGES.map((s) => [s.key, rows.filter((r) => stageOf(r) === s.key).length])) as Record<ReportStage, number>);
  // Reads the list every time, so it follows the open report when a reload moves it to another stage.
  const sel = $derived(rows.find((r) => r.id === selected) ?? null);
  // The stage showing: the open report's own, else the one asked for, else where you were, else the first with work in it.
  const at = $derived<ReportStage>(sel ? stageOf(sel) : isStage(stage) ? stage : isStage(v.stage) ? v.stage : REPORT_STAGES.find((s) => !s.closed && counts[s.key])?.key ?? "look");
  $effect(() => { v.stage = at; });
  const here = $derived(REPORT_STAGES.find((s) => s.key === at)!);

  const q = $derived(v.q.trim().toLowerCase());
  const time = (s: string | null) => (s ? Date.parse(s) || 0 : 0);
  const order = $derived.by(() => {
    // What is still to send reads soonest first; what is finished reads newest first.
    const ahead = !q && (at === "look" || at === "scheduled" || at === "held");
    const send = (a: ReportRow, b: ReportRow) => (ahead ? 1 : -1) * (time(a.sent_at ?? a.send_at) - time(b.sent_at ?? b.send_at));
    const name = (a: ReportRow, b: ReportRow) => text(a.client_name, b.client_name);
    if (v.sort === "client") return by<ReportRow>(name, send);
    if (v.sort === "made") return by<ReportRow>((a, b) => time(b.created_at) - time(a.created_at), name);
    return by<ReportRow>(send, name);
  });
  const shown = $derived((q
    ? rows.filter((r) => r.client_name.toLowerCase().includes(q) || periodLabel(r).toLowerCase().includes(q))
    : rows.filter((r) => stageOf(r) === at)).slice().sort(order));
  $effect(() => { v.order = shown.map((r) => r.id); });

  // A report with unsaved edits stays open until they are saved or let go,
  // whatever happens to the list around it.
  let editing = $state<string | null>(null);
  const dirtyFor = (id: string) => (dirty: boolean) => {
    if (dirty) editing = id;
    else if (editing === id) editing = null;
  };
  // On a wide screen a stage always has a report open: the first one, until you pick another.
  const openId = $derived(selected ?? editing ?? (wide ? shown[0]?.id ?? null : null));

  // When the open report moves on by itself (it was held, sent or archived, so
  // the next one in the stage takes its place), keep the keyboard in the pane.
  let pane = $state<HTMLElement | null>(null);
  let wasOpen: string | null = null;
  // A button that goes busy lets go of the focus without it landing anywhere, so remember where it last was.
  let inPane = false;
  $effect(() => {
    const on = (e: FocusEvent) => (inPane = !!pane?.contains(e.target as Node));
    document.addEventListener("focusin", on);
    return () => document.removeEventListener("focusin", on);
  });
  $effect.pre(() => {
    const next = openId;
    const a = document.activeElement;
    if (wasOpen && next && next !== wasOpen && !selected && inPane && (!a || a === document.body || pane?.contains(a))) arrival.pending = true;
    wasOpen = next;
  });

  const tabs = $derived(REPORT_STAGES.filter((s) => s.key !== "tests" || counts.tests || at === "tests")
    .map((s) => ({ key: s.key, label: s.label, count: counts[s.key], href: `#/reports?stage=${s.key}`, closed: s.closed })));
  const summary = $derived(sendSummary(rows, now, settings?.generate_time.slice(0, 5)));
  const reporting = $derived(clients.filter((c) => c.reports_enabled).length);

  const line = (r: ReportRow) => [q ? REPORT_STAGES.find((s) => s.key === stageOf(r))!.label : "", periodLabel(r)].filter(Boolean).join(" · ");
  const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

  // The page title takes focus on arrival, unless a report is open: then its name does.
  function heading(el: HTMLElement) {
    el.tabIndex = -1;
    if (!selected && arrival.pending) { arrival.pending = false; el.focus({ preventScroll: true }); }
  }

  async function act(fn: () => Promise<unknown>, ok: string) {
    busy = true;
    try {
      await fn();
      toast.success(ok);
    } catch (e) {
      toast.error(messageOf(e, "That didn't go through. Try again."));
    } finally {
      busy = false;
      await load();
    }
  }

  // --- Every report at once. Each is in the page menu, and at the head of the stage it applies to. ---
  const week = $derived(thisWeek(rows, now));
  const tests = $derived(rows.filter((r) => !r.cleared_at && r.is_test && r.status !== "sending"));
  const inStage = (list: ReportRow[]) => (q ? [] : shown.filter((r) => list.includes(r)));
  const holdable = $derived(inStage(week.toHold));
  const resumable = $derived(inStage(week.toResume));
  const archivable = $derived(q ? [] : shown.filter((r) => reportActions(r, now).clear));
  const restorable = $derived(q || at !== "archived" ? [] : shown);
  const deletable = $derived(restorable.filter((r) => reportActions(r, now).remove));

  async function holdAll(list: ReportRow[]) {
    const n = list.length;
    if (!(await confirm.ask({ title: `Hold ${plural(n, "report", "reports")}?`, body: n === week.toHold.length ? "Nothing scheduled this week sends until you resume it." : "They won't send until you resume them.", action: "Hold all" }))) return;
    await act(async () => db.moveReports(list.map((r) => r.id), "scheduled", "held"), `${plural(n, "report is", "reports are")} on hold.`);
  }
  async function resumeAll(list: ReportRow[]) {
    const n = list.length;
    if (!(await confirm.ask({ title: `Resume ${plural(n, "report", "reports")}?`, body: `They send at their scheduled time${settings?.mode === "live" ? ", to clients" : ", to you only (preview mode)"}.`, action: "Resume all" }))) return;
    await act(async () => db.moveReports(list.map((r) => r.id), "held", "scheduled"), `${plural(n, "report is", "reports are")} scheduled.`);
  }
  async function archiveTests() {
    const n = tests.length;
    if (!(await confirm.ask({ title: `Archive ${plural(n, "test report", "test reports")}?`, body: "They leave the list now (find them under Archived). Test reports delete themselves a week after they're made.", action: "Archive" }))) return;
    await act(() => db.clearReports(tests.map((r) => r.id), true), `${plural(n, "test report is", "test reports are")} archived.`);
  }
  async function archiveAll(list: ReportRow[]) {
    const n = list.length;
    if (!(await confirm.ask({ title: `Archive ${plural(n, "report", "reports")}?`, body: "They leave the list now. Nothing is deleted: find them under Archived, where Restore brings them back.", action: "Archive" }))) return;
    await act(() => db.clearReports(list.map((r) => r.id), true), `${plural(n, "report is", "reports are")} archived. Find them under Archived.`);
  }
  const restoreAll = (list: ReportRow[]) => act(() => db.clearReports(list.map((r) => r.id), false), `${plural(list.length, "report is", "reports are")} back on the list.`);
  async function deleteAll(list: ReportRow[]) {
    const n = list.length;
    if (!(await confirm.ask({ title: `Delete ${plural(n, "report", "reports")} for good?`, body: `This removes ${n === 1 ? "the report and its PDFs" : "the reports and their PDFs"} for good. It can't be undone. The record in Activity stays.`, action: "Delete", danger: true }))) return;
    await act(() => db.deleteReports(list.map((r) => r.id)), `${plural(n, "report is", "reports are")} deleted.`);
  }

  const menu = $derived<MenuItem[]>([
    { label: `Hold all this week${week.toHold.length ? ` (${week.toHold.length})` : ""}`, hint: "Nothing scheduled sends until you resume it", disabled: busy || !week.toHold.length, onselect: () => holdAll(week.toHold) },
    { label: `Resume all${week.toResume.length ? ` (${week.toResume.length})` : ""}`, hint: "Everything on hold sends at its scheduled time", disabled: busy || !week.toResume.length, onselect: () => resumeAll(week.toResume) },
    { label: `Archive test reports${tests.length ? ` (${tests.length})` : ""}`, hint: "Takes them off the list", disabled: busy || !tests.length, onselect: archiveTests },
    { label: "Report settings", hint: "Send time, preview or live, the review email", onselect: () => (location.hash = "#/reports/settings") },
  ]);
</script>

<div class="ws" class:has-record={!!selected || !!editing}>
  <header class="ws-head">
    <div class="ws-titles">
      <h1 use:heading>Reports</h1>
      {#if loaded}<p class="sub">{summary}</p>{/if}
      {#if settings}
        <!-- The mode is a status, with the way to change it beside it. -->
        <p class="mode" class:live={settings.mode === "live"}>
          <i aria-hidden="true"></i>
          <span>{settings.mode === "live" ? "Live: reports go to clients" : "Preview: reports go to you only"}</span>
          <a href="#/reports/settings">Change</a>
        </p>
      {/if}
    </div>
    <div class="ws-tools">
      {#if rows.length}<input class="input search" type="search" placeholder="Search reports" aria-label="Search reports by client or period" bind:value={v.q} />{/if}
      {#if loaded}<Menu label="More actions for reports" items={menu} />{/if}
    </div>
  </header>

  {#if !loaded}
    <div class="ws-wait"><LoadState error={loadError} what="reports" onretry={() => { loadError = ""; load(); }} /></div>
  {:else if !rows.length && !selected}
    <div class="ws-blank">
      <EmptyState title="No reports yet" text={reporting ? `Reports are on for ${plural(reporting, "client", "clients")}. The first drafts arrive on Sunday, ready to review here.` : "Turn reports on for a client (on the client's page), and drafts arrive on Sunday."}>
        {#if !reporting}<a class="btn primary" href="#/clients">Go to clients</a>{/if}
        <a class="btn" href="#/reports/settings">Report settings</a>
      </EmptyState>
    </div>
  {:else}
    <div class="ws-stages">
      <StageBar label="Report stages" {tabs} value={q ? "" : at} flow onpick={() => (v.q = "")} />
    </div>
    <div class="ws-body">
      <section class="ws-list" aria-label={q ? "Search results" : `${here.label} reports`}>
        <div class="ws-listhead">
          {#if q}
            <p class="hint">{shown.length} {shown.length === 1 ? "report matches" : "reports match"} “{v.q.trim()}” across every stage.</p>
            <div class="bar"><button class="linkbtn" onclick={() => (v.q = "")}>Clear search</button></div>
          {:else}
            <p class="hint">{here.hint}</p>
            {#if (at === "look" || at === "scheduled") && holdable.length > 1}
              <button class="btn sm" disabled={busy} onclick={() => holdAll(holdable)}>{holdable.length === shown.length ? `Hold all ${holdable.length}` : `Hold the ${holdable.length} scheduled`}</button>
            {:else if at === "held" && resumable.length > 1}
              <button class="btn sm" disabled={busy} onclick={() => resumeAll(resumable)}>Resume all {resumable.length}</button>
            {:else if at === "tests" && tests.length > 1}
              <button class="btn sm" disabled={busy} onclick={archiveTests}>Archive all {tests.length}</button>
            {:else if at === "archived" && restorable.length > 1}
              <div class="bulk">
                <button class="btn sm" disabled={busy} onclick={() => restoreAll(restorable)}>Restore all {restorable.length}</button>
                {#if deletable.length}<button class="btn sm ghost danger" disabled={busy} onclick={() => deleteAll(deletable)}>Delete all {deletable.length}</button>{/if}
              </div>
            {:else if (at === "sent" || at === "held" || at === "look") && archivable.length > 1}
              <button class="btn sm" disabled={busy} onclick={() => archiveAll(archivable)}>{archivable.length === shown.length ? `Archive all ${archivable.length}` : `Archive the ${archivable.length} finished`}</button>
            {/if}
            {#if shown.length > 1}
              <div class="bar">
                <span class="num">{shown.length} reports</span>
                <label>Sort <select aria-label="Sort reports" bind:value={v.sort}>{#each SORTS as s (s.key)}<option value={s.key}>{s.label}</option>{/each}</select></label>
              </div>
            {/if}
          {/if}
        </div>
        {#if shown.length}
          <ul class="ws-rows">
            {#each shown as r (r.id)}
              {@const note = reportNote(r, now)}
              <li class="ws-row">
                <a href="#/reports/{r.id}" aria-current={openId === r.id ? "true" : undefined}>
                  <span class="nm">{r.client_name}{#if r.is_test && (q || at !== "tests")}{" "}<span class="tag warn test">Test</span>{/if}</span>
                  <span class="sb">{line(r)}</span>
                  <span class="rt">
                    {#if note}<span class="tag {note.tone}">{note.text}</span>{/if}
                    <span><span class="sr-only">{r.status === "sent" ? "Sent" : "Send time"} </span>{dateTime(r.status === "sent" ? r.sent_at ?? r.send_at : r.send_at)}</span>
                  </span>
                </a>
              </li>
            {/each}
          </ul>
        {:else}
          <div class="ws-none">
            <p>{q ? "No reports match." : here.empty}</p>
            {#if !q && at === "look" && counts.scheduled}<a class="btn sm" href="#/reports?stage=scheduled">See what is scheduled</a>{/if}
            {#if !q && at === "scheduled" && counts.look}<a class="btn sm" href="#/reports?stage=look">See what needs a look</a>{/if}
          </div>
        {/if}
      </section>

      <section class="ws-pane" aria-label="Report" bind:this={pane}>
        {#if openId}
          {#key openId}
            <ReportDetail id={openId} tab={selected === openId ? tab : ""} onchanged={load} ondirty={dirtyFor(openId)}
              back={{ href: `#/reports?stage=${at}`, label: q ? "Reports" : `Reports · ${here.label}` }} />
          {/key}
        {:else}
          <div class="ws-blank">
            <EmptyState title={q ? "No reports match" : `Nothing in ${here.label}`} text={q ? "Try another client, or a period like Weekly or November." : here.empty}>
              {#if !q && at === "look" && counts.scheduled}<a class="btn" href="#/reports?stage=scheduled">See what is scheduled</a>{/if}
              {#if !q && at === "scheduled" && counts.look}<a class="btn" href="#/reports?stage=look">See what needs a look</a>{/if}
            </EmptyState>
          </div>
        {/if}
      </section>
    </div>
  {/if}
</div>

<Confirm bind:this={confirm} />

<style>
  .mode { display: inline-flex; align-items: center; gap: 7px; font-size: var(--fs-sm); color: var(--text-2); }
  .mode i { width: 7px; height: 7px; border-radius: 50%; background: var(--warning); flex: none; }
  .mode.live i { background: var(--lime); }
  .mode.live span { color: var(--text); }
  .mode a { color: var(--text); text-decoration: underline; text-decoration-color: var(--lime); text-underline-offset: 3px; }
  /* Screen reader only text is absolutely placed. Anchoring it to the list and the pane keeps it inside their scroll, so it can't make the whole page scroll. */
  .ws-list, .ws-pane { position: relative; }
  .ws-wait { padding: 8px 20px 24px; }
  .ws-listhead .btn { align-self: flex-start; }
  .bulk { display: flex; flex-wrap: wrap; gap: 6px; }
  .test { margin-left: 8px; vertical-align: 1px; }
</style>
