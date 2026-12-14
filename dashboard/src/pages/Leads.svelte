<script lang="ts">
  // The leads workspace. The stages run across the top in the order a lead
  // moves through them; the leads at the chosen stage are on the left; the open
  // lead, with its next step, is on the right. Nothing opens on another page.
  import Icon from "../components/Icon.svelte";
  import Menu, { type MenuItem } from "../components/Menu.svelte";
  import Confirm from "../components/Confirm.svelte";
  import EmptyState from "../components/EmptyState.svelte";
  import ExportDialog from "../components/ExportDialog.svelte";
  import LeadForm from "../components/LeadForm.svelte";
  import StageBar from "../components/StageBar.svelte";
  import LeadDetail from "./LeadDetail.svelte";
  import db from "$db";
  import { by, text } from "../lib/sort.ts";
  import { ago, money } from "../lib/format.ts";
  import { arrival, intent } from "../lib/nav.svelte.ts";
  import { messageOf, toast } from "../lib/toast.svelte.ts";
  import { LEAD_LABEL, LEAD_STAGES, latestAudits, leadQuote, leadStage, type LeadStage } from "../lib/pipeline.ts";
  import { quoteNo, statusLabel } from "../lib/quotes.ts";
  import { leadsView as v } from "../lib/view.svelte.ts";
  import { LEAD_STATUSES, type AuditRow, type Client, type Lead, type LeadStatus, type Project, type ProjectService, type Prospect, type ProposalRow, type Quote } from "../lib/types.ts";

  let { leads, quotes, clients, proposals, projects, projectLines, prospects, audits, view, selected = null, stage = "", version, onstatus, onchanged }: {
    leads: Lead[]; quotes: Quote[]; clients: Client[]; proposals: ProposalRow[];
    projects: Project[]; projectLines: ProjectService[]; prospects: Prospect[]; audits: AuditRow[];
    view: "list" | "board";
    /** The lead in the address, if one is. */
    selected?: string | null;
    /** The stage in the address, if one is. */
    stage?: string;
    version: number;
    onstatus: (id: string, s: LeadStatus) => Promise<void>;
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

  // Two panes need room. Below this the list and the record take turns.
  let wide = $state(matchMedia("(min-width: 1100px)").matches);
  $effect(() => {
    const mq = matchMedia("(min-width: 1100px)");
    const on = () => (wide = mq.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  });

  // "New lead" from the command bar opens the form here.
  $effect(() => {
    if (intent.do === "new") { intent.do = ""; adding = true; }
  });

  const isStage = (s: string): s is LeadStage => LEAD_STAGES.some((x) => x.key === s);
  const name = (l: Lead) => l.company || l.name;
  const counts = $derived(Object.fromEntries(LEAD_STAGES.map((s) => [s.key, leads.filter((l) => leadStage(l) === s.key).length])) as Record<LeadStage, number>);
  const sel = $derived(selected ? leads.find((l) => l.id === selected) ?? null : null);
  // The stage showing: the open lead's own, else the one asked for, else where you were, else the first with work in it.
  const at = $derived<LeadStage>(sel ? leadStage(sel) : isStage(stage) ? stage : isStage(v.stage) ? v.stage : LEAD_STAGES.find((s) => !s.closed && counts[s.key])?.key ?? "new");
  $effect(() => { v.stage = at; });
  const here = $derived(LEAD_STAGES.find((s) => s.key === at)!);

  const q = $derived(v.q.trim().toLowerCase());
  const order = $derived.by(() => {
    const recent = (a: Lead, b: Lead) => b.updated_at.localeCompare(a.updated_at);
    if (v.sort === "value") return by<Lead>((a, b) => b.value_monthly - a.value_monthly, (a, b) => b.value_one_time - a.value_one_time, recent);
    if (v.sort === "name") return by<Lead>((a, b) => text(name(a), name(b)), recent);
    return recent;
  });
  const searched = $derived(q ? leads.filter((l) => [l.name, l.company ?? "", l.email, l.phone ?? ""].some((x) => x.toLowerCase().includes(q))) : leads);
  const rows = $derived((q ? searched : leads.filter((l) => leadStage(l) === at)).slice().sort(order));
  const columns = $derived(LEAD_STATUSES.map((st) => ({ status: st, leads: searched.filter((l) => !l.archived_at && l.status === st).sort(order) })));
  const shown = $derived(view === "board" ? columns.flatMap((c) => c.leads) : rows);
  $effect(() => { v.order = shown.map((l) => l.id); });

  // On a wide screen a stage always has a lead open: the first one, until you pick another.
  const openId = $derived(view === "board" ? null : selected ?? (wide ? rows[0]?.id ?? null : null));
  const open = $derived(openId ? leads.find((l) => l.id === openId) ?? null : null);
  const la = $derived(latestAudits(audits));
  const openProspect = $derived(openId ? prospects.find((p) => p.lead_id === openId) ?? null : null);

  const tabs = $derived(LEAD_STAGES.filter((s) => s.key !== "archived" || counts.archived || at === "archived")
    .map((s) => ({ key: s.key, label: s.label, count: counts[s.key], href: `#/leads?stage=${s.key}`, closed: s.closed })));
  const openLeads = $derived(leads.filter((l) => !l.archived_at && ["new", "contacted", "proposal"].includes(l.status)));
  const summary = $derived(openLeads.length ? `${openLeads.length} open · ${money(openLeads.reduce((s, l) => s + l.value_monthly, 0))}/mo in play` : "Nothing open right now");

  function line(l: Lead): string {
    const qt = leadQuote(l.id, proposals);
    return [q ? (l.archived_at ? "Archived" : LEAD_LABEL[l.status]) : "", l.company ? l.name : l.email, qt && !["won", "lost"].includes(l.status) ? `${quoteNo(qt)} ${statusLabel(qt).toLowerCase()}` : ""].filter(Boolean).join(" · ");
  }

  // The page title takes focus on arrival, unless a lead is open: then its name does.
  function heading(el: HTMLElement) {
    el.tabIndex = -1;
    if (!selected && arrival.pending) { arrival.pending = false; el.focus({ preventScroll: true }); }
  }

  // --- Board ---
  async function archive(l: Lead) {
    if (!(await confirm.ask({ title: `Archive ${name(l)}?`, body: "It leaves your pipeline and stats, but nothing is deleted. You can restore it from the Archived stage.", action: "Archive" }))) return;
    try {
      await db.archiveLead(l.id, true);
      toast.success(`${name(l)} was archived.`);
    } catch (e) {
      toast.error(messageOf(e, "Couldn't archive the lead."));
    }
    onchanged();
  }
  const moves = (l: Lead): MenuItem[] => [
    ...LEAD_STATUSES.filter((st) => st !== l.status).map((st) => ({ label: `Move to ${LEAD_LABEL[st]}`, onselect: () => { onstatus(l.id, st); } })),
    { label: "Archive", onselect: () => archive(l) },
  ];
  function drop(st: LeadStatus) {
    const l = leads.find((x) => x.id === dragging);
    if (l && l.status !== st) onstatus(l.id, st);
    dragging = null;
    over = null;
  }
</script>

<div class="ws" class:has-record={!!selected} class:board={view === "board"}>
  <header class="ws-head">
    <div class="ws-titles">
      <h1 use:heading>Leads</h1>
      <p class="sub">{summary}</p>
    </div>
    <div class="ws-tools">
      <input class="input search" type="search" placeholder="Search leads" aria-label="Search leads by name, company, email or phone" bind:value={v.q} />
      <div class="seg" role="group" aria-label="View">
        <button aria-pressed={view === "list"} onclick={() => (location.hash = "#/leads")}>List</button>
        <button aria-pressed={view === "board"} onclick={() => (location.hash = "#/board")}>Board</button>
      </div>
      <Menu label="More actions for leads" items={[{ label: "Export", hint: "Download as Excel or CSV", disabled: !leads.length, onselect: () => (exporting = true) }]} />
      <button class="btn primary" onclick={() => (adding = true)}><Icon name="plus" size={15} /> New lead</button>
    </div>
  </header>

  {#if !leads.length}
    <div class="ws-blank">
      <EmptyState title="No leads yet" text="Quote requests from the website land here on their own. You can also add one by hand, or convert a prospect that replied.">
        <button class="btn primary" onclick={() => (adding = true)}>New lead</button>
        <a class="btn" href="#/prospects">Go to prospects</a>
      </EmptyState>
    </div>
  {:else if view === "board"}
    <div class="boardwrap">
      <div class="boardgrid">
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
    </div>
  {:else}
    <div class="ws-stages">
      <StageBar label="Lead stages" {tabs} value={q ? "" : at} flow onpick={() => (v.q = "")} />
    </div>
    <div class="ws-body">
      <section class="ws-list" aria-label={q ? "Search results" : `${here.label} leads`}>
        <div class="ws-listhead">
          {#if q}
            <p class="hint">{rows.length} {rows.length === 1 ? "lead matches" : "leads match"} “{v.q.trim()}” across every stage.</p>
            <div class="bar"><button class="linkbtn" onclick={() => (v.q = "")}>Clear search</button></div>
          {:else}
            <p class="hint">{here.hint}</p>
            {#if rows.length > 1}
              <div class="bar">
                <span class="num">{rows.length} leads</span>
                <label>Sort <select aria-label="Sort leads" bind:value={v.sort}>{#each SORTS as s (s.key)}<option value={s.key}>{s.label}</option>{/each}</select></label>
              </div>
            {/if}
          {/if}
        </div>
        {#if rows.length}
          <ul class="ws-rows">
            {#each rows as l (l.id)}
              <li class="ws-row">
                <a href="#/leads/{l.id}" aria-current={openId === l.id ? "true" : undefined}>
                  <span class="nm">{name(l)}</span>
                  <span class="sb">{line(l)}</span>
                  <span class="rt"><strong class="num">{money(l.value_monthly)}<small>/mo</small></strong><span>{ago(l.updated_at)}</span></span>
                </a>
              </li>
            {/each}
          </ul>
        {:else}
          <p class="ws-none">{q ? "No leads match." : here.empty}</p>
        {/if}
      </section>

      <section class="ws-pane" aria-label="Lead">
        {#if openId}
          {#key openId}
            <LeadDetail id={openId} {version} {onstatus} {onchanged} back={{ href: `#/leads?stage=${at}`, label: q ? "Leads" : `Leads · ${here.label}` }}
              clientFor={clients.find((c) => c.lead_id === openId)?.id ?? null}
              projects={projects.filter((p) => p.lead_id === openId)} {projectLines}
              proposals={proposals.filter((p) => p.lead_id === openId)}
              prospect={openProspect} prospectAudit={openProspect ? la.latest.get(openProspect.id) ?? null : null}
              known={!!open} />
          {/key}
        {:else}
          <div class="ws-blank"><EmptyState title={q ? "No leads match" : `Nothing in ${here.label}`} text={q ? "Try another name, company, email or phone number." : here.empty} /></div>
        {/if}
      </section>
    </div>
  {/if}
</div>

<ExportDialog open={exporting} onclose={() => (exporting = false)} {leads} {shown} {quotes} {clients} />
<LeadForm open={adding} onclose={() => (adding = false)} onsaved={(id) => { adding = false; onchanged(); location.hash = `#/leads/${id}`; }} />
<Confirm bind:this={confirm} />

<style>
  .boardwrap { flex: 1; min-height: 0; overflow: auto; padding: 4px 20px 24px; border-top: 1px solid var(--line); }
  .boardgrid { display: grid; grid-template-columns: repeat(5, minmax(196px, 1fr)); gap: 10px; align-items: start; padding-top: 16px; }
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
  @media (max-width: 1099px) {
    .boardwrap { overflow: visible; padding: 0; }
    .boardgrid {
      grid-template-columns: none; grid-auto-flow: column; grid-auto-columns: minmax(260px, 46%); overflow-x: auto;
      scroll-snap-type: x mandatory; overscroll-behavior-x: contain; scrollbar-width: none;
      padding: 16px 16px 12px; scroll-padding: 0 16px;
    }
    .boardgrid::-webkit-scrollbar { display: none; }
    .col { scroll-snap-align: start; }
  }
  @media (max-width: 640px) { .boardgrid { grid-auto-columns: 84%; } }
</style>
