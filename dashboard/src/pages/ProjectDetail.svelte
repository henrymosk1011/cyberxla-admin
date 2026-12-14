<script lang="ts">
  // One project, open in the projects workspace. It leads with the next step
  // in plain words and its buttons, then what the work is (its services, notes
  // and saved logins), then the record (who it is for, the quote it came from,
  // what happened).
  import { tick } from "svelte";
  import db from "$db";
  import Icon from "../components/Icon.svelte";
  import Confirm from "../components/Confirm.svelte";
  import type { MenuItem } from "../components/Menu.svelte";
  import Credentials from "../components/Credentials.svelte";
  import ServiceLines from "../components/ServiceLines.svelte";
  import ActivityCard from "../components/ActivityCard.svelte";
  import Field from "../components/Field.svelte";
  import PaneHead from "../components/PaneHead.svelte";
  import Guide from "../components/Guide.svelte";
  import LoadState from "../components/LoadState.svelte";
  import FromQuoteCard from "../components/FromQuoteCard.svelte";
  import { guardUnsaved } from "../lib/nav.svelte.ts";
  import { messageOf, toast } from "../lib/toast.svelte.ts";
  import { describeCredential, describeLine, describeProject } from "../lib/activity.ts";
  import { localDay, money } from "../lib/format.ts";
  import type { GuideAction } from "../lib/pipeline.ts";
  import { clientLabel, leadLabel, ownerOptions, ownerValue, parseOwner } from "../lib/projects.ts";
  import { PROJECT_LABEL, dueCue, projectGuide } from "../lib/projectsFlow.ts";
  import { projectsView } from "../lib/view.svelte.ts";
  import { PROJECT_STATUSES, type AuditEntry, type Client, type Lead, type Project, type ProjectService, type ProjectStatus, type ProposalRow, type Quote } from "../lib/types.ts";

  let { id, version, clients, leads, quotes, proposals = [], back, known = true, onloaded }: {
    id: string; version: number; clients: Client[]; leads: Lead[];
    /** Quote requests from the website, for a lead's device count. */
    quotes: Quote[];
    /** Outgoing quotes, to find the one this project was made from. */
    proposals?: ProposalRow[];
    /** The way back to the list, shown on a narrow screen. */
    back: { href: string; label: string };
    /** False when the lists don't have this project (deleted, or a bad address). */
    known?: boolean;
    /** What this pane just loaded, so the list beside it can show a change at once. Null when the project is gone. */
    onloaded?: (id: string, project: Project | null, lines: ProjectService[]) => void;
  } = $props();

  let project = $state<Project | null | undefined>(undefined);
  let lines = $state<ProjectService[]>([]);
  let activity = $state<AuditEntry[]>([]);
  let loadError = $state("");
  // What is wrong with each field of the details form, shown under it.
  let errors = $state<{ name?: string; owner?: string }>({});
  let saving = $state<"" | "details" | "notes">("");
  let moving = $state(false);
  let confirm: Confirm;

  // Editable copies
  let details = $state({ name: "", owner: "", due_on: "" });
  let notes = $state("");

  async function load() {
    try {
      const [p, l, a] = await Promise.all([db.project(id), db.projectServices(id), db.projectActivity(id)]);
      project = p; lines = l; activity = a;
      loadError = "";
      onloaded?.(id, p, l);
    } catch (e) {
      const m = messageOf(e, "Check your connection and try again.");
      if (project === undefined) loadError = m;
      else toast.error(`Couldn't refresh this project. ${m}`);
    }
  }
  // The forms fill in when the saved values change (the first load, or after
  // a save), never on a plain reload, so a reload can't wipe what is being typed.
  const savedDetails = $derived(project ? JSON.stringify({ name: project.name, owner: ownerValue(project), due_on: project.due_on ?? "" }) : "");
  $effect(() => {
    if (savedDetails) details = JSON.parse(savedDetails);
  });
  const savedNotes = $derived(project ? project.notes ?? "" : null);
  $effect(() => {
    if (savedNotes !== null) notes = savedNotes;
  });
  $effect(() => {
    void id; void version;
    load();
  });

  const client = $derived.by(() => {
    const cid = project?.client_id;
    return cid ? clients.find((c) => c.id === cid) : undefined;
  });
  const lead = $derived.by(() => {
    const lid = project?.lead_id;
    return lid ? leads.find((l) => l.id === lid) : undefined;
  });
  // The quote this project was made from (Convert to project on a quote).
  const fromQuote = $derived(project?.proposal_id ? proposals.find((p) => p.id === project!.proposal_id) ?? null : null);
  const owner = $derived(client ? { kind: "client", label: clientLabel(client), href: `#/clients/${client.id}` }
    : lead ? { kind: "lead", label: leadLabel(lead), href: `#/leads/${lead.id}` } : null);
  // Per-device services start at the client's device count, or the lead's newest quote.
  const devices = $derived.by(() => {
    if (client) return client.workstations + client.servers;
    const q = lead ? quotes.filter((x) => x.lead_id === lead.id).sort((a, b) => b.created_at.localeCompare(a.created_at))[0] : undefined;
    return q ? q.workstations + q.servers : 0;
  });
  const hint = $derived(`Per-device services start at list price × ${devices} ${devices === 1 ? "device" : "devices"} (${client ? "the client's count" : "from the lead's newest quote"}). You can change the price and quantity after adding.`);
  const choices = $derived(ownerOptions(clients, leads, project ?? undefined));

  const monthly = $derived(lines.filter((l) => l.billing === "monthly").reduce((s, l) => s + l.amount, 0));
  const once = $derived(lines.filter((l) => l.billing === "once").reduce((s, l) => s + l.amount, 0));
  const detailsDirty = $derived(!!project && (details.name !== project.name || details.owner !== ownerValue(project) || details.due_on !== (project.due_on ?? "")));
  const notesDirty = $derived(!!project && notes !== (project.notes ?? ""));

  const today = localDay();
  const due = $derived(project ? dueCue(project, today) : null);
  const guide = $derived(project ? projectGuide(project, { today, priced: once + monthly > 0, quote: fromQuote }) : null);

  /** Run an action, say how it went (the message shows wherever you are on the page), and reload. True when it worked. */
  async function run(fn: () => Promise<void>, ok = ""): Promise<boolean> {
    let worked = true;
    try {
      await fn();
      if (ok) toast.success(ok);
    } catch (e) {
      worked = false;
      toast.error(messageOf(e, "That didn't go through. Try again."));
    }
    await load();
    return worked;
  }
  async function saveDetails(e: SubmitEvent) {
    e.preventDefault();
    errors = {};
    if (!details.name.trim()) errors.name = "Give the project a name.";
    const o = parseOwner(details.owner);
    if (!o) errors.owner = "Pick the client or lead it's for.";
    if (!o || errors.name) {
      document.getElementById(errors.name ? "p-name" : "p-for")?.focus();
      return;
    }
    saving = "details";
    await run(() => db.updateProject(id, { name: details.name.trim(), ...o, due_on: details.due_on || null }), "Details saved.");
    saving = "";
  }
  async function setStatus(s: ProjectStatus) {
    if (!project || project.status === s || moving) return;
    // Pressed from the keyboard? Then the keyboard has to land somewhere after.
    const keyed = !!document.activeElement?.matches(":focus-visible");
    moving = true;
    await run(() => db.updateProject(id, { status: s }));
    moving = false;
    // The button that was pressed is gone with the old step. Keep the keyboard on the step, where the stage shows.
    await tick();
    if (keyed && (!document.activeElement || document.activeElement === document.body)) document.getElementById("project-stage")?.focus();
  }
  async function pickStage(e: Event & { currentTarget: HTMLSelectElement }) {
    const el = e.currentTarget;
    await setStatus(el.value as ProjectStatus);
    // A move that didn't go through leaves the select on the stage the project is really at.
    if (project) el.value = project.status;
  }
  function act(a: GuideAction) {
    if ((PROJECT_STATUSES as readonly string[]).includes(a.act)) setStatus(a.act as ProjectStatus);
    // The due date is in Details, further down: go to it.
    else if (a.act === "due") document.getElementById("p-due")?.focus();
  }
  async function saveNotes() {
    saving = "notes";
    await run(() => db.updateProject(id, { notes: notes.trim() || null }), "Notes saved.");
    saving = "";
  }
  guardUnsaved(() => detailsDirty || notesDirty, () => confirm.ask({ title: "Leave without saving?", body: "Your changes to this project haven't been saved.", action: "Leave", danger: true }));
  async function reloadActivity() {
    activity = await db.projectActivity(id).catch(() => activity);
  }
  async function deleteProject() {
    if (!project) return;
    if (!(await confirm.ask({ title: `Delete ${project.name}?`, body: "This permanently deletes the project with its services, notes and saved credentials.", action: "Delete permanently", danger: true }))) return;
    const name = project.name;
    try {
      await db.deleteProject(id);
      toast.success(`${name} was deleted.`);
      onloaded?.(id, null, []);
      location.hash = back.href;
    } catch (e) {
      toast.error(messageOf(e, "Couldn't delete this project."));
    }
  }
  // What the next step doesn't already offer.
  const more = $derived.by((): MenuItem[] => {
    if (!project) return [];
    const p = project, items: MenuItem[] = [];
    const open = p.status !== "done" && p.status !== "cancelled";
    if (owner && open && !(p.status === "potential" && !fromQuote)) items.push({ label: "Create quote", hint: `For ${owner.label}`, onselect: () => (location.hash = `#/quotes?new=${ownerValue(p)}`) });
    if (p.status === "potential" || p.status === "in_progress") items.push({ label: "Cancel project", hint: "You can reopen it later", onselect: () => { setStatus("cancelled"); } });
    items.push({ label: "Delete project", danger: true, onselect: deleteProject });
    return items;
  });
  const toggleHidden = (a: AuditEntry) => run(() => db.hideActivity(a.id, !a.hidden));

  function describe(a: AuditEntry): string {
    if (a.table_name === "projects") return describeProject(a);
    if (a.table_name === "project_credentials") return describeCredential(a);
    return describeLine(a);
  }
</script>

{#if project === undefined}
  <div class="pane"><LoadState error={loadError} what="this project" onretry={() => { loadError = ""; load(); }} /></div>
{:else if project === null || !known}
  <div class="pane"><a class="back" href={back.href}><Icon name="arrow-left" size={14} /> {back.label}</a><p class="empty">This project doesn't exist or was deleted.</p></div>
{:else}
  {@const p = project}
  <div class="pane">
    <PaneHead title={p.name} {back} view={projectsView} {id} base="#/projects/" noun="project" items={more}>
      <p class="contact">
        {#if owner}<span>For <a href={owner.href}>{owner.label}</a> ({owner.kind})</span>{/if}
        {#if due}
          {#if due.tone}<span class="tag" class:bad={due.tone === "late"} class:warn={due.tone === "soon"}>{due.text}</span>{:else}<span>{due.text}</span>{/if}
        {/if}
      </p>
      {#snippet value()}
        {#if once}
          <span class="big num">{money(once)}<small>one time</small></span>
          {#if monthly}<span class="once muted num">+ {money(monthly)}/mo · {money(monthly * 12)}/yr</span>{/if}
        {:else if monthly}
          <span class="big num">{money(monthly)}<small class="unit">/mo</small></span>
          <span class="once muted num">{money(monthly * 12)}/yr</span>
        {:else}
          <span class="once muted">Not priced</span>
        {/if}
      {/snippet}
    </PaneHead>

    {#if guide}
      <Guide {guide} onact={act} busy={moving}>
        <label for="project-stage">Stage</label>
        <select id="project-stage" class="standsel" value={p.status} disabled={moving} onchange={pickStage}>
          {#each PROJECT_STATUSES as st (st)}<option value={st}>{PROJECT_LABEL[st]}</option>{/each}
        </select>
      </Guide>
    {/if}

    <div class="pane-cols">
      <div class="pane-main">
        <ServiceLines
          {lines} {devices} noun="project"
          sub="What this project covers. Click a price or quantity to change it."
          empty="No services yet. Add what this project would include below."
          {hint}
          onadd={(l) => run(() => db.addProjectService({ ...l, project_id: id }))}
          onupdate={(l, patch) => run(() => db.updateProjectService(l.id, patch))}
          onremove={(l) => run(() => db.deleteProjectService(l.id))} />

        <section class="card">
          <div class="card-head"><div><h2 id="project-notes-h">Notes</h2><p class="sub" id="project-notes-d">Not encrypted. Keep passwords and keys in Credentials.</p></div></div>
          <textarea class="input" rows="6" maxlength="20000" placeholder="Scope, site details, contacts, next steps…" aria-labelledby="project-notes-h" aria-describedby="project-notes-d" bind:value={notes}></textarea>
          <div class="row"><button class="btn primary sm" disabled={!notesDirty || saving === "notes"} onclick={saveNotes}>{saving === "notes" ? "Saving…" : "Save notes"}</button></div>
        </section>

        <Credentials projectId={id} onchange={reloadActivity} />
      </div>

      <div class="pane-side">
        <section class="card">
          <div class="card-head"><h2>Details</h2></div>
          <form class="form" onsubmit={saveDetails} novalidate>
            <Field id="p-name" label="Name" required error={errors.name}>{#snippet children(a)}<input {...a} class="input" maxlength="120" bind:value={details.name} />{/snippet}</Field>
            <Field id="p-for" label="For" required error={errors.owner}>
              {#snippet children(a)}
                <select {...a} class="input" bind:value={details.owner}>
                  {#if choices.clients.length}<optgroup label="Clients">{#each choices.clients as c (c.value)}<option value={c.value}>{c.label}</option>{/each}</optgroup>{/if}
                  {#if choices.leads.length}<optgroup label="Leads">{#each choices.leads as l (l.value)}<option value={l.value}>{l.label}</option>{/each}</optgroup>{/if}
                </select>
              {/snippet}
            </Field>
            <Field id="p-due" label="Due date">{#snippet children(a)}<input {...a} class="input" type="date" bind:value={details.due_on} />{/snippet}</Field>
            <div class="row"><button class="btn primary sm" disabled={!detailsDirty || saving === "details"}>{saving === "details" ? "Saving…" : "Save details"}</button></div>
          </form>
        </section>

        {#if fromQuote}<FromQuoteCard quote={fromQuote} />{/if}

        <ActivityCard {activity} {describe} ontoggle={toggleHidden} />
      </div>
    </div>
  </div>
{/if}

<Confirm bind:this={confirm} />

<style>
  .big { display: block; font-size: var(--fs-xl); font-weight: 600; letter-spacing: -0.02em; line-height: 1.2; white-space: nowrap; }
  .big small { font-size: var(--fs-sm); color: var(--muted); font-weight: 500; letter-spacing: 0; margin-left: 5px; }
  .big small.unit { margin-left: 2px; }
  .once { font-size: var(--fs-xs); white-space: nowrap; }
  .contact { align-items: center; }
  .standsel { height: var(--control-sm); padding: 0 26px 0 9px; border: 1px solid var(--line-2); border-radius: var(--radius-sm); background-color: var(--surface-2); background-position: right 8px center; font-size: var(--fs-sm); font-weight: 550; color: var(--text); }
  .standsel:hover:not(:disabled) { border-color: rgba(255, 255, 255, 0.24); }
  textarea.input { width: 100%; }
  .row { display: flex; justify-content: flex-end; margin-top: 10px; }
  .form { display: flex; flex-direction: column; gap: 10px; }
  .form :global(.input) { height: var(--control-md); width: 100%; min-width: 0; }
  @media (pointer: coarse) { .standsel { height: 36px; } }
</style>
