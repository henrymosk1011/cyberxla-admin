<script lang="ts">
  // Prospects as a work queue. Each group is a step (to scan, ready to send,
  // awaiting a reply, replied) and each row carries the one button that moves
  // it to the next. Tick rows to scan or archive many at once.
  import db from "$db";
  import Icon from "../components/Icon.svelte";
  import Menu, { type MenuItem } from "../components/Menu.svelte";
  import Confirm from "../components/Confirm.svelte";
  import PageHeader from "../components/PageHeader.svelte";
  import GradePill from "../components/GradePill.svelte";
  import EmptyState from "../components/EmptyState.svelte";
  import AddProspects, { type IntakeTab } from "../components/AddProspects.svelte";
  import { by, text } from "../lib/sort.ts";
  import { ago } from "../lib/format.ts";
  import { intent } from "../lib/nav.svelte.ts";
  import { messageOf, toast } from "../lib/toast.svelte.ts";
  import { PROSPECT_GROUPS, latestAudits, prospectNext, reopenedStatus, type ProspectStep } from "../lib/pipeline.ts";
  import { prospectsView as v } from "../lib/view.svelte.ts";
  import type { AuditRow, Prospect } from "../lib/types.ts";

  let { prospects, audits, onchanged }: { prospects: Prospect[]; audits: AuditRow[]; onchanged?: () => void } = $props();

  const SORTS = [
    { key: "recent", label: "Last activity" },
    { key: "grade", label: "Worst grade first" },
    { key: "name", label: "Name" },
  ];
  const GRADE_ORDER: Record<string, number> = { F: 1, E: 2, D: 3, C: 4, B: 5, A: 6 };

  let intake = $state<IntakeTab | null>(null);
  let intakeUrl = $state("");
  let busy = $state<string | null>(null);
  let confirm: Confirm;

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

  const la = $derived(latestAudits(audits));
  const searched = $derived.by(() => {
    const s = v.q.trim().toLowerCase();
    if (!s) return prospects;
    return prospects.filter((p) => [p.business_name, p.domain ?? "", p.email ?? "", p.contact_name ?? "", p.city ?? "", p.industry ?? ""].some((x) => x.toLowerCase().includes(s)));
  });
  const order = $derived.by(() => {
    const recent = (a: Prospect, b: Prospect) => b.updated_at.localeCompare(a.updated_at);
    const g = (p: Prospect) => GRADE_ORDER[la.latest.get(p.id)?.grade ?? ""] ?? 9;
    if (v.sort === "grade") return by<Prospect>((a, b) => g(a) - g(b), recent);
    if (v.sort === "name") return by<Prospect>((a, b) => text(a.business_name, b.business_name), recent);
    return recent;
  });
  const groups = $derived(PROSPECT_GROUPS.map((g) => {
    const rows = searched.filter((p) => (g.key === "archived" ? !!p.archived_at : !p.archived_at && p.status === g.key)).sort(order);
    const open = v.q.trim() ? rows.length > 0 : !(v.folded[g.key] ?? g.folded);
    return { ...g, rows, open };
  }).filter((g) => g.rows.length));
  const shown = $derived(groups.flatMap((g) => g.rows));
  const live = $derived(prospects.filter((p) => !p.archived_at));
  const summary = $derived.by(() => {
    const n = (st: Prospect["status"]) => live.filter((p) => p.status === st).length;
    const parts = [n("responded") ? `${n("responded")} replied` : "", n("audited") ? `${n("audited")} ready to send` : "", n("new") ? `${n("new")} to scan` : "", n("contacted") ? `${n("contacted")} awaiting a reply` : ""].filter(Boolean);
    return parts.length ? parts.join(" · ") : "Find local businesses, grade their public security, and send them the report.";
  });
  $effect(() => { v.order = shown.map((p) => p.id); });

  const fold = (key: string, open: boolean) => (v.folded[key] = open);
  const done = () => onchanged?.();

  // --- Selection ---
  let selected = $state(new Set<string>());
  const picked = $derived(shown.filter((p) => selected.has(p.id)));
  const pickedScannable = $derived(picked.filter((p) => !!p.website && !p.archived_at));
  function toggle(id: string) {
    const next = new Set(selected);
    if (next.has(id)) next.delete(id); else next.add(id);
    selected = next;
  }
  function toggleGroup(rows: Prospect[], on: boolean) {
    const next = new Set(selected);
    for (const p of rows) { if (on) next.add(p.id); else next.delete(p.id); }
    selected = next;
  }
  const clear = () => (selected = new Set());

  // --- Actions ---
  async function scan(ids: string[], label: string) {
    if (!ids.length || busy) return;
    busy = label;
    try {
      const n = await db.scanProspects(ids, true);
      if (n > 0) {
        await db.scanQueue();
        toast.success(`Scanning ${n} ${n === 1 ? "prospect" : "prospects"}. Grades fill in here as each one finishes.`);
      } else {
        toast.info("Already scanning", "Each of those already has a scan running.");
      }
      clear();
    } catch (e) {
      toast.error(messageOf(e, "Couldn't start the scan."));
    } finally {
      busy = null;
      done();
    }
  }
  async function run(key: string, fn: () => Promise<unknown>, failMsg: string, ok?: string) {
    if (busy) return;
    busy = key;
    try {
      await fn();
      if (ok) toast.success(ok);
    } catch (e) {
      toast.error(messageOf(e, failMsg));
    } finally {
      busy = null;
      done();
    }
  }
  async function convert(p: Prospect) {
    if (!(await confirm.ask({ title: `Convert ${p.business_name} to a lead?`, body: "Creates a sales lead with this business's contact details and links the two. From there you can send a quote.", action: "Convert to lead" }))) return;
    busy = p.id;
    try {
      const leadId = await db.convertProspect(p.id);
      done();
      location.hash = `#/leads/${leadId}`;
    } catch (e) {
      toast.error(messageOf(e, "Couldn't convert this prospect."));
    } finally {
      busy = null;
    }
  }
  async function archive(list: Prospect[]) {
    if (!list.length) return;
    const what = list.length === 1 ? list[0]!.business_name : `${list.length} prospects`;
    if (!(await confirm.ask({ title: `Archive ${what}?`, body: "Archived prospects leave the list but nothing is deleted. You can restore them from the Archived group at the bottom.", action: "Archive" }))) return;
    await run("archive", () => Promise.all(list.map((p) => db.archiveProspect(p.id, true))), "Couldn't archive.", list.length === 1 ? `${what} was archived.` : `${what} were archived.`);
    clear();
  }
  function act(p: Prospect, step: ProspectStep) {
    if (step.act === "scan") scan([p.id], p.id);
    else if (step.act === "replied") run(p.id, () => db.updateProspect(p.id, { status: "responded" }), "Couldn't update the prospect.");
    else if (step.act === "convert") convert(p);
    else if (step.act === "reopen") run(p.id, () => db.updateProspect(p.id, { status: reopenedStatus(la.latest.get(p.id)) }), "Couldn't reopen the prospect.");
    else if (step.act === "restore") run(p.id, () => db.archiveProspect(p.id, false), "Couldn't restore the prospect.", `${p.business_name} is back on your list.`);
  }
  function more(p: Prospect): MenuItem[] {
    if (p.archived_at) return [{ label: "Open", onselect: () => (location.hash = `#/prospects/${p.id}`) }];
    const items: MenuItem[] = [];
    if (p.website) items.push({ label: "Visit website", hint: p.domain ?? undefined, onselect: () => window.open(p.website!, "_blank", "noopener") });
    if (p.email) items.push({ label: "Email", hint: p.email, onselect: () => (location.href = `mailto:${p.email}`) });
    if (p.website && p.status !== "new" && p.status !== "auditing") items.push({ label: "Scan again", onselect: () => scan([p.id], p.id) });
    if (p.status !== "declined" && p.status !== "converted") items.push({ label: "Not interested", onselect: () => run(p.id, () => db.updateProspect(p.id, { status: "declined" }), "Couldn't update the prospect.") });
    items.push({ label: "Archive", onselect: () => archive([p]) });
    return items;
  }
  const headMenu: MenuItem[] = [
    { label: "Add by hand", onselect: () => openIntake("hand") },
    { label: "Import CSV", onselect: () => openIntake("csv") },
    { label: "Audit settings", hint: "Preview or live mode, the email wording", onselect: () => (location.hash = "#/prospects/settings") },
  ];
</script>

<PageHeader title="Prospects" sub={summary}>
  <Menu label="More ways to add prospects, and settings" items={headMenu} />
  <button class="btn" onclick={() => openIntake("find")}><Icon name="search" size={15} /> Find businesses</button>
  <button class="btn primary" onclick={() => openIntake("scan")}><Icon name="bolt" size={15} /> Scan a website</button>
</PageHeader>

{#if !prospects.length}
  <section class="card start">
    <h2>Start with a website</h2>
    <p class="muted">Type any business's site to grade its public security in seconds. If it's worth chasing, save it and send them the report.</p>
    <div class="ways">
      <button class="btn primary" onclick={() => openIntake("scan")}><Icon name="bolt" size={15} /> Scan a website</button>
      <button class="btn" onclick={() => openIntake("find")}><Icon name="search" size={15} /> Find businesses</button>
      <button class="btn ghost" onclick={() => openIntake("hand")}>Add by hand</button>
      <button class="btn ghost" onclick={() => openIntake("csv")}>Import CSV</button>
    </div>
  </section>
{:else}
  <div class="toolbar">
    <input class="input search" type="search" placeholder="Search prospects" aria-label="Search prospects by name, domain, email, contact, city or industry" bind:value={v.q} />
    <span class="spacer"></span>
    <label class="inline" for="prospect-sort">Sort
      <select id="prospect-sort" class="input" bind:value={v.sort}>{#each SORTS as s (s.key)}<option value={s.key}>{s.label}</option>{/each}</select>
    </label>
  </div>

  {#if !searched.length}
    <section class="card"><EmptyState title="No prospects match “{v.q.trim()}”"><button class="btn sm" onclick={() => (v.q = "")}>Clear search</button></EmptyState></section>
  {:else}
    <div class="glist">
      {#each groups as g (g.key)}
        {@const scannable = g.rows.filter((p) => !!p.website)}
        {@const allOn = g.rows.length > 0 && g.rows.every((p) => selected.has(p.id))}
        {@const someOn = g.rows.some((p) => selected.has(p.id))}
        <section class="ggroup" class:open={g.open} aria-label="{g.label}, {g.rows.length}">
          <div class="ghead">
            {#if g.open}
              <span class="gcheck"><input type="checkbox" aria-label="Select all {g.rows.length} in {g.label}" checked={allOn} indeterminate={someOn && !allOn} onchange={() => toggleGroup(g.rows, !allOn)} /></span>
            {/if}
            <h2>
              <button class="gtoggle" aria-expanded={g.open} aria-controls="pg-{g.key}" onclick={() => fold(g.key, g.open)}>
                <span class="chev"><Icon name="right" size={14} /></span>
                <span>{g.label}</span>
                <span class="gcount">{g.rows.length}</span>
              </button>
            </h2>
            {#if g.key === "new" && scannable.length > 1}
              <button class="btn sm gact" disabled={!!busy} onclick={() => scan(scannable.map((p) => p.id), "all")}>{busy === "all" ? "Starting…" : `Scan all ${scannable.length}`}</button>
            {:else if g.hint}<span class="ghint">{g.hint}</span>{/if}
          </div>
          {#if g.open}
            <ul class="grows" id="pg-{g.key}">
              {#each g.rows as p (p.id)}
                {@const a = la.latest.get(p.id)}
                {@const step = prospectNext(p, a)}
                <li class="grow" class:sel={selected.has(p.id)}>
                  <span class="gcheck"><input type="checkbox" aria-label="Select {p.business_name}" checked={selected.has(p.id)} onchange={() => toggle(p.id)} /></span>
                  <a class="gmain" href="#/prospects/{p.id}">
                    <strong>{p.business_name}</strong>
                    <span>{[p.domain ?? (p.website ? p.website : "No website"), p.city, p.industry].filter(Boolean).join(" · ")}</span>
                  </a>
                  <span class="gcell w-grade">
                    {#if a?.scan_status === "done"}<GradePill grade={a.grade} score={a.score} size="sm" />
                    {:else if a?.scan_status === "failed"}<span class="tag bad">Scan failed</span>{/if}
                  </span>
                  <span class="gcell hide-md w-flag">{#if !p.email && p.status !== "converted" && !p.archived_at}<span class="tag warn">No email</span>{/if}</span>
                  <span class="gcell r hide-md w-ago">{ago(p.updated_at)}</span>
                  <span class="gacts">
                    {#if step.act === "wait"}<span class="waiting"><span class="spinner" aria-hidden="true"></span> Scanning</span>
                    {:else if step.act === "link"}<a class="btn sm" href={step.href}>{step.label}</a>
                    {:else}<button class="btn sm" disabled={busy === p.id} onclick={() => act(p, step)}>{step.label}</button>{/if}
                    <Menu label="More actions for {p.business_name}" items={more(p)} />
                  </span>
                </li>
              {/each}
            </ul>
          {/if}
        </section>
      {/each}
    </div>
  {/if}
{/if}

{#if picked.length}
  <div class="selbar" role="region" aria-label="Selected prospects">
    <span class="selcount" aria-live="polite">{picked.length} selected</span>
    <button class="btn primary sm" disabled={!!busy || !pickedScannable.length} onclick={() => scan(pickedScannable.map((p) => p.id), "sel")}>{busy === "sel" ? "Starting…" : `Scan ${pickedScannable.length}`}</button>
    <button class="btn sm" disabled={!!busy} onclick={() => archive(picked.filter((p) => !p.archived_at))}>Archive</button>
    <button class="btn ghost sm" onclick={clear}>Clear</button>
  </div>
{/if}

<AddProspects bind:tab={intake} url={intakeUrl} {prospects} {onchanged} />
<Confirm bind:this={confirm} />

<style>
  .ghint { flex: none; font-size: var(--fs-xs); color: var(--muted); }
  .ghead .gcheck { width: 20px; margin-left: 10px; display: grid; place-items: center; }
  .w-grade { width: 92px; }
  .w-flag { width: 76px; }
  .w-ago { width: 76px; }
  .gacts { width: 196px; justify-content: flex-end; }
  .waiting { display: inline-flex; align-items: center; gap: 8px; padding: 0 10px; font-size: var(--fs-sm); color: var(--text-2); }
  .start { display: flex; flex-direction: column; align-items: flex-start; gap: 6px; padding: 28px; }
  .start h2 { font-size: var(--fs-lg); }
  .start p { max-width: 560px; }
  .ways { display: flex; gap: 8px; flex-wrap: wrap; margin-top: 12px; }
  @media (max-width: 640px) {
    .ghint { display: none; }
    .w-grade { width: auto; }
    .w-grade:empty { display: none; }
    .gacts { width: 100%; justify-content: space-between; padding-left: 30px; }
  }
  @media (pointer: coarse) { .ghead .gcheck { width: 28px; } }
</style>
