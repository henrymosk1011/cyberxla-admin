<script lang="ts">
  // The leads pipeline. One list, grouped by stage in the order a lead moves
  // through it, so there is nothing to filter: open work is on top, finished
  // work is folded below. Every row carries its next step as a button.
  import db from "$db";
  import Icon from "../components/Icon.svelte";
  import Menu, { type MenuItem } from "../components/Menu.svelte";
  import Confirm from "../components/Confirm.svelte";
  import PageHeader from "../components/PageHeader.svelte";
  import EmptyState from "../components/EmptyState.svelte";
  import ExportDialog from "../components/ExportDialog.svelte";
  import LeadForm from "../components/LeadForm.svelte";
  import { by, text } from "../lib/sort.ts";
  import { ago, money } from "../lib/format.ts";
  import { intent } from "../lib/nav.svelte.ts";
  import { messageOf, toast } from "../lib/toast.svelte.ts";
  import { LEAD_GROUPS, LEAD_LABEL, leadNext, type LeadStep } from "../lib/pipeline.ts";
  import { leadsView as v } from "../lib/view.svelte.ts";
  import { LEAD_STATUSES, type Client, type Lead, type LeadStatus, type ProposalRow, type Quote } from "../lib/types.ts";

  let { leads, quotes, clients, proposals, view, onstatus, onchanged }: {
    leads: Lead[]; quotes: Quote[]; clients: Client[]; proposals: ProposalRow[]; view: "list" | "board";
    onstatus: (id: string, s: LeadStatus) => void | Promise<void>;
    onchanged: () => void;
  } = $props();

  const SORTS = [
    { key: "recent", label: "Last activity" },
    { key: "value", label: "Value" },
    { key: "name", label: "Name" },
  ];
  let exporting = $state(false);
  let adding = $state(false);
  let dragging = $state<string | null>(null);
  let over = $state<LeadStatus | null>(null);
  let confirm: Confirm;

  // "New lead" from the command bar opens the form here.
  $effect(() => {
    if (intent.do === "new") { intent.do = ""; adding = true; }
  });

  const ctx = $derived({ clients, proposals });
  const searched = $derived.by(() => {
    const s = v.q.trim().toLowerCase();
    if (!s) return leads;
    return leads.filter((l) => [l.name, l.company ?? "", l.email, l.phone ?? ""].some((x) => x.toLowerCase().includes(s)));
  });
  const order = $derived.by(() => {
    const recent = (a: Lead, b: Lead) => b.updated_at.localeCompare(a.updated_at);
    if (v.sort === "value") return by<Lead>((a, b) => b.value_monthly - a.value_monthly, (a, b) => b.value_one_time - a.value_one_time, recent);
    if (v.sort === "name") return by<Lead>((a, b) => text(a.company || a.name, b.company || b.name), recent);
    return recent;
  });
  const groups = $derived(LEAD_GROUPS.map((g) => {
    const rows = searched.filter((l) => (g.key === "archived" ? !!l.archived_at : !l.archived_at && l.status === g.key)).sort(order);
    // A search opens every group that has a match; otherwise each group is as you left it.
    const open = v.q.trim() ? rows.length > 0 : !(v.folded[g.key] ?? g.folded);
    return { ...g, rows, open, monthly: rows.reduce((s, l) => s + l.value_monthly, 0) };
  }).filter((g) => g.key !== "archived" || g.rows.length));
  const columns = $derived(LEAD_STATUSES.map((st) => ({ status: st, leads: searched.filter((l) => !l.archived_at && l.status === st).sort(order) })));
  const openLeads = $derived(leads.filter((l) => !l.archived_at && ["new", "contacted", "proposal"].includes(l.status)));
  const summary = $derived(openLeads.length
    ? `${openLeads.length} open · ${money(openLeads.reduce((s, l) => s + l.value_monthly, 0))}/mo in play`
    : "Nothing open right now");
  const shown = $derived(view === "board" ? columns.flatMap((c) => c.leads) : groups.flatMap((g) => g.rows));

  // A lead's page steps through the list in the order it is shown here.
  $effect(() => { v.order = shown.map((l) => l.id); });

  const name = (l: Lead) => l.company || l.name;
  const fold = (key: string, open: boolean) => (v.folded[key] = open);

  async function run(fn: () => Promise<unknown>, failMsg: string, done?: string) {
    try {
      await fn();
      if (done) toast.success(done);
    } catch (e) {
      toast.error(messageOf(e, failMsg));
    }
    onchanged();
  }
  async function archive(l: Lead) {
    if (!(await confirm.ask({ title: `Archive ${name(l)}?`, body: "It leaves your pipeline and stats, but nothing is deleted. You can restore it from the Archived group at the bottom of this list.", action: "Archive" }))) return;
    await run(() => db.archiveLead(l.id, true), "Couldn't archive the lead.", `${name(l)} was archived.`);
  }
  async function convert(l: Lead) {
    if (!(await confirm.ask({ title: `Convert ${name(l)} to a client?`, body: "Creates a client with their contact details and the services and prices from their newest quote request. You can change anything after.", action: "Convert to client" }))) return;
    try {
      const cid = await db.convertLead(l.id);
      onchanged();
      location.hash = `#/clients/${cid}`;
    } catch (e) {
      toast.error(messageOf(e, "Couldn't convert this lead."));
    }
  }
  function act(l: Lead, step: LeadStep) {
    if (step.act === "contacted" || step.act === "reopen") onstatus(l.id, "contacted");
    else if (step.act === "restore") run(() => db.archiveLead(l.id, false), "Couldn't restore the lead.", `${name(l)} is back in your pipeline.`);
    else if (step.act === "convert") convert(l);
  }
  function more(l: Lead): MenuItem[] {
    if (l.archived_at) return [{ label: "Open", onselect: () => (location.hash = `#/leads/${l.id}`) }];
    const items: MenuItem[] = [{ label: "Email", hint: l.email, onselect: () => (location.href = `mailto:${l.email}`) }];
    if (l.phone) items.push({ label: "Call", hint: l.phone, onselect: () => (location.href = "tel:" + l.phone!.replace(/[^0-9+]/g, "")) });
    if (l.status !== "won") items.push({ label: "Create quote", onselect: () => (location.hash = `#/quotes?new=lead:${l.id}`) });
    if (l.status !== "won" && l.status !== "lost") items.push({ label: "Mark won", onselect: () => onstatus(l.id, "won") }, { label: "Mark lost", onselect: () => onstatus(l.id, "lost") });
    items.push({ label: "Archive", onselect: () => archive(l) });
    return items;
  }
  const moves = (l: Lead): MenuItem[] => [
    ...LEAD_STATUSES.filter((st) => st !== l.status).map((st) => ({ label: `Move to ${LEAD_LABEL[st]}`, onselect: () => onstatus(l.id, st) })),
    { label: "Archive", onselect: () => archive(l) },
  ];
  function drop(st: LeadStatus) {
    const l = leads.find((x) => x.id === dragging);
    if (l && l.status !== st) onstatus(l.id, st);
    dragging = null;
    over = null;
  }
</script>

<PageHeader title="Leads" sub={summary}>
  <Menu label="More actions for leads" items={[{ label: "Export", hint: "Download as Excel or CSV", disabled: !leads.length, onselect: () => (exporting = true) }]} />
  <button class="btn primary" onclick={() => (adding = true)}><Icon name="plus" size={15} /> New lead</button>
</PageHeader>

<div class="toolbar">
  <input class="input search" type="search" placeholder="Search leads" aria-label="Search leads by name, company, email or phone" bind:value={v.q} />
  <span class="spacer"></span>
  {#if view === "list"}
    <label class="inline" for="lead-sort">Sort
      <select id="lead-sort" class="input" bind:value={v.sort}>{#each SORTS as s (s.key)}<option value={s.key}>{s.label}</option>{/each}</select>
    </label>
  {/if}
  <div class="seg" role="group" aria-label="View">
    <button aria-pressed={view === "list"} onclick={() => (location.hash = "#/leads")}>List</button>
    <button aria-pressed={view === "board"} onclick={() => (location.hash = "#/board")}>Board</button>
  </div>
</div>

{#if !leads.length}
  <section class="card"><EmptyState title="No leads yet" text="Quote requests from the website land here on their own. You can also add one by hand, or convert a prospect that replied.">
    <button class="btn primary sm" onclick={() => (adding = true)}>New lead</button>
    <a class="btn sm" href="#/prospects">Go to prospects</a>
  </EmptyState></section>
{:else if !searched.length}
  <section class="card"><EmptyState title="No leads match “{v.q.trim()}”"><button class="btn sm" onclick={() => (v.q = "")}>Clear search</button></EmptyState></section>
{:else if view === "list"}
  <div class="glist">
    {#each groups as g (g.key)}
      <section class="ggroup" class:open={g.open} aria-label="{g.label}, {g.rows.length}">
        <div class="ghead">
          <h2>
            <button class="gtoggle" aria-expanded={g.open} aria-controls="lg-{g.key}" onclick={() => fold(g.key, g.open)}>
              <span class="chev"><Icon name="right" size={14} /></span>
              <span>{g.label}</span>
              <span class="gcount">{g.rows.length}</span>
              {#if g.monthly}<span class="gsum">{money(g.monthly)}/mo</span>{/if}
            </button>
          </h2>
          {#if g.hint && g.rows.length}<span class="ghint">{g.hint}</span>{/if}
        </div>
        {#if g.open}
          <ul class="grows" id="lg-{g.key}">
            {#each g.rows as l (l.id)}
              {@const step = leadNext(l, ctx)}
              <li class="grow">
                <a class="gmain" href="#/leads/{l.id}">
                  <strong>{name(l)}</strong>
                  <span>{l.company ? l.name + " · " : ""}{l.email}</span>
                </a>
                <span class="gcell r strong num w-val">{money(l.value_monthly)}<small>/mo</small>{#if l.value_one_time}<br /><small>{money(l.value_one_time)} one time</small>{/if}</span>
                <span class="gcell r hide-md w-ago">{ago(l.updated_at)}</span>
                <span class="gacts">
                  {#if step.act === "link"}<a class="btn sm" href={step.href}>{step.label}</a>
                  {:else}<button class="btn sm" onclick={() => act(l, step)}>{step.label}</button>{/if}
                  <Menu label="More actions for {name(l)}" items={more(l)} />
                </span>
              </li>
            {:else}
              <li class="gnone">No leads here.</li>
            {/each}
          </ul>
        {/if}
      </section>
    {/each}
  </div>
{:else}
  <div class="board">
    {#each columns as col (col.status)}
      <section
        class="col" class:over={over === col.status} aria-label="{LEAD_LABEL[col.status]}, {col.leads.length}"
        ondragover={(e) => { e.preventDefault(); over = col.status; }}
        ondragleave={() => (over = over === col.status ? null : over)}
        ondrop={(e) => { e.preventDefault(); drop(col.status); }}
      >
        <header><h2>{LEAD_LABEL[col.status]} <span class="muted num">{col.leads.length}</span></h2><span class="muted num">{money(col.leads.reduce((s, l) => s + l.value_monthly, 0))}/mo</span></header>
        <div class="stack">
          {#each col.leads as l (l.id)}
            <article
              class="lead" draggable="true" class:dragging={dragging === l.id}
              ondragstart={(e) => { dragging = l.id; e.dataTransfer?.setData("text/plain", l.id); }}
              ondragend={() => { dragging = null; over = null; }}
            >
              <div class="top">
                <a href="#/leads/{l.id}"><strong>{name(l)}</strong></a>
                <Menu label="Move {name(l)}" items={moves(l)} />
              </div>
              <span class="muted small">{l.company ? l.name : l.email}</span>
              <div class="row">
                <span class="num amt">{money(l.value_monthly)}<small>/mo</small></span>
                <span class="muted small">{ago(l.updated_at)}</span>
              </div>
            </article>
          {:else}
            <p class="dropzone muted">Drop a lead here</p>
          {/each}
        </div>
      </section>
    {/each}
  </div>
{/if}

<ExportDialog open={exporting} onclose={() => (exporting = false)} {leads} {shown} {quotes} {clients} />
<LeadForm open={adding} onclose={() => (adding = false)} onsaved={(id) => { adding = false; onchanged(); location.hash = `#/leads/${id}`; }} />
<Confirm bind:this={confirm} />

<style>
  .ghint { flex: none; font-size: var(--fs-xs); color: var(--muted); }
  .w-val { width: 132px; line-height: 1.25; }
  .w-ago { width: 76px; }
  .gacts { width: 212px; justify-content: flex-end; }
  @media (max-width: 640px) {
    .ghint { display: none; }
    .w-val { width: auto; }
    .gacts { width: 100%; justify-content: space-between; }
  }

  .board { display: grid; grid-template-columns: repeat(5, minmax(196px, 1fr)); gap: 10px; overflow-x: auto; padding-bottom: 12px; align-items: start; }
  .col { background: var(--surface); border: 1px solid var(--line); border-radius: var(--radius); padding: 10px; min-height: 240px; transition: border-color 0.12s, background 0.12s; }
  .col.over { border-color: var(--lime); background: color-mix(in srgb, var(--lime) 4%, var(--surface)); }
  .col > header { display: flex; justify-content: space-between; align-items: baseline; gap: 8px; padding: 4px 4px 10px; font-size: var(--fs-xs); }
  .col h2 { font-size: var(--fs-sm); white-space: nowrap; }
  .col h2 span { font-weight: 500; margin-left: 4px; }
  .stack { display: flex; flex-direction: column; gap: 6px; }
  .lead { background: var(--surface-2); border: 1px solid var(--line); border-radius: var(--radius-md); padding: 8px 6px 10px 12px; display: flex; flex-direction: column; gap: 2px; cursor: grab; transition: border-color 0.12s; }
  .lead:hover { border-color: var(--line-2); }
  .lead.dragging { opacity: 0.4; }
  .top { display: flex; align-items: center; justify-content: space-between; gap: 6px; }
  .top a { min-width: 0; padding: 2px 0; text-decoration: none; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .lead strong { font-weight: 550; font-size: var(--fs-md); }
  .small { font-size: var(--fs-xs); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; padding-right: 6px; }
  .row { display: flex; justify-content: space-between; align-items: baseline; margin-top: 6px; padding-right: 6px; }
  .amt { font-weight: 600; font-size: var(--fs-md); }
  .amt small { font-size: var(--fs-xs); color: var(--muted); font-weight: 500; }
  .dropzone { font-size: var(--fs-sm); text-align: center; padding: 24px 8px; border: 1px dashed var(--line-2); border-radius: var(--radius-md); }
  /* Smaller screens: swipe column by column, with a peek of the next. */
  @media (max-width: 1100px) {
    .board {
      grid-template-columns: none; grid-auto-flow: column; grid-auto-columns: minmax(260px, 46%);
      scroll-snap-type: x mandatory; overscroll-behavior-x: contain; scrollbar-width: none;
      margin: 0 calc(-1 * var(--gutter)); padding: 0 var(--gutter) 12px; scroll-padding: 0 var(--gutter);
    }
    .board::-webkit-scrollbar { display: none; }
    .col { scroll-snap-align: start; }
  }
  @media (max-width: 640px) { .board { grid-auto-columns: 84%; } }
</style>
