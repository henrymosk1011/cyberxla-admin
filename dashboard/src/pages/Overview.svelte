<script lang="ts">
  import Icon from "../components/Icon.svelte";
  import Kpi from "../components/Kpi.svelte";
  import PageHeader from "../components/PageHeader.svelte";
  import ColumnChart from "../components/ColumnChart.svelte";
  import BarList from "../components/BarList.svelte";
  import db from "$db";
  import { kpis, stages, topServices, weekly } from "../lib/stats.ts";
  import { ago, money, moneyCompact, num, shortDate } from "../lib/format.ts";
  import { LEAD_LABEL, type Attention } from "../lib/pipeline.ts";
  import { describeEvent, ownerOf, quoteStats } from "../lib/quotes.ts";
  import { usd } from "../../../supabase/functions/_shared/proposal.ts";
  import type { Client, ClientService, Lead, Prospect, ProposalEvent, ProposalRow, Quote } from "../lib/types.ts";

  // Home answers three questions in order: what needs me now, where does
  // everything stand, and how is the business doing.
  let { leads, quotes, clients = [], clientLines = [], proposals = [], prospects = [], todo = [] }: {
    leads: Lead[]; quotes: Quote[]; clients?: Client[]; clientLines?: ClientService[]; proposals?: ProposalRow[]; prospects?: Prospect[];
    /** What is waiting on you, most urgent first. */
    todo?: Attention[];
  } = $props();

  // Outgoing quotes: the numbers, recent activity, and card payments this month.
  const qs = $derived(quoteStats(proposals));
  const quoteById = $derived(new Map(proposals.map((p) => [p.id, p])));
  let events = $state<ProposalEvent[]>([]);
  let paidThisMonth = $state(0);
  $effect(() => {
    void proposals;
    let gone = false;
    Promise.all([db.recentProposalEvents(6), db.payments()])
      .then(([e, pays]) => {
        if (gone) return;
        events = e;
        const n = new Date(), start = new Date(n.getFullYear(), n.getMonth(), 1).getTime();
        paidThisMonth = pays.filter((m) => m.status === "paid" && m.kind !== "test" && m.paid_at && new Date(m.paid_at).getTime() >= start).reduce((s, m) => s + Math.round(m.amount * 100), 0);
      })
      .catch(() => { /* the numbers above still show; activity just stays empty */ });
    return () => { gone = true; };
  });
  const who = (p: ProposalRow | undefined) => (p ? ownerOf(p, clients, leads)?.label ?? p.recipient_name : "");

  const activeClients = $derived(new Set(clients.filter((c) => c.status === "active").map((c) => c.id)));
  const mrr = $derived(clientLines.filter((l) => l.billing === "monthly" && activeClients.has(l.client_id)).reduce((s, l) => s + l.amount, 0));

  const RANGES = [
    { weeks: 4, label: "4 weeks" },
    { weeks: 12, label: "12 weeks" },
    { weeks: 26, label: "6 months" },
    { weeks: 52, label: "12 months" },
  ];
  let weeks = $state(12);
  let tableView = $state(false);

  const k = $derived(kpis(leads, quotes, weeks));
  const wk = $derived(weekly(quotes, weeks));
  const st = $derived(stages(leads));
  const svc = $derived(topServices(quotes, weeks));
  const today = new Date().toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" });
  const waitingCount = $derived(todo.reduce((n, t) => n + t.count, 0));

  // The path a business takes, with how many are at each stop right now.
  const flow = $derived.by(() => {
    const ps = prospects.filter((p) => !p.archived_at && !["converted", "declined"].includes(p.status));
    const ready = ps.filter((p) => p.status === "audited").length;
    return [
      { href: "#/prospects", label: "Prospects", value: num(ps.length), hint: ready ? `${ready} ready to send` : ps.length ? "being worked" : "none yet" },
      { href: "#/leads", label: "Open leads", value: num(k.openCount), hint: `${money(k.openMonthly)}/mo in play` },
      { href: "#/quotes", label: "Open quotes", value: num(qs.open), hint: qs.open ? `${usd(qs.openValue)} one time${qs.openMonthly ? `, ${usd(qs.openMonthly)}/mo` : ""}` : "none waiting on a client" },
      { href: "#/clients", label: "Active clients", value: num(activeClients.size), hint: `${money(mrr)}/mo recurring` },
    ];
  });
  const rangeLabel = $derived(RANGES.find((r) => r.weeks === weeks)!.label);
</script>

<PageHeader title="Home" sub={today} />

<div class="top">
  <section class="card flush" aria-labelledby="todo-h">
    <div class="listhead">
      <h2 id="todo-h">Needs attention</h2>
      {#if waitingCount}<span class="tag num">{waitingCount}</span>{/if}
    </div>
    {#if todo.length}
      <ul class="todo">
        {#each todo as t (t.key)}
          <li>
            <a href={t.href}>
              <span class="what"><strong>{t.title}</strong><span>{t.detail}</span></span>
              <span class="do">{t.action} <Icon name="arrow-right" size={14} /></span>
            </a>
          </li>
        {/each}
      </ul>
    {:else}
      <p class="clear"><Icon name="check" size={16} /> You're caught up. Nothing is waiting on you.</p>
    {/if}
  </section>

  <section class="card" aria-labelledby="act-h">
    <div class="card-head"><h2 id="act-h">Quote activity</h2><a class="more" href="#/quotes">All quotes</a></div>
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
  </section>
</div>

<nav class="flow" aria-label="Pipeline, from prospect to client">
  {#each flow as f, i (f.href)}
    <a class="stop" href={f.href}>
      <span class="eyebrow">{f.label}</span>
      <span class="fv num">{f.value}</span>
      <span class="fh">{f.hint}</span>
      {#if i < flow.length - 1}<span class="next" aria-hidden="true"><Icon name="right" size={14} /></span>{/if}
    </a>
  {/each}
</nav>

<div class="sechead">
  <h2>Performance</h2>
  <div class="seg" role="group" aria-label="Time range">
    {#each RANGES as r (r.weeks)}
      <button aria-pressed={weeks === r.weeks} onclick={() => (weeks = r.weeks)}>{r.label}</button>
    {/each}
  </div>
</div>

<div class="grid">
  <section class="card"><Kpi label="New leads" value={num(k.newLeads)} delta={k.newLeads - k.newLeadsPrev} deltaLabel="vs prior" hint="last {rangeLabel}" /></section>
  <section class="card"><Kpi label="Quote requests" value={num(k.quotes)} delta={k.quotes - k.quotesPrev} deltaLabel="vs prior" spark={wk.map((w) => w.count)} /></section>
  <section class="card"><Kpi label="Win rate" value={k.winRate === null ? "None yet" : Math.round(k.winRate * 100) + "%"} hint="{moneyCompact(k.wonMonthly)}/mo won in range" /></section>
  <section class="card"><Kpi label="Average request" value={k.avgMonthly === null ? "None yet" : money(k.avgMonthly) + "/mo"} hint="monthly, quote requests in range" /></section>

  <section class="card wide">
    <div class="card-head">
      <div><h2>Quote requests per week</h2><p class="sub">Last {rangeLabel}</p></div>
      <div class="seg" role="group" aria-label="View">
        <button aria-pressed={!tableView} onclick={() => (tableView = false)}>Chart</button>
        <button aria-pressed={tableView} onclick={() => (tableView = true)}>Table</button>
      </div>
    </div>
    {#if tableView}
      <div class="scroll">
        <table class="table">
          <thead><tr><th>Week of</th><th class="r">Quote requests</th><th class="r">Monthly quoted</th><th class="r">One time quoted</th></tr></thead>
          <tbody>
            {#each [...wk].reverse() as w (w.start.getTime())}
              <tr><td>{shortDate(w.start)}</td><td class="r num">{w.count}</td><td class="r num">{money(w.monthly)}</td><td class="r num">{money(w.oneTime)}</td></tr>
            {/each}
          </tbody>
        </table>
      </div>
    {:else}
      <ColumnChart
        label="Quote requests per week"
        integer
        data={wk.map((w) => ({ label: shortDate(w.start), value: w.count, detail: `${money(w.monthly)}/mo quoted` }))}
      />
    {/if}
  </section>

  <section class="card side">
    <div class="card-head"><div><h2>Leads by stage</h2><p class="sub">Monthly value</p></div><a class="more" href="#/board">Open board</a></div>
    <BarList
      label="Leads by stage"
      rows={st.map((s) => ({ key: s.status, label: `${LEAD_LABEL[s.status]} · ${s.count}`, value: s.monthly, display: moneyCompact(s.monthly) + "/mo", detail: `${s.count} leads, ${money(s.oneTime)} one time` }))}
    />
  </section>

  <section class="card wide">
    <div class="card-head"><div><h2>Quotes you've sent</h2></div></div>
    <div class="qk">
      <Kpi label="Sent this month" value={num(qs.sentThisMonth)} />
      <Kpi label="Quote win rate" value={qs.winRate === null ? "None yet" : Math.round(qs.winRate * 100) + "%"} hint="accepted, of accepted, declined and expired" />
      <Kpi label="Time to accept" value={qs.avgDaysToAccept === null ? "None yet" : `${qs.avgDaysToAccept} ${qs.avgDaysToAccept === 1 ? "day" : "days"}`} hint="average, from sent to accepted" />
      <Kpi label="Paid this month" value={usd(paidThisMonth)} hint="card payments through Stripe" />
    </div>
  </section>

  <section class="card side">
    <div class="card-head"><div><h2>Most requested services</h2><p class="sub">Last {rangeLabel}</p></div></div>
    {#if svc.length}
      <BarList label="Most requested services" rows={svc.map((s) => ({ key: s.id, label: s.name, value: s.count, display: `${s.count} · ${Math.round(s.share * 100)}%` }))} />
    {:else}
      <p class="muted quiet">No quote requests in this range yet.</p>
    {/if}
  </section>
</div>

<style>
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
  .more { font-size: var(--fs-sm); font-weight: 500; color: var(--text-2); text-decoration: none; }
  .more:hover { color: var(--text); text-decoration: underline; text-underline-offset: 3px; }

  .flow { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); margin: 16px 0 28px; border: 1px solid var(--line); border-radius: var(--radius); background: var(--surface); }
  .stop { position: relative; display: flex; flex-direction: column; gap: 2px; padding: 14px 16px; text-decoration: none; transition: background 0.1s; min-width: 0; }
  /* Hairlines between the stops, drawn as shadows so the strip keeps one plain border. */
  .stop + .stop { box-shadow: -1px 0 0 var(--line); }
  .stop:first-child { border-radius: var(--radius) 0 0 var(--radius); }
  .stop:last-child { border-radius: 0 var(--radius) var(--radius) 0; }
  .stop:hover { background: var(--surface-2); }
  .stop:focus-visible { outline-offset: -2px; }
  .fv { font-size: var(--fs-2xl); font-weight: 650; letter-spacing: -0.03em; line-height: 1.15; }
  .fh { font-size: var(--fs-sm); color: var(--muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .next { position: absolute; right: -11px; top: 50%; z-index: 1; display: grid; place-items: center; width: 22px; height: 22px; margin-top: -11px; border: 1px solid var(--line-2); border-radius: 50%; background: var(--surface); color: var(--muted); }

  .sechead { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 12px; }
  .sechead h2 { font-size: var(--fs-lg); letter-spacing: -0.015em; }
  .grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 16px; }
  .wide { grid-column: span 3; }
  .side { grid-column: span 1; display: flex; flex-direction: column; }
  .scroll { overflow-x: auto; max-height: 240px; }
  .who { display: flex; flex-direction: column; min-width: 0; }
  .who strong { font-weight: 550; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .who span { font-size: var(--fs-sm); }
  .qk { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 18px 20px; }
  .qact { list-style: none; }
  .qact a { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; gap: 10px; padding: 8px; margin: 0 -8px; border-radius: var(--radius-sm); text-decoration: none; }
  .qact a:hover { background: var(--surface-2); }
  .qact li + li { border-top: 1px solid var(--line); }
  .when { font-size: var(--fs-xs); white-space: nowrap; }
  @media (max-width: 1180px) {
    .top { grid-template-columns: minmax(0, 1fr); }
    .grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .wide, .side { grid-column: span 2; }
  }
  @media (max-width: 720px) {
    .flow { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .stop:nth-child(odd) { box-shadow: none; }
    .stop:nth-child(3) { box-shadow: 0 -1px 0 var(--line); }
    .stop:nth-child(4) { box-shadow: -1px 0 0 var(--line), 0 -1px 0 var(--line); }
    .stop:first-child { border-radius: var(--radius) 0 0 0; }
    .stop:last-child { border-radius: 0 0 var(--radius) 0; }
    .next { display: none; }
    .sechead { flex-wrap: wrap; }
    .grid { gap: 12px; }
    .todo a { flex-wrap: wrap; gap: 4px 16px; }
    .what span { white-space: normal; }
  }
</style>
