<script lang="ts">
  // The numbers: how many people asked, how many said yes, and what it is
  // worth, over the range you pick. Home is for what to do; this is for how it
  // is going.
  import Kpi from "../components/Kpi.svelte";
  import PageHeader from "../components/PageHeader.svelte";
  import ColumnChart from "../components/ColumnChart.svelte";
  import BarList from "../components/BarList.svelte";
  import db from "$db";
  import { kpis, stages, topServices, weekly } from "../lib/stats.ts";
  import { money, moneyCompact, num, shortDate } from "../lib/format.ts";
  import { LEAD_LABEL } from "../lib/pipeline.ts";
  import { quoteStats } from "../lib/quotes.ts";
  import { usd } from "../../../supabase/functions/_shared/proposal.ts";
  import type { Lead, ProposalRow, Quote } from "../lib/types.ts";

  let { leads, quotes, proposals = [] }: { leads: Lead[]; quotes: Quote[]; proposals?: ProposalRow[] } = $props();

  const qs = $derived(quoteStats(proposals));
  let paidThisMonth = $state(0);
  $effect(() => {
    void proposals;
    let gone = false;
    db.payments()
      .then((pays) => {
        if (gone) return;
        const n = new Date(), start = new Date(n.getFullYear(), n.getMonth(), 1).getTime();
        paidThisMonth = pays.filter((m) => m.status === "paid" && m.kind !== "test" && m.paid_at && new Date(m.paid_at).getTime() >= start).reduce((s, m) => s + Math.round(m.amount * 100), 0);
      })
      .catch(() => { /* the other numbers still show */ });
    return () => { gone = true; };
  });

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
  const rangeLabel = $derived(RANGES.find((r) => r.weeks === weeks)!.label);
</script>

<PageHeader title="Insights" sub="How the business is doing over the last {rangeLabel}.">
  <div class="seg" role="group" aria-label="Time range">
    {#each RANGES as r (r.weeks)}
      <button aria-pressed={weeks === r.weeks} onclick={() => (weeks = r.weeks)}>{r.label}</button>
    {/each}
  </div>
</PageHeader>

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
  .grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 16px; }
  .wide { grid-column: span 3; }
  .side { grid-column: span 1; display: flex; flex-direction: column; }
  .scroll { overflow-x: auto; max-height: 240px; }
  .qk { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 18px 20px; }
  .quiet { font-size: var(--fs-sm); padding: 6px 0; }
  .more { font-size: var(--fs-sm); font-weight: 500; color: var(--text-2); text-decoration: none; }
  .more:hover { color: var(--text); text-decoration: underline; text-underline-offset: 3px; }
  @media (max-width: 1180px) {
    .grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .wide, .side { grid-column: span 2; }
  }
  @media (max-width: 720px) {
    .grid { gap: 12px; }
  }
</style>
