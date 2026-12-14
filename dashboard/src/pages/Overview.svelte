<script lang="ts">
  import Icon from "../components/Icon.svelte";
  import Kpi from "../components/Kpi.svelte";
  import PageHeader from "../components/PageHeader.svelte";
  import ColumnChart from "../components/ColumnChart.svelte";
  import BarList from "../components/BarList.svelte";
  import db from "$db";
  import { kpis, stages, topServices, weekly } from "../lib/stats.ts";
  import { ago, money, moneyCompact, num, shortDate } from "../lib/format.ts";
  import { LEAD_LABEL, LEAD_STAGES, PROSPECT_STAGES, leadStage, prospectStage, type Attention } from "../lib/pipeline.ts";
  import { describeEvent, ownerOf, quoteStats } from "../lib/quotes.ts";
  import { usd } from "../../../supabase/functions/_shared/proposal.ts";
  import type { Client, ClientService, Lead, Prospect, ProposalEvent, ProposalRow, Quote } from "../lib/types.ts";

  // Home answers three questions in order: where does everything stand (the
  // whole path from prospect to client, on one line), what needs me now, and
  // how is the business doing.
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

  // The path a business takes, with how many are at each stage right now.
  // Every stage is a link to that stage's list. A dot marks the stages where
  // the next move is yours.
  const YOURS = new Set(["p:new", "p:audited", "p:responded", "l:new", "l:contacted", "l:won"]);
  const journey = $derived.by(() => {
    const wonOpen = leads.filter((l) => l.status === "won" && !clients.some((c) => c.lead_id === l.id)).length;
    const lane = (kind: "p" | "l", base: string, stagesOf: { key: string; label: string; closed?: boolean }[], at: string[]) =>
      stagesOf.filter((x) => !x.closed && x.key !== "converted").map((x) => {
        const count = at.filter((k) => k === x.key).length;
        const mine = x.key === "won" ? wonOpen : count;
        return { key: x.key, label: x.label, count, href: `${base}?stage=${x.key}`, yours: YOURS.has(`${kind}:${x.key}`) && mine > 0 };
      });
    return [
      { name: "Prospects", href: "#/prospects", say: "Businesses you found", stages: lane("p", "#/prospects", PROSPECT_STAGES, prospects.map(prospectStage)) },
      { name: "Leads", href: "#/leads", say: "People who want a quote", stages: lane("l", "#/leads", LEAD_STAGES, leads.map(leadStage)) },
    ];
  });
  const rangeLabel = $derived(RANGES.find((r) => r.weeks === weeks)!.label);
</script>

<PageHeader title="Home" sub={today} />

<nav class="journey" aria-label="Your pipeline, from prospect to client">
  {#each journey as lane (lane.name)}
    <div class="lane">
      <a class="lanehead" href={lane.href}><strong>{lane.name}</strong><span>{lane.say}</span></a>
      <ol>
        {#each lane.stages as x (x.key)}
          <li>
            <a class="stagecell" href={x.href}>
              <span class="n num" class:zero={!x.count}>{x.count}</span>
              <span class="l">{x.label}{#if x.yours}<i class="dot" aria-hidden="true"></i><span class="sr-only"> (your move)</span>{/if}</span>
            </a>
          </li>
        {/each}
      </ol>
    </div>
    <span class="join" aria-hidden="true"><Icon name="arrow-right" size={16} /></span>
  {/each}
  <div class="lane end">
    <a class="lanehead" href="#/clients"><strong>Clients</strong><span>Paying every month</span></a>
    <a class="stagecell" href="#/clients">
      <span class="n num" class:zero={!activeClients.size}>{num(activeClients.size)}</span>
      <span class="l">{money(mrr)}/mo recurring</span>
    </a>
  </div>
</nav>
<p class="legend"><i class="dot" aria-hidden="true"></i> Your move. {qs.open ? `${num(qs.open)} ${qs.open === 1 ? "quote is" : "quotes are"} out, worth ${usd(qs.openValue)}${qs.openMonthly ? ` plus ${usd(qs.openMonthly)}/mo` : ""}.` : "No quotes are out right now."} <a href="#/quotes">Quotes</a></p>

<div class="top">
  <section class="card flush" aria-labelledby="todo-h">
    <div class="listhead">
      <h2 id="todo-h">Do next</h2>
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
  /* The whole path on one line: prospects, then leads, then clients. */
  .journey { display: flex; align-items: stretch; gap: 8px; margin-bottom: 8px; }
  .lane { flex: 4 1 0; min-width: 0; display: flex; flex-direction: column; border: 1px solid var(--line); border-radius: var(--radius); background: var(--surface); overflow: hidden; }
  .lane.end { flex: 1.4 1 0; }
  .lanehead { display: flex; align-items: baseline; gap: 10px; padding: 10px 14px; border-bottom: 1px solid var(--line); background: var(--surface-2); text-decoration: none; font-size: var(--fs-sm); }
  .lanehead strong { font-weight: 600; }
  .lanehead span { color: var(--muted); font-size: var(--fs-xs); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .lanehead:hover strong { text-decoration: underline; text-underline-offset: 3px; }
  .lanehead:focus-visible, .stagecell:focus-visible { outline-offset: -2px; }
  .lane ol { list-style: none; flex: 1; display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); }
  .lane li { display: flex; min-width: 0; }
  .lane li + li { box-shadow: -1px 0 0 var(--line); }
  .stagecell { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; padding: 12px 14px 14px; text-decoration: none; transition: background 0.1s; }
  .stagecell:hover { background: var(--surface-2); }
  .n { font-size: var(--fs-2xl); font-weight: 650; letter-spacing: -0.03em; line-height: 1.15; }
  .n.zero { color: var(--muted); font-weight: 500; }
  .l { display: flex; align-items: center; gap: 6px; font-size: var(--fs-sm); color: var(--text-2); overflow: hidden; white-space: nowrap; }
  .dot { flex: none; display: inline-block; width: 7px; height: 7px; border-radius: 50%; background: var(--lime); }
  .join { flex: none; display: grid; place-items: center; color: var(--muted); }
  .legend { display: flex; align-items: center; gap: 7px; flex-wrap: wrap; margin-bottom: 20px; font-size: var(--fs-sm); color: var(--muted); }
  .legend a { color: var(--text-2); }
  @media (max-width: 1100px) {
    .journey { flex-direction: column; }
    .lane, .lane.end { flex: none; }
    .join { transform: rotate(90deg); height: 18px; }
  }
  @media (max-width: 520px) {
    .lane ol { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .lane li:nth-child(odd) { box-shadow: none; }
    .lane li:nth-child(n+3) { border-top: 1px solid var(--line); }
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
  .more { font-size: var(--fs-sm); font-weight: 500; color: var(--text-2); text-decoration: none; }
  .more:hover { color: var(--text); text-decoration: underline; text-underline-offset: 3px; }

  /* Hairlines between the stops, drawn as shadows so the strip keeps one plain border. */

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
    .sechead { flex-wrap: wrap; }
    .grid { gap: 12px; }
    .todo a { flex-wrap: wrap; gap: 4px 16px; }
    .what span { white-space: normal; }
  }
</style>
