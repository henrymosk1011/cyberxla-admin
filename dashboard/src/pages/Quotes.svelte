<script lang="ts">
  // The quotes workspace. The stages run across the top in the order a quote
  // moves through them (draft, sent, viewed, changes asked, accepted); the
  // quotes at the chosen stage are on the left; the open quote, with its next
  // step, its editor and its preview, is on the right. Payments is the same
  // page's other view.
  import Icon from "../components/Icon.svelte";
  import { tick, untrack } from "svelte";
  import db from "$db";
  import EmptyState from "../components/EmptyState.svelte";
  import Field from "../components/Field.svelte";
  import LoadState from "../components/LoadState.svelte";
  import Menu from "../components/Menu.svelte";
  import Modal from "../components/Modal.svelte";
  import StageBar from "../components/StageBar.svelte";
  import Payments from "./Payments.svelte";
  import { by, text } from "../lib/sort.ts";
  import { ago, localDay, shortDate } from "../lib/format.ts";
  import { messageOf } from "../lib/toast.svelte.ts";
  import { arrival, intent, leave } from "../lib/nav.svelte.ts";
  import { ownerOptions, parseOwner } from "../lib/projects.ts";
  import { ownerOf, quoteNo, quoteStats, quoteValue } from "../lib/quotes.ts";
  import { QUOTE_STAGES, QUOTE_STAGE_LABEL, quoteStage, quoteWhen, type QuoteStage } from "../lib/quotesFlow.ts";
  import { quotesView as v } from "../lib/view.svelte.ts";
  import { blankDoc, usd } from "../../../supabase/functions/_shared/proposal.ts";
  import type { Client, Lead, Project, ProposalRow, ProposalTemplate } from "../lib/types.ts";

  let { proposals, clients, leads, projects, version, onchanged, view = "list", selected = null, stage = "", newFor = "", autoact = "" }: {
    proposals: ProposalRow[]; clients: Client[]; leads: Lead[]; projects: Project[];
    version: number;
    onchanged: () => void;
    view?: "list" | "payments";
    /** The quote in the address, if one is. */
    selected?: string | null;
    /** The stage in the address, if one is. */
    stage?: string;
    /** "lead:<id>" or "client:<id>" from a lead's or client's New quote button: opens the dialog for them. */
    newFor?: string;
    /** From a link that says to send or publish the open quote right away. */
    autoact?: "" | "send" | "publish";
  } = $props();

  const SORTS = [
    { key: "recent", label: "Last activity" },
    { key: "value", label: "Total" },
    { key: "number", label: "Number" },
    { key: "valid", label: "Valid until" },
    { key: "name", label: "Who it is for" },
  ];
  let payQ = $state("");

  // Two panes need room. Below this the list and the record take turns.
  let wide = $state(matchMedia("(min-width: 1100px)").matches);
  $effect(() => {
    const mq = matchMedia("(min-width: 1100px)");
    const on = () => (wide = mq.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  });

  // The record is the heavy part (the editor and the preview), so it loads on its own.
  type Detail = typeof import("./QuoteDetail.svelte").default;
  let Detail = $state<Detail | null>(null);
  let detailError = $state("");
  function loadDetail() {
    detailError = "";
    import("./QuoteDetail.svelte").then((m) => (Detail = m.default), () => (detailError = "Check your connection and try again."));
  }
  loadDetail();

  const isStage = (s: string): s is QuoteStage => QUOTE_STAGES.some((x) => x.key === s);
  const who = (p: ProposalRow) => ownerOf(p, clients, leads)?.label ?? (p.recipient_name || "Unknown");
  const counts = $derived(Object.fromEntries(QUOTE_STAGES.map((s) => [s.key, proposals.filter((p) => quoteStage(p) === s.key).length])) as Record<QuoteStage, number>);
  const sel = $derived(selected ? proposals.find((p) => p.id === selected) ?? null : null);
  // The stage showing: the open quote's own, else the one asked for, else where you were, else the first with work in it.
  const at = $derived<QuoteStage>(sel ? quoteStage(sel) : isStage(stage) ? stage : isStage(v.stage) ? v.stage : QUOTE_STAGES.find((s) => !s.closed && counts[s.key])?.key ?? "draft");
  $effect(() => { v.stage = at; });
  const here = $derived(QUOTE_STAGES.find((s) => s.key === at)!);

  const q = $derived(v.q.trim().toLowerCase());
  const worth = (p: ProposalRow) => { const x = quoteValue(p); return x.once + x.monthly * 12; };
  const order = $derived.by(() => {
    const newest = (a: ProposalRow, b: ProposalRow) => b.number - a.number;
    if (v.sort === "value") return by<ProposalRow>((a, b) => worth(b) - worth(a), newest);
    if (v.sort === "number") return newest;
    if (v.sort === "valid") return by<ProposalRow>((a, b) => a.valid_until.localeCompare(b.valid_until), newest);
    if (v.sort === "name") return by<ProposalRow>((a, b) => text(who(a), who(b)), newest);
    return by<ProposalRow>((a, b) => quoteWhen(b).localeCompare(quoteWhen(a)), newest);
  });
  const searched = $derived(q ? proposals.filter((p) => [quoteNo(p), p.title, who(p), p.recipient_name, p.recipient_email ?? ""].some((x) => x.toLowerCase().includes(q))) : proposals);
  const rows = $derived((q ? searched : proposals.filter((p) => quoteStage(p) === at)).slice().sort(order));
  $effect(() => { v.order = view === "list" ? rows.map((p) => p.id) : []; });

  // On a wide screen a stage always has a quote open: the first one, until you
  // pick another. The one that opened by itself stays open while it is still in
  // the list, so a refresh or a new sort never swaps the editor under you; and
  // when the list drops it (a search, say), its unsaved edits get to save, or
  // ask, before another quote takes its place.
  let last: string | null = null;
  let latest = { want: false, ids: [] as string[] };
  const pick = () => (latest.want ? (last && latest.ids.includes(last) ? last : latest.ids[0] ?? null) : null);
  let auto = $state<string | null>(untrack(() => (view === "list" && wide && !selected ? rows[0]?.id ?? null : null)));
  let settling = false;
  async function settle() {
    if (settling || pick() === auto) return;
    const guard = auto && !selected ? leave.guard : null;
    if (guard) {
      settling = true;
      const ok = await guard();
      settling = false;
      if (!ok) return;
      if (leave.guard === guard) leave.guard = null;
    }
    auto = pick();
  }
  $effect(() => {
    latest = { want: view === "list" && wide && !selected, ids: rows.map((p) => p.id) };
    untrack(settle);
  });
  const openId = $derived(view === "list" ? selected ?? auto : null);
  $effect(() => { if (openId) last = openId; });
  const open = $derived(openId ? proposals.find((p) => p.id === openId) ?? null : null);

  const tabs = $derived(QUOTE_STAGES.filter((s) => !["revoked", "archived"].includes(s.key) || counts[s.key] || at === s.key)
    .map((s) => ({ key: s.key, label: s.label, count: counts[s.key], href: `#/quotes?stage=${s.key}`, closed: s.closed })));
  const stats = $derived(quoteStats(proposals));
  // The key numbers, in one line beside the title. A part with nothing to say is left out.
  const summary = $derived.by(() => {
    const parts: string[] = [];
    if (stats.open) parts.push(`${stats.open} open worth ${usd(stats.openValue)}${stats.openMonthly ? `, plus ${usd(stats.openMonthly)}/mo` : ""}`);
    if (stats.sentThisMonth) parts.push(`${stats.sentThisMonth} sent this month`);
    if (stats.winRate !== null) parts.push(`${Math.round(stats.winRate * 100)}% win rate`);
    if (stats.avgDaysToAccept !== null) parts.push(`${stats.avgDaysToAccept} ${stats.avgDaysToAccept === 1 ? "day" : "days"} to accept`);
    return parts.join(" · ") || "Nothing out with a client right now";
  });
  const today = localDay();

  function line(p: ProposalRow): string {
    const late = ["sent", "viewed", "changes_requested"].includes(p.status) && p.valid_until < today;
    return [
      q ? QUOTE_STAGE_LABEL[quoteStage(p)] : "", who(p),
      p.revising ? "revising" : "",
      p.status === "scheduled" && p.scheduled_at ? `goes out ${shortDate(p.scheduled_at)}` : "",
      p.status === "sent" && p.link_only ? "not emailed" : "",
      late ? `valid until ${shortDate(p.valid_until + "T12:00:00")} has passed` : "",
    ].filter(Boolean).join(" · ");
  }

  // The page title takes focus on arrival, unless a quote is open: then its title does.
  function heading(el: HTMLElement) {
    el.tabIndex = -1;
    if (!selected && arrival.pending) { arrival.pending = false; el.focus({ preventScroll: true }); }
  }

  // New quote
  let creating = $state(false);
  let busy = $state(false);
  let formError = $state("");
  let errors = $state<{ owner?: string; title?: string; name?: string; email?: string }>({});
  let templates = $state<ProposalTemplate[]>([]);
  let form = $state(blank());
  function blank() { return { template: "", owner: "", title: "", lead: { name: "", company: "", email: "" } }; }
  const choices = $derived(ownerOptions(clients, leads));
  async function startNew() {
    creating = true;
    try { templates = await db.templates(); } catch { templates = []; }
    if (!form.template && templates[0]) { form.template = templates[0].id; form.title = templates[0].title; }
  }
  function pickTemplate(id: string) {
    form.template = id;
    const t = templates.find((x) => x.id === id);
    if (t && (!form.title || templates.some((x) => x.title === form.title))) form.title = t.title;
  }
  // From a lead's or client's page: open New quote for them, once.
  $effect(() => {
    const start = untrack(() => newFor);
    if (!parseOwner(start)) return;
    history.replaceState(history.state, "", "#/quotes");
    untrack(() => startNew().then(() => { form.owner = start; }));
  });
  // "New quote" from the command bar.
  $effect(() => {
    if (intent.do !== "new") return;
    intent.do = ""; intent.arg = "";
    untrack(() => startNew());
  });
  const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
  async function create(e: SubmitEvent) {
    e.preventDefault();
    formError = ""; errors = {};
    if (!form.owner) errors.owner = "Pick who it's for.";
    if (form.owner === "new") {
      if (!form.lead.name.trim()) errors.name = "Add their name.";
      if (!EMAIL.test(form.lead.email.trim())) errors.email = "Add a valid email.";
    }
    if (!form.title.trim()) errors.title = "Give it a title.";
    const first = errors.owner ? "nq-owner" : errors.name ? "nq-lname" : errors.email ? "nq-lemail" : errors.title ? "nq-title" : "";
    if (first) { await tick(); document.getElementById(first)?.focus(); return; }
    busy = true;
    try {
      let owner = parseOwner(form.owner);
      let name = "", email: string | null = null;
      if (form.owner === "new") {
        const lid = await db.createLead({ name: form.lead.name.trim(), company: form.lead.company.trim() || null, email: form.lead.email.trim(), phone: null });
        owner = { lead_id: lid, client_id: null };
        name = form.lead.name.trim(); email = form.lead.email.trim().toLowerCase();
      } else {
        const o = ownerOf(owner!, clients, leads);
        name = o?.contact ?? ""; email = o?.email ?? null;
      }
      // A copy of the template, out of the page's reactive state, so it can be stored.
      const t = templates.find((x) => x.id === form.template);
      const settings = await db.quoteSettings().catch(() => null);
      const days = settings?.default_valid_days ?? 30;
      const id = await db.createProposal({
        ...owner!, title: form.title.trim(), recipient_name: name, recipient_email: email, cc: [],
        prepared_on: localDay(), valid_until: localDay(days), content: t ? $state.snapshot(t.content) : blankDoc(), internal: t ? $state.snapshot(t.internal) : {}, internal_notes: null, reminders: false,
      });
      creating = false;
      form = blank();
      v.q = "";
      onchanged();
      location.hash = `#/quotes/${id}`;
    } catch (err) {
      formError = messageOf(err, "Couldn't create the quote.");
    } finally {
      busy = false;
    }
  }
</script>

<div class="ws" class:has-record={!!selected}>
  <header class="ws-head">
    <div class="ws-titles">
      <h1 use:heading>Quotes</h1>
      <p class="sub">{view === "payments" ? "Card payments for deposits and full payments, through Stripe Checkout." : summary}</p>
    </div>
    <div class="ws-tools">
      {#if view === "payments"}
        <input class="input search" type="search" placeholder="Search payments" aria-label="Search payments by quote, kind or status" bind:value={payQ} />
      {:else}
        <input class="input search" type="search" placeholder="Search quotes" aria-label="Search quotes by number, title, client or recipient" bind:value={v.q} />
      {/if}
      <div class="seg" role="group" aria-label="View">
        <button aria-pressed={view === "list"} onclick={() => (location.hash = "#/quotes")}>Quotes</button>
        <button aria-pressed={view === "payments"} onclick={() => (location.hash = "#/quotes/payments")}>Payments</button>
      </div>
      <Menu label="More actions for quotes" items={[
        { label: "Quote templates", hint: "What a new quote starts from", onselect: () => (location.hash = "#/quotes/templates") },
        { label: "Quote email settings", hint: "Who it comes from, and the reminders", onselect: () => (location.hash = "#/quotes/settings") },
      ]} />
      <button class="btn primary" onclick={startNew}><Icon name="plus" size={15} /> New quote</button>
    </div>
  </header>

  {#if view === "payments"}
    <Payments {proposals} q={payQ} />
  {:else if !proposals.length}
    <div class="ws-blank">
      <EmptyState title="No quotes yet" text="A quote is what you send a lead or a client: tiers, prices, and a link they can accept. Start one from a template, or from scratch.">
        <button class="btn primary" onclick={startNew}>New quote</button>
        <a class="btn" href="#/leads">Go to leads</a>
      </EmptyState>
    </div>
  {:else}
    <div class="ws-stages">
      <StageBar label="Quote stages" {tabs} value={q ? "" : at} flow onpick={() => (v.q = "")} />
    </div>
    <div class="ws-body">
      <section class="ws-list" aria-label={q ? "Search results" : `${here.label} quotes`}>
        <div class="ws-listhead">
          {#if q}
            <p class="hint">{rows.length} {rows.length === 1 ? "quote matches" : "quotes match"} “{v.q.trim()}” across every stage.</p>
            <div class="bar"><button class="linkbtn" onclick={() => (v.q = "")}>Clear search</button></div>
          {:else}
            <p class="hint">{here.hint}</p>
            {#if rows.length > 1}
              <div class="bar">
                <span class="num">{rows.length} quotes</span>
                <label>Sort <select aria-label="Sort quotes" bind:value={v.sort}>{#each SORTS as s (s.key)}<option value={s.key}>{s.label}</option>{/each}</select></label>
              </div>
            {/if}
          {/if}
        </div>
        {#if rows.length}
          <ul class="ws-rows">
            {#each rows as p (p.id)}
              {@const val = quoteValue(p)}
              <li class="ws-row">
                <a href="#/quotes/{p.id}" aria-current={openId === p.id ? "true" : undefined}>
                  <span class="nm"><span class="no num">{quoteNo(p)}</span> {p.title}</span>
                  <span class="sb">{line(p)}</span>
                  <span class="rt">
                    <strong class="num">{val.once || !val.monthly ? usd(val.once) : usd(val.monthly)}{#if val.monthly}<small>{val.once ? ` + ${usd(val.monthly)}` : ""}/mo</small>{/if}</strong>
                    <span>{ago(quoteWhen(p))}</span>
                  </span>
                </a>
              </li>
            {/each}
          </ul>
        {:else}
          <p class="ws-none">{q ? "No quotes match." : here.empty}{#if !q && at === "draft"}<br /><button class="btn sm" onclick={startNew}>New quote</button>{/if}</p>
        {/if}
      </section>

      <section class="ws-pane" aria-label="Quote">
        {#if openId && Detail}
          {#key openId}
            <Detail id={openId} autoact={selected === openId ? autoact : ""} {version} {clients} {leads} {projects} {onchanged}
              back={{ href: `#/quotes?stage=${at}`, label: q ? "Quotes" : `Quotes · ${here.label}` }} known={!!open} />
          {/key}
        {:else if openId}
          <div class="pane"><LoadState error={detailError} what="this quote" onretry={loadDetail} /></div>
        {:else}
          <div class="ws-blank">
            <EmptyState title={q ? "No quotes match" : `Nothing in ${here.label}`} text={q ? "Try a quote number, a title, a client or a recipient." : here.empty}>
              {#if !q && at === "draft"}<button class="btn primary" onclick={startNew}>New quote</button>{/if}
            </EmptyState>
          </div>
        {/if}
      </section>
    </div>
  {/if}
</div>

<Modal open={creating} title="New quote" onclose={() => (creating = false)} persistent={busy}>
  <form class="form" onsubmit={create} novalidate>
    <Field id="nq-tpl" label="Start from">
      {#snippet children(a)}
        <select {...a} class="input" value={form.template} onchange={(e) => pickTemplate(e.currentTarget.value)}>
          {#each templates as t (t.id)}<option value={t.id}>{t.name}</option>{/each}
          <option value="">A blank quote</option>
        </select>
      {/snippet}
    </Field>
    <Field id="nq-owner" label="For" required error={errors.owner}>
      {#snippet children(a)}
        <select {...a} class="input" bind:value={form.owner}>
          <option value="" disabled>Pick a client or lead</option>
          {#if choices.clients.length}<optgroup label="Clients">{#each choices.clients as c (c.value)}<option value={c.value}>{c.label}</option>{/each}</optgroup>{/if}
          {#if choices.leads.length}<optgroup label="Leads">{#each choices.leads as l (l.value)}<option value={l.value}>{l.label}</option>{/each}</optgroup>{/if}
          <option value="new">New lead…</option>
        </select>
      {/snippet}
    </Field>
    {#if form.owner === "new"}
      <div class="grid2">
        <Field id="nq-lname" label="Their name" required error={errors.name}>{#snippet children(a)}<input {...a} class="input" maxlength="120" bind:value={form.lead.name} />{/snippet}</Field>
        <Field id="nq-lcompany" label="Company">{#snippet children(a)}<input {...a} class="input" maxlength="160" bind:value={form.lead.company} />{/snippet}</Field>
        <Field id="nq-lemail" label="Email" required wide error={errors.email}>{#snippet children(a)}<input {...a} class="input" type="email" maxlength="254" bind:value={form.lead.email} />{/snippet}</Field>
      </div>
    {/if}
    <Field id="nq-title" label="Title" required error={errors.title} hint="For example: Google Workspace migration">{#snippet children(a)}<input {...a} class="input" maxlength="120" bind:value={form.title} />{/snippet}</Field>
    <p class="muted hint">It gets the next number (Q{Math.max(1000, ...proposals.map((p) => p.number)) + 1} or later) and opens in the editor.</p>
    {#if formError}<p class="error" role="alert">{formError}</p>{/if}
    <div class="row">
      <button type="button" class="btn ghost" onclick={() => { creating = false; form = blank(); }}>Cancel</button>
      <button class="btn primary" disabled={busy}>{busy ? "Creating…" : "Create quote"}</button>
    </div>
  </form>
</Modal>

<style>
  .no { color: var(--text-2); font-weight: 500; margin-right: 2px; }
  .ws-row a[aria-current] .no { color: var(--text); }
  .form { display: flex; flex-direction: column; gap: 14px; }
  .form :global(.input) { width: 100%; min-width: 0; }
  .grid2 { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
  .hint { font-size: var(--fs-sm); }
  .row { display: flex; justify-content: flex-end; gap: 8px; }
  @media (max-width: 640px) { .grid2 { grid-template-columns: 1fr; } }
</style>
