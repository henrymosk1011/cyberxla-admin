<script lang="ts">
  // The clients workspace. Active, Paused and Former run across the top; the
  // clients there are on the left, each with what they pay and a short note
  // when something is waiting; the open client, with its next step, is on the
  // right. Nothing opens on another page.
  import { tick } from "svelte";
  import db from "$db";
  import Icon from "../components/Icon.svelte";
  import EmptyState from "../components/EmptyState.svelte";
  import Field from "../components/Field.svelte";
  import Modal from "../components/Modal.svelte";
  import StageBar from "../components/StageBar.svelte";
  import { noReports } from "../components/ClientReportsCard.svelte";
  import ClientDetail from "./ClientDetail.svelte";
  import { by, text } from "../lib/sort.ts";
  import { localDay, money } from "../lib/format.ts";
  import { totalsBy } from "../lib/lines.ts";
  import { arrival, leave } from "../lib/nav.svelte.ts";
  import { EMAIL } from "../lib/reports.ts";
  import { CLIENT_LABEL, CLIENT_STAGES, clientName, clientNote, clientsSummary } from "../lib/clientsFlow.ts";
  import { clientsView as v } from "../lib/view.svelte.ts";
  import type { Client, ClientService, ClientStatus, Project, ProjectService, ProposalRow } from "../lib/types.ts";

  let { clients: listed, services: listedLines, projects, projectLines, proposals, version, selected = null, stage = "" }: {
    clients: Client[]; services: ClientService[];
    projects: Project[]; projectLines: ProjectService[]; proposals: ProposalRow[];
    version: number;
    /** The client in the address, if one is. */
    selected?: string | null;
    /** The status in the address, if one is. */
    stage?: string;
  } = $props();

  const SORTS = [
    { key: "monthly", label: "Monthly value" },
    { key: "name", label: "Name" },
    { key: "since", label: "Newest client" },
  ];

  // The open client is edited in place, so the list is read again after each
  // change. That copy stands in until the app's own lists catch up.
  let own = $state<{ at: number; clients: Client[]; services: ClientService[] } | null>(null);
  const clients = $derived(own?.at === version ? own.clients : listed);
  const services = $derived(own?.at === version ? own.services : listedLines);
  async function reload() {
    try {
      const [c, s] = await Promise.all([db.clients(), db.allClientServices()]);
      own = { at: version, clients: c, services: s };
    } catch { /* the list catches up on the next move */ }
  }

  // Two panes need room. Below this the list and the record take turns.
  let wide = $state(matchMedia("(min-width: 1100px)").matches);
  $effect(() => {
    const mq = matchMedia("(min-width: 1100px)");
    const on = () => (wide = mq.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  });

  const isStage = (s: string): s is ClientStatus => CLIENT_STAGES.some((x) => x.key === s);
  const totals = $derived(totalsBy(services, (l) => l.client_id));
  const monthly = (id: string) => totals.get(id)?.monthly ?? 0;
  const counts = $derived(Object.fromEntries(CLIENT_STAGES.map((s) => [s.key, clients.filter((c) => c.status === s.key).length])) as Record<ClientStatus, number>);

  // On a wide screen a client is always open: the first in the list, until you
  // pick another. That one is held (it isn't in the address), so editing its
  // prices or moving it to Paused can't swap it out from under you.
  let hold = $state<{ id: string; at: string } | null>(null);
  let picks = $state(0);
  const place = $derived(`${selected ?? ""}|${stage}|${picks}`);
  const held = $derived(wide && !selected && hold && hold.at === place && clients.some((c) => c.id === hold!.id) ? hold.id : null);

  const sel = $derived.by(() => {
    const id = selected ?? held;
    return id ? clients.find((c) => c.id === id) ?? null : null;
  });
  // The status showing: the open client's own, else the one asked for, else where you were, else Active.
  const at = $derived<ClientStatus>(sel ? sel.status : isStage(stage) ? stage : isStage(v.stage) ? v.stage : "active");
  const here = $derived(CLIENT_STAGES.find((s) => s.key === at)!);

  const q = $derived(v.q.trim().toLowerCase());
  $effect(() => { if (!q) v.stage = at; });
  const order = $derived.by(() => {
    const name = (a: Client, b: Client) => text(clientName(a), clientName(b));
    if (v.sort === "name") return name;
    if (v.sort === "since") return by<Client>((a, b) => (b.started_on ?? "").localeCompare(a.started_on ?? ""), name);
    return by<Client>((a, b) => monthly(b.id) - monthly(a.id), name);
  });
  const rows = $derived((q
    ? clients.filter((c) => [c.company, c.contact_name, c.email, c.phone].some((x) => (x ?? "").toLowerCase().includes(q)))
    : clients.filter((c) => c.status === at)).slice().sort(order));
  $effect(() => { v.order = rows.map((c) => c.id); });

  const openId = $derived(selected ?? (wide ? held ?? rows[0]?.id ?? null : null));
  $effect(() => {
    if (wide && !selected && openId && held !== openId) hold = { id: openId, at: place };
  });
  // Unsaved edits in the open client: typing in the search doesn't swap it out.
  let dirty = $state(false);
  const letGo = () => { if (!dirty) picks++; };
  async function pick(key: string) {
    // The tab already in the address is no move, so nothing else would ask about unsaved changes.
    // Any other tab is a move: the router asks, and the list follows once you have answered.
    const same = location.hash === `#/clients?stage=${key}`;
    if (dirty) {
      if (!same) return;
      if (leave.guard && !(await leave.guard())) return;
    }
    v.q = "";
    if (same) picks++;
  }

  const tabs = $derived(CLIENT_STAGES.map((s) => ({ key: s.key, label: s.label, count: counts[s.key], href: `#/clients?stage=${s.key}`, closed: s.closed })));
  const summary = $derived(clientsSummary(clients, monthly) || "Everyone who pays you, and what for.");

  const today = localDay();
  const notes = $derived(new Map(clients.map((c) => [c.id, clientNote(c, { services: totals.get(c.id)?.n ?? 0, projects, proposals, today, noReports: noReports.ids.includes(c.id) })])));
  const line = (c: Client) => [q ? CLIENT_LABEL[c.status] : "", (c.company ? c.contact_name : "") || c.email || "No contact on file"].filter(Boolean).join(" · ");

  // The page title takes focus on arrival, unless a client is open: then its name does.
  function heading(el: HTMLElement) {
    el.tabIndex = -1;
    if (!selected && arrival.pending) { arrival.pending = false; el.focus({ preventScroll: true }); }
  }

  // --- New client ---
  let creating = $state(false);
  let busy = $state(false);
  let formError = $state("");
  // What is wrong with each field, shown under it.
  let errors = $state<{ company?: string; email?: string }>({});
  // The form keeps what was typed if the dialog is closed by accident; Cancel and a finished client clear it.
  let form = $state(blank());

  function blank() {
    return { company: "", contact_name: "", email: "", phone: "", address: "", workstations: 0, servers: 0, started_on: localDay() };
  }
  function cancelNew() {
    creating = false;
    form = blank();
    errors = {};
    formError = "";
  }
  async function create(e: SubmitEvent) {
    e.preventDefault();
    formError = "";
    errors = {};
    if (!form.company.trim() && !form.contact_name.trim()) errors.company = "Add a company or a contact name.";
    if (form.email.trim() && !EMAIL.test(form.email.trim())) errors.email = "That doesn't look like an email address.";
    if (errors.company || errors.email) {
      await tick();
      document.getElementById(errors.company ? "n-co" : "n-em")?.focus();
      return;
    }
    busy = true;
    try {
      const id = await db.createClient({
        company: form.company.trim() || null, contact_name: form.contact_name.trim() || null,
        email: form.email.trim().toLowerCase() || null, phone: form.phone.trim() || null, address: form.address.trim() || null,
        status: "active", started_on: form.started_on || null,
        workstations: Math.max(0, Math.round(form.workstations || 0)), servers: Math.max(0, Math.round(form.servers || 0)),
        notes: null, lead_id: null,
      });
      await reload();
      creating = false;
      form = blank();
      v.q = "";
      location.hash = `#/clients/${id}`;
    } catch (err) {
      formError = err instanceof Error ? err.message : "Couldn't create the client.";
    } finally {
      busy = false;
    }
  }
</script>

<div class="ws" class:has-record={!!selected}>
  <header class="ws-head">
    <div class="ws-titles">
      <h1 use:heading>Clients</h1>
      <p class="sub">{summary}</p>
    </div>
    <div class="ws-tools">
      <input class="input search" type="search" placeholder="Search clients" aria-label="Search clients by company, contact, email or phone" bind:value={v.q} oninput={letGo} />
      <button class="btn primary" onclick={() => (creating = true)}><Icon name="plus" size={15} /> New client</button>
    </div>
  </header>

  {#if !clients.length}
    <div class="ws-blank">
      <EmptyState title="No clients yet" text="Add one here, or convert a won lead from its page. Their services, projects, quotes and patch reports all live on the client.">
        <button class="btn primary" onclick={() => (creating = true)}>New client</button>
        <a class="btn" href="#/leads?stage=won">Go to won leads</a>
      </EmptyState>
    </div>
  {:else}
    <div class="ws-stages">
      <StageBar label="Client status" {tabs} value={q ? "" : at} onpick={pick} />
    </div>
    <div class="ws-body">
      <section class="ws-list" aria-label={q ? "Search results" : `${here.label} clients`}>
        <div class="ws-listhead">
          {#if q}
            <p class="hint">{rows.length} {rows.length === 1 ? "client matches" : "clients match"} “{v.q.trim()}” across Active, Paused and Former.</p>
            <div class="bar"><button class="linkbtn" onclick={() => { v.q = ""; letGo(); }}>Clear search</button></div>
          {:else}
            <p class="hint">{here.hint}</p>
            {#if rows.length > 1}
              <div class="bar">
                <span class="num">{rows.length} clients</span>
                <label>Sort <select aria-label="Sort clients" bind:value={v.sort}>{#each SORTS as s (s.key)}<option value={s.key}>{s.label}</option>{/each}</select></label>
              </div>
            {/if}
          {/if}
        </div>
        {#if rows.length}
          <ul class="ws-rows">
            {#each rows as c (c.id)}
              {@const note = notes.get(c.id)}
              <li class="ws-row">
                <a href="#/clients/{c.id}" aria-current={openId === c.id ? "true" : undefined}>
                  <span class="nm">{clientName(c)}</span>
                  <span class="sb">{line(c)}</span>
                  <span class="rt"><strong class="num">{money(monthly(c.id))}<small>/mo</small></strong>{#if note}<span class="waiting">{note}</span>{/if}</span>
                </a>
              </li>
            {/each}
          </ul>
        {:else}
          <p class="ws-none">{q ? "No clients match." : here.empty}</p>
        {/if}
      </section>

      <section class="ws-pane" aria-label="Client">
        {#if openId}
          {#key openId}
            <ClientDetail id={openId} {version} back={{ href: `#/clients?stage=${at}`, label: q ? "Clients" : `Clients · ${here.label}` }}
              projects={projects.filter((p) => p.client_id === openId)} {projectLines}
              proposals={proposals.filter((p) => p.client_id === openId)}
              known={clients.some((c) => c.id === openId)} onchanged={reload} ondirty={(d) => (dirty = d)} />
          {/key}
        {:else}
          <div class="ws-blank">
            <EmptyState title={q ? "No clients match" : `No ${here.label.toLowerCase()} clients`} text={q ? "Try another company, contact, email or phone number." : here.empty}>
              {#if q}<button class="btn" onclick={() => { v.q = ""; letGo(); }}>Clear search</button>
              {:else if at === "active"}<button class="btn primary" onclick={() => (creating = true)}>New client</button>{/if}
            </EmptyState>
          </div>
        {/if}
      </section>
    </div>
  {/if}
</div>

<Modal open={creating} title="New client" onclose={() => (creating = false)}>
  <form class="form" onsubmit={create} novalidate>
    <p class="muted fhint">A company or a contact name is required. Everything else can wait.</p>
    <div class="grid2">
      <Field id="n-co" label="Company" error={errors.company}>{#snippet children(a)}<input {...a} class="input" maxlength="160" bind:value={form.company} />{/snippet}</Field>
      <Field id="n-ct" label="Contact name">{#snippet children(a)}<input {...a} class="input" maxlength="120" bind:value={form.contact_name} />{/snippet}</Field>
      <Field id="n-em" label="Email" error={errors.email}>{#snippet children(a)}<input {...a} class="input" type="email" maxlength="254" bind:value={form.email} />{/snippet}</Field>
      <Field id="n-ph" label="Phone">{#snippet children(a)}<input {...a} class="input" type="tel" maxlength="40" bind:value={form.phone} />{/snippet}</Field>
      <Field id="n-ad" label="Address" wide>{#snippet children(a)}<input {...a} class="input" maxlength="300" bind:value={form.address} />{/snippet}</Field>
      <Field id="n-ws" label="Workstations">{#snippet children(a)}<input {...a} class="input num" type="number" min="0" bind:value={form.workstations} />{/snippet}</Field>
      <Field id="n-sv" label="Servers">{#snippet children(a)}<input {...a} class="input num" type="number" min="0" bind:value={form.servers} />{/snippet}</Field>
      <Field id="n-st" label="Client since">{#snippet children(a)}<input {...a} class="input" type="date" bind:value={form.started_on} />{/snippet}</Field>
    </div>
    <p class="muted fhint">The client opens next, starting with what they pay for.</p>
    {#if formError}<p class="error" role="alert">{formError}</p>{/if}
    <div class="row">
      <button type="button" class="btn ghost" onclick={cancelNew}>Cancel</button>
      <button class="btn primary" disabled={busy}>{busy ? "Creating…" : "Create client"}</button>
    </div>
  </form>
</Modal>

<style>
  /* The note under the price: what is waiting for this client. */
  .waiting { color: var(--text); }
  .form { display: flex; flex-direction: column; gap: 14px; }
  .grid2 { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
  .grid2 .input { width: 100%; min-width: 0; }
  .fhint { font-size: var(--fs-sm); }
  .row { display: flex; justify-content: flex-end; gap: 8px; }
  @media (max-width: 640px) { .grid2 { grid-template-columns: 1fr; } }
</style>
