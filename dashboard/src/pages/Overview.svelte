<script lang="ts">
  import Icon from "../components/Icon.svelte";
  import Guide from "../components/Guide.svelte";
  import PageHeader from "../components/PageHeader.svelte";
  import db from "$db";
  import { ago, money, num } from "../lib/format.ts";
  import { go } from "../lib/nav.svelte.ts";
  import { LEAD_STAGES, PROSPECT_STAGES, leadStage, prospectStage, type Attention, type Guide as GuideT, type GuideAction } from "../lib/pipeline.ts";
  import { describeEvent, ownerOf } from "../lib/quotes.ts";
  import type { Client, ClientService, Lead, Project, Prospect, ProposalEvent, ProposalRow } from "../lib/types.ts";

  // Home answers two questions: what do I do now (one next step, then the rest
  // of the queue), and where does everything stand (every section, with how
  // many sit at each stage). The numbers over time live on Insights.
  let { leads, clients = [], clientLines = [], proposals = [], prospects = [], projects = [], todo = [] }: {
    leads: Lead[]; clients?: Client[]; clientLines?: ClientService[]; proposals?: ProposalRow[]; prospects?: Prospect[]; projects?: Project[];
    /** What is waiting on you, most urgent first. */
    todo?: Attention[];
  } = $props();

  const quoteById = $derived(new Map(proposals.map((p) => [p.id, p])));
  let events = $state<ProposalEvent[]>([]);
  $effect(() => {
    void proposals;
    let gone = false;
    db.recentProposalEvents(6).then((e) => { if (!gone) events = e; }).catch(() => { /* activity just stays empty */ });
    return () => { gone = true; };
  });
  const who = (p: ProposalRow | undefined) => (p ? ownerOf(p, clients, leads)?.label ?? p.recipient_name : "");

  const today = new Date().toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" });

  // The one thing to do now, in the same card every record opens with.
  const first = $derived(todo[0]);
  const next = $derived<GuideT>(first
    ? { title: first.title, say: first.detail, actions: [{ act: "go", label: first.action, href: first.href, kind: "primary" }] }
    : { title: "You're caught up", say: "Nothing is waiting on you. Find new businesses to keep the pipeline moving.", actions: [{ act: "add", label: "Add prospects", kind: "primary" }] });
  const act = (a: GuideAction) => { if (a.act === "add") go("#/prospects", "scan"); };

  // Every section of the business, in the order work moves through it, with
  // how many sit at each stage. Each line opens that stage. A dot marks the
  // stages where the next move is yours.
  type Row = { key: string; label: string; count: number; href: string; yours: boolean };
  const board = $derived.by(() => {
    const live = { leads: leads.filter((l) => !l.archived_at), prospects: prospects.filter((p) => !p.archived_at), quotes: proposals.filter((p) => !p.archived_at) };
    const wonOpen = live.leads.filter((l) => l.status === "won" && !clients.some((c) => c.lead_id === l.id)).length;
    const lane = (base: string, stagesOf: { key: string; label: string; closed?: boolean }[], at: string[], yours: string[], skip: string[] = []): Row[] =>
      stagesOf.filter((x) => !x.closed && !skip.includes(x.key)).map((x) => {
        const count = at.filter((k) => k === x.key).length;
        return { key: x.key, label: x.label, count, href: `${base}?stage=${x.key}`, yours: yours.includes(x.key) && (x.key === "won" ? wonOpen : count) > 0 };
      });
    const count = <T,>(xs: T[], f: (x: T) => boolean) => xs.filter(f).length;
    const row = (base: string, key: string, label: string, n: number, yours = false): Row => ({ key, label, count: n, href: `${base}?stage=${key}`, yours: yours && n > 0 });
    const active = clients.filter((c) => c.status === "active");
    const ids = new Set(active.map((c) => c.id));
    const mrr = clientLines.filter((l) => l.billing === "monthly" && ids.has(l.client_id)).reduce((s, l) => s + l.amount, 0);
    return [
      { name: "Prospects", href: "#/prospects", say: "Businesses you found", rows: lane("#/prospects", PROSPECT_STAGES, live.prospects.map(prospectStage), ["new", "audited", "responded"], ["converted"]) },
      { name: "Leads", href: "#/leads", say: "People who want a quote", rows: lane("#/leads", LEAD_STAGES, live.leads.map(leadStage), ["new", "contacted", "won"]) },
      { name: "Quotes", href: "#/quotes", say: "What you have sent", rows: [
        row("#/quotes", "draft", "Draft", count(live.quotes, (p) => p.status === "draft"), true),
        row("#/quotes", "sent", "Sent", count(live.quotes, (p) => p.status === "sent")),
        row("#/quotes", "viewed", "Viewed", count(live.quotes, (p) => p.status === "viewed")),
        row("#/quotes", "accepted", "Accepted", count(live.quotes, (p) => p.status === "accepted")),
      ] },
      { name: "Clients", href: "#/clients", say: `${money(mrr)}/mo recurring`, rows: [
        row("#/clients", "active", "Active", active.length),
        row("#/clients", "paused", "Paused", count(clients, (c) => c.status === "paused")),
      ] },
      { name: "Projects", href: "#/projects", say: "Work for clients", rows: [
        row("#/projects", "potential", "Potential", count(projects, (p) => p.status === "potential")),
        row("#/projects", "proposed", "Proposed", count(projects, (p) => p.status === "proposed")),
        row("#/projects", "in_progress", "In progress", count(projects, (p) => p.status === "in_progress"), true),
        row("#/projects", "on_hold", "On hold", count(projects, (p) => p.status === "on_hold")),
      ] },
    ];
  });
</script>

<PageHeader title="Home" sub={today} />

<Guide guide={next} onact={act}>
  {#if todo.length > 1}<span class="more-count">{todo.length - 1} more after this</span>{/if}
</Guide>

<section class="stand" aria-labelledby="stand-h">
  <div class="sechead">
    <h2 id="stand-h">Where everything stands</h2>
    <p class="legend"><i class="dot" aria-hidden="true"></i> Your move</p>
  </div>
  <div class="board">
    {#each board as lane, i (lane.name)}
      {#if i}<span class="join" aria-hidden="true"><Icon name="arrow-right" size={14} /></span>{/if}
      <nav class="lane" aria-label={lane.name}>
        <a class="lanehead" href={lane.href}><strong>{lane.name}</strong><span>{lane.say}</span></a>
        <ul>
          {#each lane.rows as x (x.key)}
            <li>
              <a class="stagecell" href={x.href}>
                <span class="l">{x.label}{#if x.yours}<i class="dot" aria-hidden="true"></i><span class="sr-only"> (your move)</span>{/if}</span>
                <span class="n num" class:zero={!x.count}>{num(x.count)}</span>
              </a>
            </li>
          {/each}
        </ul>
      </nav>
    {/each}
  </div>
</section>

<div class="top">
  <section class="card flush" aria-labelledby="todo-h">
    <div class="listhead">
      <h2 id="todo-h">After that</h2>
      {#if todo.length > 1}<span class="tag num">{todo.length - 1}</span>{/if}
    </div>
    {#if todo.length > 1}
      <ul class="todo">
        {#each todo.slice(1) as t (t.key)}
          <li>
            <a href={t.href}>
              <span class="what"><strong>{t.title}</strong><span>{t.detail}</span></span>
              <span class="do">{t.action} <Icon name="arrow-right" size={14} /></span>
            </a>
          </li>
        {/each}
      </ul>
    {:else}
      <p class="clear"><Icon name="check" size={16} /> {todo.length ? "That is the only thing waiting on you." : "Nothing else is waiting on you."}</p>
    {/if}
  </section>

  <section class="card" aria-labelledby="act-h">
    <div class="card-head"><h2 id="act-h">Latest on your quotes</h2><a class="more" href="#/quotes">All quotes</a></div>
    {#if events.length}
      <ul class="qact">
        {#each events as e (e.id)}
          {@const p = quoteById.get(e.proposal_id)}
          <li>
            <a href="#/quotes/{e.proposal_id}">
              <span class="who"><strong>{p ? `Q${p.number}` : "Quote"} {who(p)}</strong><span class="muted">{describeEvent(e)}</span></span>
              <span class="muted when">{ago(e.at)}</span>
            </a>
          </li>
        {/each}
      </ul>
    {:else}
      <p class="muted quiet">Sends, views and acceptances will appear here.</p>
    {/if}
    <p class="foot"><a class="more" href="#/insights">See the numbers on Insights <Icon name="arrow-right" size={13} /></a></p>
  </section>
</div>

<style>
  .more-count { font-size: var(--fs-sm); color: var(--muted); }
  .stand { margin: 20px 0; }
  .sechead { display: flex; align-items: baseline; justify-content: space-between; gap: 12px; margin-bottom: 10px; }
  .sechead h2 { font-size: var(--fs-md); font-weight: 600; }
  .legend { display: flex; align-items: center; gap: 7px; font-size: var(--fs-sm); color: var(--muted); }
  /* Every section side by side, in the order work moves through them. */
  .board { display: flex; align-items: stretch; gap: 6px; }
  .lane { flex: 1 1 0; min-width: 0; display: flex; flex-direction: column; border: 1px solid var(--line); border-radius: var(--radius); background: var(--surface); overflow: hidden; }
  .lanehead { display: flex; flex-direction: column; gap: 1px; padding: 12px 14px; border-bottom: 1px solid var(--line); text-decoration: none; }
  .lanehead strong { font-weight: 600; }
  .lanehead span { color: var(--muted); font-size: var(--fs-xs); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .lanehead:hover strong { text-decoration: underline; text-underline-offset: 3px; }
  .lanehead:focus-visible, .stagecell:focus-visible { outline-offset: -2px; }
  .lane ul { list-style: none; padding: 4px 0; }
  .stagecell { display: flex; align-items: center; justify-content: space-between; gap: 10px; min-height: 36px; padding: 4px 14px; text-decoration: none; transition: background 0.1s; }
  .stagecell:hover { background: var(--surface-2); }
  .l { display: flex; align-items: center; gap: 7px; min-width: 0; font-size: var(--fs-sm); color: var(--text-2); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .n { font-weight: 650; }
  .n.zero { color: var(--muted); font-weight: 500; }
  .dot { flex: none; display: inline-block; width: 7px; height: 7px; border-radius: 50%; background: var(--lime); }
  .join { flex: none; display: grid; place-items: center; color: var(--muted); }
  @media (max-width: 1180px) {
    .board { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }
    .join { display: none; }
  }
  @media (max-width: 520px) {
    .stagecell { min-height: 40px; padding-inline: 12px; }
    .lanehead { padding-inline: 12px; }
  }

  .top { display: grid; grid-template-columns: minmax(0, 2fr) minmax(0, 1fr); gap: 16px; align-items: start; }
  .listhead { display: flex; align-items: center; gap: 8px; padding: 14px 16px; border-bottom: 1px solid var(--line); }
  .listhead h2 { font-size: var(--fs-md); font-weight: 600; }
  .todo { list-style: none; }
  .todo li + li { border-top: 1px solid var(--line); }
  .todo a { display: flex; align-items: center; gap: 16px; min-height: 56px; padding: 10px 16px; text-decoration: none; transition: background 0.1s; }
  .todo a:hover { background: var(--surface-2); }
  .todo a:focus-visible { outline-offset: -2px; }
  .what { flex: 1; min-width: 0; display: flex; flex-direction: column; }
  .what strong { font-weight: 550; }
  .what span { font-size: var(--fs-sm); color: var(--muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .do { flex: none; display: inline-flex; align-items: center; gap: 6px; font-size: var(--fs-sm); font-weight: 550; color: var(--text-2); }
  .todo a:hover .do { color: var(--text); }
  .clear { display: flex; align-items: center; gap: 10px; padding: 20px 16px; color: var(--text-2); }
  .clear :global(svg) { color: var(--good-text); flex: none; }
  .quiet { font-size: var(--fs-sm); padding: 6px 0; }
  .more { display: inline-flex; align-items: center; gap: 5px; font-size: var(--fs-sm); font-weight: 500; color: var(--text-2); text-decoration: none; }
  .more:hover { color: var(--text); text-decoration: underline; text-underline-offset: 3px; }
  .foot { margin-top: 12px; padding-top: 12px; border-top: 1px solid var(--line); }
  .who { display: flex; flex-direction: column; min-width: 0; }
  .who strong { font-weight: 550; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .who span { font-size: var(--fs-sm); }
  .qact { list-style: none; }
  .qact a { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; gap: 10px; padding: 8px; margin: 0 -8px; border-radius: var(--radius-sm); text-decoration: none; }
  .qact a:hover { background: var(--surface-2); }
  .qact li + li { border-top: 1px solid var(--line); }
  .when { font-size: var(--fs-xs); white-space: nowrap; }
  @media (max-width: 1180px) {
    .top { grid-template-columns: minmax(0, 1fr); }
  }
  @media (max-width: 720px) {
    .todo a { flex-wrap: wrap; gap: 4px 16px; }
    .what span { white-space: normal; }
  }
</style>
