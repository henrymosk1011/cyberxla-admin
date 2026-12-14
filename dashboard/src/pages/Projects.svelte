<script lang="ts">
  // The projects workspace. The stages run across the top in the order a
  // project moves through them (pitch it, wait for a yes, do the work, finish);
  // the projects at the chosen stage are on the left; the open project, with
  // its next step, is on the right. Nothing opens on another page.
  import { tick, untrack } from "svelte";
  import db from "$db";
  import Icon from "../components/Icon.svelte";
  import EmptyState from "../components/EmptyState.svelte";
  import Field from "../components/Field.svelte";
  import Modal from "../components/Modal.svelte";
  import StageBar from "../components/StageBar.svelte";
  import ProjectDetail from "./ProjectDetail.svelte";
  import { by, text } from "../lib/sort.ts";
  import { localDay } from "../lib/format.ts";
  import { totalsBy, valueLabel } from "../lib/lines.ts";
  import { arrival, leave } from "../lib/nav.svelte.ts";
  import { clientLabel, leadLabel, ownerOptions, parseOwner } from "../lib/projects.ts";
  import { PROJECT_LABEL, PROJECT_STAGES, dueCue, isOpen, projectsSummary, startStage } from "../lib/projectsFlow.ts";
  import { projectsView as v } from "../lib/view.svelte.ts";
  import { PROJECT_STATUSES, type Client, type Lead, type Project, type ProjectService, type ProjectStatus, type ProposalRow, type Quote } from "../lib/types.ts";

  let { projects, lines, clients, leads, quotes, proposals = [], version, selected = null, stage = "" }: {
    projects: Project[]; lines: ProjectService[]; clients: Client[]; leads: Lead[];
    /** Quote requests from the website (a lead's device count). */
    quotes: Quote[];
    /** Outgoing quotes: a project can be made from one. */
    proposals?: ProposalRow[];
    version: number;
    /** The project in the address, if one is. */
    selected?: string | null;
    /** The stage in the address, if one is. */
    stage?: string;
  } = $props();

  const SORTS = [
    { key: "due", label: "Due date" },
    { key: "value", label: "Value" },
    { key: "name", label: "Name" },
    { key: "recent", label: "Last change" },
  ];
  const today = localDay();

  let creating = $state(false);
  let busy = $state(false);
  let formError = $state("");
  // What is wrong with each field, shown under it.
  let errors = $state<{ name?: string; owner?: string }>({});
  // The form keeps what was typed if the dialog is closed by accident; Cancel and a finished project clear it.
  let form = $state(blank());
  function blank() {
    return { name: "", owner: "", status: "potential" as ProjectStatus, due_on: "" };
  }
  function cancelNew() {
    creating = false;
    form = blank();
    errors = {};
    formError = "";
  }

  // Two panes need room. Below this the list and the record take turns.
  let wide = $state(matchMedia("(min-width: 1100px)").matches);
  $effect(() => {
    const mq = matchMedia("(min-width: 1100px)");
    const on = () => (wide = mq.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  });

  // The open project loads itself, so what it has is newer than the lists
  // until they reload. Its stage, name, due date and prices show in the list
  // the moment they change in the pane.
  let fresh = $state<Record<string, { p: Project | null; lines: ProjectService[]; v: number }>>({});
  const newer = $derived(Object.entries(fresh).filter(([, f]) => f.v === version));
  const all = $derived.by(() => {
    if (!newer.length) return projects;
    const f = new Map(newer.map(([id, x]) => [id, x.p]));
    const out = projects.flatMap((p) => (f.has(p.id) ? (f.get(p.id) ? [f.get(p.id)!] : []) : [p]));
    // A project made a moment ago, before the lists have it.
    for (const [id, p] of f) if (p && !projects.some((x) => x.id === id)) out.push(p);
    return out;
  });
  const allLines = $derived.by(() => {
    if (!newer.length) return lines;
    const ids = new Set(newer.map(([id]) => id));
    return [...lines.filter((l) => !ids.has(l.project_id)), ...newer.flatMap(([, f]) => f.lines)];
  });

  // On a wide screen the first project of a stage opens by itself. Once it is
  // open it stays open: moving it to another stage takes the list along with
  // it, instead of swapping the project out from under you.
  const routeKey = $derived(`${selected ?? ""}|${stage}`);
  let pin = $state<{ id: string; on: string } | null>(null);
  $effect(() => {
    const k = routeKey;
    untrack(() => { if (pin && pin.on !== k) pin = null; });
  });
  const pinned = $derived(wide && !selected && pin?.on === routeKey ? pin.id : null);
  function onloaded(id: string, p: Project | null, ls: ProjectService[]) {
    fresh[id] = { p, lines: ls, v: version };
    if (p && !selected && wide && id === openId) pin = { id, on: routeKey };
  }

  const owners = $derived(new Map<string, { kind: string; label: string }>([
    ...clients.map((c) => [c.id, { kind: "Client", label: clientLabel(c) }] as const),
    ...leads.map((l) => [l.id, { kind: "Lead", label: leadLabel(l) }] as const),
  ]));
  const ownerOf = (p: Project) => owners.get((p.client_id ?? p.lead_id)!);
  const choices = $derived(ownerOptions(clients, leads));
  const totals = $derived(totalsBy(allLines, (l) => l.project_id));
  // The quote each project was made from, if any.
  const quoteById = $derived(new Map(proposals.map((x) => [x.id, x])));
  const quoteOf = (p: Project) => (p.proposal_id ? quoteById.get(p.proposal_id) : undefined);

  const isStage = (s: string): s is ProjectStatus => PROJECT_STAGES.some((x) => x.key === s);
  const counts = $derived(Object.fromEntries(PROJECT_STATUSES.map((st) => [st, all.filter((p) => p.status === st).length])) as Record<ProjectStatus, number>);
  const sel = $derived.by(() => {
    const id = selected ?? pinned;
    return id ? all.find((p) => p.id === id) ?? null : null;
  });
  // The stage showing: the open project's own, else the one asked for, else where you were, else the work under way.
  const at = $derived<ProjectStatus>(sel ? sel.status : isStage(stage) ? stage : isStage(v.stage) ? v.stage : startStage(counts));
  $effect(() => { v.stage = at; });
  const here = $derived(PROJECT_STAGES.find((s) => s.key === at)!);

  const q = $derived(v.q.trim().toLowerCase());
  const order = $derived.by(() => {
    const recent = (a: Project, b: Project) => b.updated_at.localeCompare(a.updated_at);
    // Value: the one time total plus a year of the monthly total.
    const worth = (p: Project) => { const t = totals.get(p.id); return (t?.once ?? 0) + (t?.monthly ?? 0) * 12; };
    if (v.sort === "value") return by<Project>((a, b) => worth(b) - worth(a), recent);
    if (v.sort === "name") return by<Project>((a, b) => text(a.name, b.name), recent);
    if (v.sort === "recent") return recent;
    // Soonest due first; projects without a date come last. In search results, open work comes before finished work.
    return by<Project>((a, b) => Number(!isOpen(a)) - Number(!isOpen(b)), (a, b) => Number(!a.due_on) - Number(!b.due_on), (a, b) => (a.due_on ?? "").localeCompare(b.due_on ?? ""), recent);
  });
  const rows = $derived((q
    ? all.filter((p) => { const fq = quoteOf(p); return [p.name, ownerOf(p)?.label ?? "", fq ? `Q${fq.number}` : ""].some((x) => x.toLowerCase().includes(q)); })
    : all.filter((p) => p.status === at)).slice().sort(order));
  $effect(() => { v.order = rows.map((p) => p.id); });
  const stageWorth = $derived(rows.reduce((t, p) => {
    const x = totals.get(p.id);
    return { once: t.once + (x?.once ?? 0), monthly: t.monthly + (x?.monthly ?? 0), n: t.n + 1 };
  }, { once: 0, monthly: 0, n: 0 }));

  const openId = $derived(selected ?? (wide ? (pinned && rows.some((p) => p.id === pinned) ? pinned : rows[0]?.id ?? null) : null));
  const known = $derived(!!openId && all.some((p) => p.id === openId));
  const tabs = $derived(PROJECT_STAGES.map((s) => ({ key: s.key, label: s.label, count: counts[s.key], href: `#/projects?stage=${s.key}`, closed: s.closed })));
  const summary = $derived(projectsSummary(all, totals, today));

  const line = (p: Project) => {
    const o = ownerOf(p), fq = quoteOf(p);
    return [q ? PROJECT_LABEL[p.status] : "", o ? `${o.kind} · ${o.label}` : "", fq ? `From Q${fq.number}` : ""].filter(Boolean).join(" · ");
  };

  // Six stages don't fit across a phone: keep the one that is showing in view.
  let stagesEl = $state<HTMLElement | null>(null);
  $effect(() => {
    void at; void q;
    const bar = stagesEl?.querySelector<HTMLElement>(".stagebar");
    tick().then(() => {
      const cur = bar?.querySelector<HTMLElement>("[aria-current]");
      if (!bar || !cur) return;
      const b = bar.getBoundingClientRect(), c = cur.getBoundingClientRect();
      if (c.left < b.left || c.right > b.right) bar.scrollLeft += c.left - b.left - (b.width - c.width) / 2;
    });
  });

  /** A stage was picked in the bar. Its link does the moving, unless the address already says that stage. */
  async function pick(key: string) {
    v.q = "";
    if (!pin || location.hash !== `#/projects?stage=${key}`) return;
    // The open project moved on from this stage and took the list with it. Coming back lets go of it, after asking about unsaved edits.
    if (leave.guard && !(await leave.guard())) return;
    pin = null;
  }

  // The page title takes focus on arrival, unless a project is open: then its name does.
  function heading(el: HTMLElement) {
    el.tabIndex = -1;
    if (!selected && arrival.pending) { arrival.pending = false; el.focus({ preventScroll: true }); }
  }

  async function create(e: SubmitEvent) {
    e.preventDefault();
    formError = "";
    errors = {};
    if (!form.name.trim()) errors.name = "Give the project a name.";
    const owner = parseOwner(form.owner);
    if (!owner) errors.owner = "Pick the client or lead it's for.";
    if (!owner || errors.name) {
      await tick();
      document.getElementById(errors.name ? "np-name" : "np-for")?.focus();
      return;
    }
    busy = true;
    try {
      const input = { ...owner, name: form.name.trim(), status: form.status, due_on: form.due_on || null, notes: null };
      const id = await db.createProject(input);
      // In the list at once, at its stage, without waiting for the lists to reload.
      const now = new Date().toISOString();
      fresh[id] = { p: { ...input, id, created_at: now, updated_at: now }, lines: [], v: version };
      creating = false;
      form = blank();
      location.hash = `#/projects/${id}`;
    } catch (err) {
      formError = err instanceof Error ? err.message : "Couldn't create the project.";
    } finally {
      busy = false;
    }
  }
</script>

<div class="ws" class:has-record={!!selected}>
  <header class="ws-head">
    <div class="ws-titles">
      <h1 use:heading>Projects</h1>
      <p class="sub">{summary}</p>
    </div>
    <div class="ws-tools">
      {#if all.length}<input class="input search" type="search" placeholder="Search projects" aria-label="Search projects by name, client, lead or quote number" bind:value={v.q} />{/if}
      <button class="btn primary" onclick={() => (creating = true)}><Icon name="plus" size={15} /> New project</button>
    </div>
  </header>

  {#if !all.length && !selected}
    <div class="ws-blank">
      <EmptyState title="No projects yet" text="A project is a piece of work for a client or a lead: what it covers, what it is worth, and when it is due. Start one here, or from a lead's or client's page.">
        <button class="btn primary" onclick={() => (creating = true)}>New project</button>
      </EmptyState>
    </div>
  {:else}
    <div class="ws-stages" bind:this={stagesEl}>
      <StageBar label="Project stages" {tabs} value={q ? "" : at} flow onpick={pick} />
    </div>
    <div class="ws-body">
      <section class="ws-list" aria-label={q ? "Search results" : `${here.label} projects`}>
        <div class="ws-listhead">
          {#if q}
            <p class="hint">{rows.length} {rows.length === 1 ? "project matches" : "projects match"} “{v.q.trim()}” across every stage.</p>
            <div class="bar"><button class="linkbtn" onclick={() => (v.q = "")}>Clear search</button></div>
          {:else}
            <p class="hint">{here.hint}{#if rows.length > 1 && (stageWorth.once || stageWorth.monthly)}{" "}<span class="num">Worth {valueLabel(stageWorth)} in all.</span>{/if}</p>
            {#if rows.length > 1}
              <div class="bar">
                <span class="num">{rows.length} projects</span>
                <label>Sort <select aria-label="Sort projects" bind:value={v.sort}>{#each SORTS as s (s.key)}<option value={s.key}>{s.label}</option>{/each}</select></label>
              </div>
            {/if}
          {/if}
        </div>
        {#if rows.length}
          <ul class="ws-rows">
            {#each rows as p (p.id)}
              {@const t = totals.get(p.id)}
              {@const due = dueCue(p, today)}
              <li class="ws-row">
                <a href="#/projects/{p.id}" aria-current={openId === p.id ? "true" : undefined}>
                  <span class="nm">{p.name}</span>
                  <span class="sb">{line(p)}</span>
                  <span class="rt">
                    {#if t && (t.once || t.monthly)}<strong class="num">{valueLabel(t)}</strong>{:else}<span>Not priced</span>{/if}
                    {#if due.tone}<span class="tag" class:bad={due.tone === "late"} class:warn={due.tone === "soon"}>{due.text}</span>{:else}<span>{due.text}</span>{/if}
                  </span>
                </a>
              </li>
            {/each}
          </ul>
        {:else}
          <p class="ws-none">{q ? "No projects match." : here.empty}</p>
        {/if}
      </section>

      <section class="ws-pane" aria-label="Project">
        {#if openId}
          {#key openId}
            <ProjectDetail id={openId} {version} {clients} {leads} {quotes} {proposals} {known} {onloaded}
              back={{ href: `#/projects?stage=${at}`, label: q ? "Projects" : `Projects · ${here.label}` }} />
          {/key}
        {:else}
          <div class="ws-blank"><EmptyState title={q ? "No projects match" : `Nothing in ${here.label}`} text={q ? "Try another project, client or lead name." : here.empty} /></div>
        {/if}
      </section>
    </div>
  {/if}
</div>

<Modal open={creating} title="New project" onclose={() => (creating = false)}>
  <form class="form" onsubmit={create} novalidate>
    <Field id="np-name" label="Project name" required error={errors.name}>{#snippet children(a)}<input {...a} class="input" maxlength="120" placeholder="e.g. Office network refresh" bind:value={form.name} />{/snippet}</Field>
    <Field id="np-for" label="For" required error={errors.owner}>
      {#snippet children(a)}
        <select {...a} class="input" bind:value={form.owner}>
          <option value="" disabled>Pick a client or lead</option>
          {#if choices.clients.length}<optgroup label="Clients">{#each choices.clients as c (c.value)}<option value={c.value}>{c.label}</option>{/each}</optgroup>{/if}
          {#if choices.leads.length}<optgroup label="Leads">{#each choices.leads as l (l.value)}<option value={l.value}>{l.label}</option>{/each}</optgroup>{/if}
        </select>
      {/snippet}
    </Field>
    <div class="grid2">
      <Field id="np-st" label="Stage">
        {#snippet children(a)}
          <select {...a} class="input" bind:value={form.status}>
            {#each PROJECT_STATUSES as st (st)}<option value={st}>{PROJECT_LABEL[st]}</option>{/each}
          </select>
        {/snippet}
      </Field>
      <Field id="np-due" label="Due date">{#snippet children(a)}<input {...a} class="input" type="date" bind:value={form.due_on} />{/snippet}</Field>
    </div>
    <p class="muted hint"><span class="req" aria-hidden="true">*</span> Required.</p>
    <p class="muted hint">You'll add services, notes and credentials next.</p>
    {#if formError}<p class="error" role="alert">{formError}</p>{/if}
    <div class="row">
      <button type="button" class="btn ghost" onclick={cancelNew}>Cancel</button>
      <button class="btn primary" disabled={busy}>{busy ? "Creating…" : "Create project"}</button>
    </div>
  </form>
</Modal>

<style>
  .form { display: flex; flex-direction: column; gap: 14px; }
  .form .input { width: 100%; min-width: 0; }
  .grid2 { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
  .hint { font-size: var(--fs-sm); }
  .req { color: var(--lime); font-weight: 700; }
  .row { display: flex; justify-content: flex-end; gap: 8px; }
  @media (max-width: 640px) {
    .grid2 { grid-template-columns: 1fr; }
  }
</style>
