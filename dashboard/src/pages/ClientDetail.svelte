<script lang="ts">
  // One client, open in the clients workspace. It leads with the next step in
  // plain words and its button, then what they pay for (the thing edited most),
  // their projects and quotes when there are any, and notes. Details, patch
  // reports and history sit to the side.
  import { tick } from "svelte";
  import db from "$db";
  import Icon from "../components/Icon.svelte";
  import Confirm from "../components/Confirm.svelte";
  import ActivityCard from "../components/ActivityCard.svelte";
  import Field from "../components/Field.svelte";
  import Modal from "../components/Modal.svelte";
  import { type MenuItem } from "../components/Menu.svelte";
  import PaneHead from "../components/PaneHead.svelte";
  import Guide from "../components/Guide.svelte";
  import ProjectsCard from "../components/ProjectsCard.svelte";
  import QuotesCard from "../components/QuotesCard.svelte";
  import ServiceLines from "../components/ServiceLines.svelte";
  import ClientReportsCard, { noReports, setNoReports } from "../components/ClientReportsCard.svelte";
  import LoadState from "../components/LoadState.svelte";
  import { guardUnsaved } from "../lib/nav.svelte.ts";
  import { messageOf, toast } from "../lib/toast.svelte.ts";
  import { describeLine, describeProject, describeReport } from "../lib/activity.ts";
  import { localDay, money, num, phone, shortDate, STATUS_LABEL } from "../lib/format.ts";
  import { EMAIL } from "../lib/reports.ts";
  import { CLIENT_STAGES, clientGuide, clientName, reportsReady } from "../lib/clientsFlow.ts";
  import type { GuideAction } from "../lib/pipeline.ts";
  import { clientsView } from "../lib/view.svelte.ts";
  import type { AuditEntry, Client, ClientService, ClientStatus, Project, ProjectService, ProposalRow } from "../lib/types.ts";

  let { id, version, projects, projectLines, proposals = [], back, known = true, onchanged, ondirty }: {
    id: string; version: number;
    /** This client's projects, and every project's priced lines. */
    projects: Project[]; projectLines: ProjectService[];
    /** Outgoing quotes for this client. */
    proposals?: ProposalRow[];
    /** The way back to the list, shown on a narrow screen. */
    back: { href: string; label: string };
    /** False when the list doesn't have this client (deleted, or a bad address). */
    known?: boolean;
    /** Something the list shows changed: the status, the name, what they pay, their reports. */
    onchanged?: () => void;
    /** Told whenever there are (or stop being) unsaved edits here. */
    ondirty?: (dirty: boolean) => void;
  } = $props();

  let client = $state<Client | null | undefined>(undefined);
  let lines = $state<ClientService[]>([]);
  let activity = $state<AuditEntry[]>([]);
  let loadError = $state("");
  // What is wrong with each field of the details form, shown under it.
  let errors = $state<{ company?: string; email?: string }>({});
  // The card shows the details; Edit opens the form.
  let editingDetails = $state(false);
  let saving = $state<"" | "details" | "notes" | "step">("");
  let reportsDirty = $state(false);
  let showProjects = $state(false);
  let confirm: Confirm;
  let reportsCard = $state<ClientReportsCard>();
  let servicesEl = $state<HTMLElement | null>(null);
  let projectsEl = $state<HTMLElement | null>(null);

  // Editable copies
  const detailsOf = (c: Client) => ({ company: c.company ?? "", contact_name: c.contact_name ?? "", email: c.email ?? "", phone: c.phone ?? "", address: c.address ?? "", workstations: c.workstations, servers: c.servers, started_on: c.started_on ?? "" });
  let details = $state({ company: "", contact_name: "", email: "", phone: "", address: "", workstations: 0, servers: 0, started_on: "" });
  let notes = $state("");

  async function load() {
    try {
      const [c, l, a] = await Promise.all([db.client(id), db.clientServices(id), db.clientActivity(id)]);
      client = c; lines = l; activity = a;
      loadError = "";
    } catch (e) {
      const m = messageOf(e, "Check your connection and try again.");
      if (client === undefined) loadError = m;
      else toast.error(`Couldn't refresh this client. ${m}`);
    }
  }
  // The forms fill in when the saved values change (the first load, or after
  // a save), never on a plain reload, so a reload can't wipe what is being typed.
  const savedDetails = $derived(client ? JSON.stringify(detailsOf(client)) : "");
  $effect(() => {
    if (savedDetails) details = JSON.parse(savedDetails);
  });
  const savedNotes = $derived(client ? client.notes ?? "" : null);
  $effect(() => {
    if (savedNotes !== null) notes = savedNotes;
  });
  $effect(() => {
    void id; void version;
    load();
  });

  const monthly = $derived(lines.filter((l) => l.billing === "monthly").reduce((s, l) => s + l.amount, 0));
  const detailsDirty = $derived(!!client && (
    details.company !== (client.company ?? "") || details.contact_name !== (client.contact_name ?? "") || details.email !== (client.email ?? "") ||
    details.phone !== (client.phone ?? "") || details.address !== (client.address ?? "") || details.workstations !== client.workstations ||
    details.servers !== client.servers || details.started_on !== (client.started_on ?? "")));
  const notesDirty = $derived(!!client && notes !== (client.notes ?? ""));
  const title = $derived(client ? clientName(client) : "");
  const devices = $derived(client ? client.workstations + client.servers : 0);
  const quotes = $derived(proposals.filter((p) => !p.archived_at));
  const guide = $derived(client ? clientGuide(client, { services: lines.length, projects, proposals, today: localDay(), noReports: noReports.ids.includes(id) }) : null);

  /** Run an action, say how it went (the message shows wherever you are on the page), and reload. True when it worked. */
  async function run(fn: () => Promise<void>, ok = "", listed = true): Promise<boolean> {
    let worked = true;
    try {
      await fn();
      if (ok) toast.success(ok);
    } catch (e) {
      worked = false;
      toast.error(messageOf(e, "That didn't go through. Try again."));
    }
    await load();
    if (worked && listed) onchanged?.();
    return worked;
  }
  const nn = (s: string) => s.trim() || null;
  async function saveDetails(e: SubmitEvent) {
    e.preventDefault();
    errors = {};
    if (!details.company.trim() && !details.contact_name.trim()) errors.company = "Add a company or a contact name.";
    if (details.email.trim() && !EMAIL.test(details.email.trim())) errors.email = "That doesn't look like an email address.";
    if (errors.company || errors.email) {
      await tick();
      document.getElementById(errors.company ? "d-co" : "d-em")?.focus();
      return;
    }
    saving = "details";
    const ok = await run(() => db.updateClient(id, {
      company: nn(details.company), contact_name: nn(details.contact_name), email: nn(details.email.toLowerCase()), phone: nn(details.phone),
      address: nn(details.address), workstations: Math.max(0, Math.round(details.workstations || 0)), servers: Math.max(0, Math.round(details.servers || 0)),
      started_on: details.started_on || null,
    }), "Details saved.");
    saving = "";
    if (ok) editingDetails = false;
  }
  function cancelDetails() {
    editingDetails = false;
    errors = {};
    if (savedDetails) details = JSON.parse(savedDetails);
  }
  const MOVED: Record<ClientStatus, string> = { active: "is active again.", paused: "is paused.", former: "is now a former client." };
  async function setStatus(s: ClientStatus) {
    if (!client || client.status === s || saving) return;
    saving = "step";
    await run(() => db.updateClient(id, { status: s }), `${title} ${MOVED[s]}`);
    saving = "";
  }
  async function saveNotes() {
    saving = "notes";
    await run(() => db.updateClient(id, { notes: nn(notes) }), "Notes saved.", false);
    saving = "";
  }
  const dirty = $derived(detailsDirty || notesDirty || reportsDirty);
  guardUnsaved(() => dirty, () => confirm.ask({ title: "Leave without saving?", body: "Your changes to this client haven't been saved.", action: "Leave", danger: true }));
  $effect(() => {
    ondirty?.(dirty);
    return () => ondirty?.(false);
  });

  async function deleteClient() {
    const also = projects.length ? `, their services list, and their ${projects.length === 1 ? "project" : `${projects.length} projects`} (with any saved credentials)` : " and their services list";
    if (!(await confirm.ask({ title: `Delete ${title}?`, body: `This permanently deletes the client${also}. To keep the history, set their status to Former instead.`, action: "Delete permanently", danger: true }))) return;
    try {
      await db.deleteClient(id);
      toast.success(`${title} was deleted.`);
      onchanged?.();
      location.hash = back.href;
    } catch (e) {
      toast.error(messageOf(e, "Couldn't delete this client."));
    }
  }
  const toggleHidden = (a: AuditEntry) => run(() => db.hideActivity(a.id, !a.hidden), "", false);

  // --- The next step ---
  /** Open the service picker in the Services card and put the cursor in its search. */
  async function addService() {
    const add = [...(servicesEl?.querySelectorAll("button") ?? [])].find((b) => b.textContent?.includes("Add service"));
    add?.click();
    await tick();
    servicesEl?.scrollIntoView({ block: "nearest" });
    servicesEl?.querySelector<HTMLInputElement>('input[type="search"]')?.focus({ preventScroll: true });
  }
  /** Show the Projects card and put the cursor in its new project box. */
  async function addProject() {
    showProjects = true;
    await tick();
    projectsEl?.scrollIntoView({ block: "nearest" });
    projectsEl?.querySelector<HTMLInputElement>("form input")?.focus({ preventScroll: true });
  }
  async function reportsOn() {
    if (!client) return;
    // Everything a report needs is saved: one click turns them on. Otherwise the form opens with sending ticked.
    if (!reportsReady(client)) return reportsCard?.edit(true);
    saving = "step";
    if (await run(() => db.updateClient(id, { reports_enabled: true }), `Patch reports are on for ${title}.`)) setNoReports(id, false);
    saving = "";
  }
  async function reportsOff() {
    saving = "step";
    await run(() => db.updateClient(id, { reports_enabled: false }), `Patch reports are off for ${title}.`);
    saving = "";
  }
  function act(a: GuideAction) {
    if (a.act === "services") addService();
    else if (a.act === "project") addProject();
    else if (a.act === "reports") reportsOn();
    else if (a.act === "stopreports") reportsOff();
    else if (a.act === "noreports") { setNoReports(id, true); toast.success(`Noted. Patch reports stay off for ${title}.`); }
    else if (a.act === "resume" || a.act === "reactivate") setStatus("active");
  }
  const more = $derived.by((): MenuItem[] => [
    { label: "New quote", onselect: () => (location.hash = `#/quotes?new=client:${id}`) },
    { label: "Add a project", onselect: addProject },
    { label: "Edit details", onselect: () => (editingDetails = true) },
    { label: "Delete client", danger: true, onselect: deleteClient },
  ]);

  function describe(a: AuditEntry): string | null {
    const n = a.new_data ?? {}, o = a.old_data ?? {};
    if (a.table_name === "reports") return describeReport(a);
    if (a.table_name === "clients") {
      if (a.action === "insert") return n.lead_id ? "Client created from lead" : "Client added";
      if (n.status !== o.status) return `Status ${STATUS_LABEL[String(o.status)]} → ${STATUS_LABEL[String(n.status)]}`;
      if (n.reports_enabled !== o.reports_enabled) return n.reports_enabled ? "Reports turned on" : "Reports turned off";
      if (["action1_group", "report_recipients", "report_cc", "report_exclude", "unifi_console"].some((k) => JSON.stringify(n[k]) !== JSON.stringify(o[k]))) return "Report settings updated";
      if (n.notes !== o.notes) return "Notes updated";
      return "Details updated";
    }
    if (a.table_name === "projects") return describeProject(a);
    return describeLine(a);
  }
  const tel = (p: string) => "tel:" + p.replace(/[^0-9+]/g, "");
</script>

{#if client === undefined}
  <div class="pane"><LoadState error={loadError} what="this client" onretry={() => { loadError = ""; load(); }} /></div>
{:else if client === null || !known}
  <div class="pane"><a class="back" href={back.href}><Icon name="arrow-left" size={14} /> {back.label}</a><p class="empty">This client doesn't exist or was deleted.</p></div>
{:else}
  {@const c = client}
  <div class="pane">
    <PaneHead {title} {back} view={clientsView} {id} base="#/clients/" noun="client" items={more}>
      <p class="contact">
        {#if c.company && c.contact_name}<span>{c.contact_name}</span>{/if}
        {#if c.email}<a href="mailto:{c.email}">{c.email}</a>{/if}
        {#if c.phone}<a href={tel(c.phone)}>{phone(c.phone)}</a>{/if}
        {#if !c.email && !c.phone}<button class="linkbtn" onclick={() => (editingDetails = true)}>Add their email and phone</button>{/if}
      </p>
      {#snippet value()}
        <span class="big num">{money(monthly)}<small>/mo</small></span>
        <span class="once muted num">{money(monthly * 12)}/yr</span>
      {/snippet}
    </PaneHead>

    {#if guide}
      <Guide {guide} onact={act} busy={saving === "step"}>
        <label for="client-status">Status</label>
        <select id="client-status" class="standsel" value={c.status} disabled={saving === "step"}
          onchange={(e) => { const s = e.currentTarget.value as ClientStatus; e.currentTarget.value = c.status; setStatus(s); }}>
          {#each CLIENT_STAGES as s (s.key)}<option value={s.key}>{s.label}</option>{/each}
        </select>
      </Guide>
    {/if}

    <div class="pane-cols">
      <div class="pane-main">
        <div class="slot" bind:this={servicesEl}>
          <ServiceLines
            {lines} {devices} noun="client"
            sub="What they pay you for. Click a price or quantity to change it."
            empty="No services yet. Add what this client pays for below."
            hint="Per-device services start at list price × this client's {devices} {devices === 1 ? 'device' : 'devices'}. You can change the price and quantity after adding."
            onadd={(l) => run(() => db.addClientService({ ...l, client_id: id }))}
            onupdate={(l, patch) => run(() => db.updateClientService(l.id, patch))}
            onremove={(l) => run(() => db.deleteClientService(l.id))} />
        </div>

        {#if projects.length || showProjects}
          <div class="slot" bind:this={projectsEl}><ProjectsCard {projects} lines={projectLines} owner={{ lead_id: null, client_id: id }} noun="client" /></div>
        {/if}
        {#if quotes.length}<QuotesCard {proposals} owner="client:{id}" noun="client" />{/if}

        <section class="card">
          <div class="card-head"><h2 id="client-notes-h">Notes</h2></div>
          <textarea class="input" rows="4" maxlength="10000" placeholder="Contract terms, renewal dates, quirks…" aria-labelledby="client-notes-h" bind:value={notes}></textarea>
          <div class="row"><button class="btn primary sm" disabled={!notesDirty || saving === "notes"} onclick={saveNotes}>{saving === "notes" ? "Saving…" : "Save notes"}</button></div>
        </section>
      </div>

      <div class="pane-side">
        <section class="card">
          <div class="card-head"><h2>Details</h2><button class="btn ghost sm" onclick={() => (editingDetails = true)}><Icon name="edit" size={14} /> Edit<span class="sr-only"> details</span></button></div>
          <dl class="factlist">
            <div><dt>Company</dt><dd class:unset={!c.company}>{c.company || "Not set"}</dd></div>
            <div><dt>Contact name</dt><dd class:unset={!c.contact_name}>{c.contact_name || "Not set"}</dd></div>
            <div><dt>Email</dt><dd class:unset={!c.email}>{#if c.email}<a href="mailto:{c.email}">{c.email}</a>{:else}Not set{/if}</dd></div>
            <div><dt>Phone</dt><dd class:unset={!c.phone}>{#if c.phone}<a href={tel(c.phone)}>{phone(c.phone)}</a>{:else}Not set{/if}</dd></div>
            <div><dt>Address</dt><dd class:unset={!c.address}>{c.address || "Not set"}</dd></div>
            <div><dt>Devices</dt><dd>{num(c.workstations)} {c.workstations === 1 ? "workstation" : "workstations"}, {num(c.servers)} {c.servers === 1 ? "server" : "servers"}</dd></div>
            <div><dt>Client since</dt><dd class:unset={!c.started_on}>{c.started_on ? shortDate(c.started_on + "T12:00:00") : "Not set"}</dd></div>
            {#if c.lead_id}<div><dt>Came from</dt><dd><a href="#/leads/{c.lead_id}">Open the original lead</a></dd></div>{/if}
          </dl>
          {#if detailsDirty && !editingDetails}<p class="draft">You have unsaved changes here. <button class="linkbtn" onclick={() => (editingDetails = true)}>Keep editing</button></p>{/if}
        </section>

        <ClientReportsCard bind:this={reportsCard} client={c} onsaved={() => { load(); onchanged?.(); }} bind:dirty={reportsDirty} />

        <!-- Report bookkeeping (renders, send attempts) has no wording and stays off the timeline. -->
        <ActivityCard {activity} {describe} ontoggle={toggleHidden} />
      </div>
    </div>
  </div>
{/if}

<Modal open={editingDetails} title="Edit details" onclose={() => (editingDetails = false)} persistent={detailsDirty}>
  <form class="form" onsubmit={saveDetails} novalidate>
    <p class="hint">A company or a contact name is required.</p>
    <div class="grid2">
      <Field id="d-co" label="Company" error={errors.company}>{#snippet children(a)}<input {...a} class="input" maxlength="160" bind:value={details.company} />{/snippet}</Field>
      <Field id="d-ct" label="Contact name">{#snippet children(a)}<input {...a} class="input" maxlength="120" bind:value={details.contact_name} />{/snippet}</Field>
      <Field id="d-em" label="Email" error={errors.email}>{#snippet children(a)}<input {...a} class="input" type="email" maxlength="254" bind:value={details.email} />{/snippet}</Field>
      <Field id="d-ph" label="Phone">{#snippet children(a)}<input {...a} class="input" type="tel" maxlength="40" bind:value={details.phone} />{/snippet}</Field>
      <Field id="d-ad" label="Address" wide>{#snippet children(a)}<input {...a} class="input" maxlength="300" bind:value={details.address} />{/snippet}</Field>
      <Field id="d-ws" label="Workstations">{#snippet children(a)}<input {...a} class="input num" type="number" min="0" bind:value={details.workstations} />{/snippet}</Field>
      <Field id="d-sv" label="Servers">{#snippet children(a)}<input {...a} class="input num" type="number" min="0" bind:value={details.servers} />{/snippet}</Field>
      <Field id="d-st" label="Client since">{#snippet children(a)}<input {...a} class="input" type="date" bind:value={details.started_on} />{/snippet}</Field>
    </div>
    <div class="row">
      <button type="button" class="btn ghost" onclick={cancelDetails}>Cancel</button>
      <button class="btn primary" disabled={!detailsDirty || saving === "details"}>{saving === "details" ? "Saving…" : "Save details"}</button>
    </div>
  </form>
</Modal>

<Confirm bind:this={confirm} />

<style>
  .big { display: block; font-size: var(--fs-xl); font-weight: 600; letter-spacing: -0.02em; line-height: 1.2; }
  .big small { font-size: var(--fs-sm); color: var(--muted); font-weight: 500; letter-spacing: 0; margin-left: 2px; }
  .once { font-size: var(--fs-xs); }
  .standsel { height: var(--control-sm); padding: 0 26px 0 9px; border: 1px solid var(--line-2); border-radius: var(--radius-sm); background-color: var(--surface-2); background-position: right 8px center; font-size: var(--fs-sm); font-weight: 550; color: var(--text); }
  .standsel:hover:not(:disabled) { border-color: rgba(255, 255, 255, 0.24); }
  .slot { min-width: 0; scroll-margin: 16px; }
  textarea.input { width: 100%; }
  .row { display: flex; justify-content: flex-end; margin-top: 10px; }
  .form { display: flex; flex-direction: column; gap: 14px; }
  .form :global(.input) { width: 100%; min-width: 0; }
  .form .row { gap: 8px; margin-top: 0; }
  .grid2 { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
  .hint { font-size: var(--fs-sm); color: var(--muted); }
  @media (max-width: 560px) { .grid2 { grid-template-columns: 1fr; } }
  @media (pointer: coarse) { .standsel { height: 36px; } }
</style>
