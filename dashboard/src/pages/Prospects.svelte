<script lang="ts">
  // The prospects workspace. The steps run across the top in the order a
  // prospect moves through them (scan, send the report, wait, reply, lead);
  // the prospects at the chosen step are on the left; the open one, with its
  // audit and its next step, is on the right.
  import db from "$db";
  import Icon from "../components/Icon.svelte";
  import GradePill from "../components/GradePill.svelte";
  import EmptyState from "../components/EmptyState.svelte";
  import StageBar from "../components/StageBar.svelte";
  import AddProspects, { type IntakeTab } from "../components/AddProspects.svelte";
  import ProspectDetail from "./ProspectDetail.svelte";
  import { by, text } from "../lib/sort.ts";
  import { ago } from "../lib/format.ts";
  import { arrival, intent } from "../lib/nav.svelte.ts";
  import { messageOf, toast } from "../lib/toast.svelte.ts";
  import { PROSPECT_LABEL, PROSPECT_STAGES, latestAudits, prospectStage, type ProspectStage } from "../lib/pipeline.ts";
  import { prospectsView as v } from "../lib/view.svelte.ts";
  import type { AuditRow, Prospect } from "../lib/types.ts";

  let { prospects, audits, selected = null, auditId = null, stage = "", version, onchanged }: {
    prospects: Prospect[]; audits: AuditRow[];
    /** The prospect in the address, if one is. */
    selected?: string | null;
    /** Open the prospect on this audit instead of its newest. */
    auditId?: string | null;
    /** The step in the address, if one is. */
    stage?: string;
    version: number;
    onchanged?: () => void;
  } = $props();

  const SORTS = [
    { key: "recent", label: "Last activity" },
    { key: "grade", label: "Worst grade first" },
    { key: "name", label: "Name" },
  ];
  const GRADE_ORDER: Record<string, number> = { F: 1, E: 2, D: 3, C: 4, B: 5, A: 6 };

  let intake = $state<IntakeTab | null>(null);
  let intakeUrl = $state("");
  let busy = $state(false);

  let wide = $state(matchMedia("(min-width: 1100px)").matches);
  $effect(() => {
    const mq = matchMedia("(min-width: 1100px)");
    const on = () => (wide = mq.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  });

  // "Scan a website", "Find businesses" and "Add a prospect" from the command bar open the dialog here.
  $effect(() => {
    const what = intent.do;
    if (what === "scan" || what === "find" || what === "hand") {
      intakeUrl = intent.arg;
      intent.do = ""; intent.arg = "";
      intake = what;
    }
  });
  const openIntake = (t: IntakeTab) => { intakeUrl = ""; intake = t; };

  const isStage = (s: string): s is ProspectStage => PROSPECT_STAGES.some((x) => x.key === s);
  const la = $derived(latestAudits(audits));
  const counts = $derived(Object.fromEntries(PROSPECT_STAGES.map((s) => [s.key, prospects.filter((p) => prospectStage(p) === s.key).length])) as Record<ProspectStage, number>);
  const sel = $derived(selected ? prospects.find((p) => p.id === selected) ?? null : null);
  const at = $derived<ProspectStage>(sel ? prospectStage(sel) : isStage(stage) ? stage : isStage(v.stage) ? v.stage : PROSPECT_STAGES.find((s) => !s.closed && s.key !== "converted" && counts[s.key])?.key ?? "new");
  $effect(() => { v.stage = at; });
  const here = $derived(PROSPECT_STAGES.find((s) => s.key === at)!);

  const q = $derived(v.q.trim().toLowerCase());
  const order = $derived.by(() => {
    const recent = (a: Prospect, b: Prospect) => b.updated_at.localeCompare(a.updated_at);
    const g = (p: Prospect) => GRADE_ORDER[la.latest.get(p.id)?.grade ?? ""] ?? 9;
    if (v.sort === "grade") return by<Prospect>((a, b) => g(a) - g(b), recent);
    if (v.sort === "name") return by<Prospect>((a, b) => text(a.business_name, b.business_name), recent);
    return recent;
  });
  const rows = $derived((q
    ? prospects.filter((p) => [p.business_name, p.domain ?? "", p.email ?? "", p.contact_name ?? "", p.city ?? "", p.industry ?? ""].some((x) => x.toLowerCase().includes(q)))
    : prospects.filter((p) => prospectStage(p) === at)).slice().sort(order));
  $effect(() => { v.order = rows.map((p) => p.id); });

  const openId = $derived(selected ?? (wide ? rows[0]?.id ?? null : null));
  const known = $derived(!!openId && prospects.some((p) => p.id === openId));
  const tabs = $derived(PROSPECT_STAGES.filter((s) => s.key !== "archived" || counts.archived || at === "archived")
    .map((s) => ({ key: s.key, label: s.label, count: counts[s.key], href: `#/prospects?stage=${s.key}`, closed: s.closed })));
  const summary = $derived.by(() => {
    const parts = [counts.responded ? `${counts.responded} replied` : "", counts.audited ? `${counts.audited} ready to send` : "", counts.new ? `${counts.new} to scan` : "", counts.contacted ? `${counts.contacted} awaiting a reply` : ""].filter(Boolean);
    return parts.length ? parts.join(" · ") : "Find businesses, grade their public security, send them the report.";
  });
  // Everything at To scan that has a website and no scan running yet.
  const scannable = $derived(at === "new" && !q ? rows.filter((p) => !!p.website && p.status === "new" && !["queued", "running"].includes(la.latest.get(p.id)?.scan_status ?? "")) : []);

  const line = (p: Prospect) => [q ? (p.archived_at ? "Archived" : PROSPECT_LABEL[p.status]) : "", p.domain ?? (p.website ? p.website : "No website"), p.city].filter(Boolean).join(" · ");
  const scanningNow = (p: Prospect) => ["queued", "running"].includes(la.latest.get(p.id)?.scan_status ?? "");

  function heading(el: HTMLElement) {
    el.tabIndex = -1;
    if (!selected && arrival.pending) { arrival.pending = false; el.focus({ preventScroll: true }); }
  }

  async function scanAll() {
    if (!scannable.length || busy) return;
    busy = true;
    try {
      const n = await db.scanProspects(scannable.map((p) => p.id), true);
      if (n > 0) {
        await db.scanQueue();
        toast.success(`Scanning ${n} ${n === 1 ? "prospect" : "prospects"}. Each one moves to Ready to send when its grade is in.`);
      } else {
        toast.info("Already scanning", "Each of those already has a scan running.");
      }
    } catch (e) {
      toast.error(messageOf(e, "Couldn't start the scan."));
    } finally {
      busy = false;
      onchanged?.();
    }
  }
</script>

<div class="ws" class:has-record={!!selected}>
  <header class="ws-head">
    <div class="ws-titles">
      <h1 use:heading>Prospects</h1>
      <p class="sub">{summary}</p>
    </div>
    <div class="ws-tools">
      {#if prospects.length}<input class="input search" type="search" placeholder="Search prospects" aria-label="Search prospects by name, domain, email, contact, city or industry" bind:value={v.q} />{/if}
      <button class="btn primary" onclick={() => openIntake("scan")}><Icon name="plus" size={15} /> Add prospects</button>
    </div>
  </header>

  {#if !prospects.length}
    <div class="ws-blank">
      <div class="start">
        <h2>Start with a website</h2>
        <p>Type any business's site to grade its public security in about a minute. If it's worth chasing, save it and send them the report.</p>
        <div class="ways">
          <button class="btn primary lg" onclick={() => openIntake("scan")}><Icon name="bolt" size={15} /> Scan a website</button>
          <button class="btn lg" onclick={() => openIntake("find")}><Icon name="search" size={15} /> Find businesses</button>
          <button class="btn ghost lg" onclick={() => openIntake("hand")}>Add by hand</button>
          <button class="btn ghost lg" onclick={() => openIntake("csv")}>Import CSV</button>
        </div>
      </div>
    </div>
  {:else}
    <div class="ws-stages">
      <StageBar label="Prospect steps" {tabs} value={q ? "" : at} flow onpick={() => (v.q = "")} />
    </div>
    <div class="ws-body">
      <section class="ws-list" aria-label={q ? "Search results" : `${here.label} prospects`}>
        <div class="ws-listhead">
          {#if q}
            <p class="hint">{rows.length} {rows.length === 1 ? "prospect matches" : "prospects match"} “{v.q.trim()}” across every step.</p>
            <div class="bar"><button class="linkbtn" onclick={() => (v.q = "")}>Clear search</button></div>
          {:else}
            <p class="hint">{here.hint}</p>
            {#if scannable.length > 1}<button class="btn sm" disabled={busy} onclick={scanAll}><Icon name="bolt" size={14} /> {busy ? "Starting…" : `Scan all ${scannable.length}`}</button>{/if}
            {#if rows.length > 1}
              <div class="bar">
                <span class="num">{rows.length} prospects</span>
                <label>Sort <select aria-label="Sort prospects" bind:value={v.sort}>{#each SORTS as s (s.key)}<option value={s.key}>{s.label}</option>{/each}</select></label>
              </div>
            {/if}
          {/if}
        </div>
        {#if rows.length}
          <ul class="ws-rows">
            {#each rows as p (p.id)}
              {@const a = la.latest.get(p.id)}
              <li class="ws-row">
                <a href="#/prospects/{p.id}" aria-current={openId === p.id ? "true" : undefined}>
                  <span class="nm">{p.business_name}</span>
                  <span class="sb">{line(p)}</span>
                  <span class="rt">
                    {#if scanningNow(p)}<span class="scanning"><span class="spinner" aria-hidden="true"></span> Scanning</span>
                    {:else if a?.scan_status === "done"}<GradePill grade={a.grade} score={a.score} size="sm" />
                    {:else if a?.scan_status === "failed"}<span class="tag bad">Scan failed</span>
                    {:else if !p.website}<span class="tag warn">No website</span>{/if}
                    <span>{ago(p.updated_at)}</span>
                  </span>
                </a>
              </li>
            {/each}
          </ul>
        {:else}
          <div class="ws-none">
            <p>{q ? "No prospects match." : here.empty}</p>
            {#if !q && at === "new"}<button class="btn sm" onclick={() => openIntake("scan")}>Add prospects</button>{/if}
          </div>
        {/if}
      </section>

      <section class="ws-pane" aria-label="Prospect">
        {#if openId}
          {#key openId}
            <ProspectDetail id={openId} {version} {onchanged} auditId={selected ? auditId : null} {known}
              back={{ href: `#/prospects?stage=${at}`, label: q ? "Prospects" : `Prospects · ${here.label}` }} />
          {/key}
        {:else}
          <div class="ws-blank">
            <EmptyState title={q ? "No prospects match" : `Nothing in ${here.label}`} text={q ? "Try another name, domain, city or industry." : here.empty}>
              {#if !q && at === "new"}<button class="btn primary" onclick={() => openIntake("scan")}>Add prospects</button>{/if}
            </EmptyState>
          </div>
        {/if}
      </section>
    </div>
  {/if}
</div>

<AddProspects bind:tab={intake} url={intakeUrl} {prospects} {onchanged} />

<style>
  .scanning { display: inline-flex; align-items: center; gap: 6px; }
  .start { display: flex; flex-direction: column; align-items: center; gap: 8px; max-width: 560px; text-align: center; }
  .start h2 { font-size: var(--fs-xl); letter-spacing: -0.02em; }
  .start p { color: var(--text-2); }
  .ways { display: flex; gap: 8px; flex-wrap: wrap; justify-content: center; margin-top: 14px; }
</style>
