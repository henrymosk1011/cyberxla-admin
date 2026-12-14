<script lang="ts">
  // The command bar (Ctrl or Command and K, or the Search button): type to find
  // any lead, prospect, client, quote or project, jump to a page, or start an
  // action. Arrow keys move, Enter opens, Escape closes.
  import { tick } from "svelte";
  import Icon, { type IconName } from "./Icon.svelte";
  import { go } from "../lib/nav.svelte.ts";
  import { LEAD_LABEL, PROSPECT_LABEL, looksLikeSite } from "../lib/pipeline.ts";
  import { ownerOf, quoteNo, statusLabel } from "../lib/quotes.ts";
  import type { Client, Lead, Project, Prospect, ProposalRow } from "../lib/types.ts";

  let { open = $bindable(false), leads, prospects, clients, proposals, projects, onsignout }: {
    open: boolean; leads: Lead[]; prospects: Prospect[]; clients: Client[]; proposals: ProposalRow[]; projects: Project[];
    onsignout: () => void;
  } = $props();

  type Item = { id: string; group: string; label: string; sub?: string; icon: IconName; run: () => void; words?: string };

  const uid = $props.id();
  let dlg = $state<HTMLDialogElement | null>(null);
  let input = $state<HTMLInputElement | null>(null);
  let listEl = $state<HTMLDivElement | null>(null);
  let q = $state("");
  let at = $state(0);

  const to = (href: string) => () => go(href);
  const ACTIONS: Item[] = [
    { id: "a-scan", group: "Actions", label: "Scan a website", sub: "Grade any site's public security in seconds", icon: "bolt", run: () => go("#/prospects", "scan"), words: "audit quick scan grade prospect" },
    { id: "a-find", group: "Actions", label: "Find businesses", sub: "Search a directory and add the matches as prospects", icon: "search", run: () => go("#/prospects", "find"), words: "discover yelp google places prospects" },
    { id: "a-prospect", group: "Actions", label: "Add a prospect by hand", icon: "plus", run: () => go("#/prospects", "hand"), words: "new prospect" },
    { id: "a-lead", group: "Actions", label: "New lead", icon: "plus", run: () => go("#/leads", "new"), words: "add lead create" },
    { id: "a-quote", group: "Actions", label: "New quote", icon: "plus", run: () => go("#/quotes", "new"), words: "add quote proposal create" },
  ];
  const PAGES: Item[] = [
    { id: "p-home", group: "Go to", label: "Home", icon: "arrow-right", run: to("#/"), words: "overview dashboard today next" },
    { id: "p-insights", group: "Go to", label: "Insights", icon: "arrow-right", run: to("#/insights"), words: "numbers performance stats charts win rate" },
    { id: "p-prospects", group: "Go to", label: "Prospects", icon: "arrow-right", run: to("#/prospects"), words: "outreach cold scan" },
    { id: "p-leads", group: "Go to", label: "Leads", icon: "arrow-right", run: to("#/leads"), words: "pipeline" },
    { id: "p-board", group: "Go to", label: "Leads board", icon: "arrow-right", run: to("#/board"), words: "kanban" },
    { id: "p-quotes", group: "Go to", label: "Quotes", icon: "arrow-right", run: to("#/quotes"), words: "proposals" },
    { id: "p-clients", group: "Go to", label: "Clients", icon: "arrow-right", run: to("#/clients") },
    { id: "p-projects", group: "Go to", label: "Projects", icon: "arrow-right", run: to("#/projects") },
    { id: "p-reports", group: "Go to", label: "Reports", icon: "arrow-right", run: to("#/reports"), words: "patch" },
    { id: "p-payments", group: "Go to", label: "Payments", icon: "arrow-right", run: to("#/quotes/payments"), words: "stripe" },
    { id: "p-services", group: "Settings", label: "Services and prices", icon: "arrow-right", run: to("#/services"), words: "settings catalog packages" },
    { id: "p-quote-templates", group: "Settings", label: "Quote templates", icon: "arrow-right", run: to("#/quotes/templates"), words: "settings" },
    { id: "p-quote-settings", group: "Settings", label: "Quote emails", icon: "arrow-right", run: to("#/quotes/settings"), words: "settings sender" },
    { id: "p-audit-settings", group: "Settings", label: "Prospect audits", icon: "arrow-right", run: to("#/prospects/settings"), words: "settings preview live mode scanner" },
    { id: "p-report-template", group: "Settings", label: "Report template", icon: "arrow-right", run: to("#/reports/template"), words: "settings patch pdf" },
    { id: "p-report-settings", group: "Settings", label: "Report emails", icon: "arrow-right", run: to("#/reports/settings"), words: "settings patch schedule" },
    { id: "p-signout", group: "Account", label: "Sign out", icon: "arrow-left", run: () => onsignout() },
  ];

  // Every word typed has to appear somewhere in the row, in any order.
  const has = (s: string, ...vals: (string | null | undefined)[]) => {
    const hay = vals.filter(Boolean).join(" ").toLowerCase();
    return s.split(/\s+/).every((w) => hay.includes(w));
  };

  const items = $derived.by((): Item[] => {
    const s = q.trim().toLowerCase();
    if (!s) return [...ACTIONS, ...PAGES.slice(0, 9)];
    const out: Item[] = [];
    // "acme.com" or "scan acme.com" offers a scan of that site.
    const site = looksLikeSite(q.trim().replace(/^(scan|audit|check)\s+/i, ""));
    if (site) {
      const known = prospects.find((p) => p.domain === site);
      if (!known) out.push({ id: "scan-site", group: "Actions", label: `Scan ${site}`, sub: "Run a quick security scan of this website", icon: "bolt", run: () => go("#/prospects", "scan", site) });
    }
    out.push(...ACTIONS.filter((a) => has(s, a.label, a.words)));
    const take = <T,>(list: T[], n = 5) => list.slice(0, n);
    out.push(...take(leads.filter((l) => has(s, l.name, l.company, l.email, l.phone))).map((l): Item => ({
      id: `l-${l.id}`, group: "Leads", label: l.company || l.name, sub: `${l.company ? l.name + " · " : ""}${l.archived_at ? "Archived" : LEAD_LABEL[l.status]}`, icon: "right", run: to(`#/leads/${l.id}`),
    })));
    out.push(...take(prospects.filter((p) => has(s, p.business_name, p.domain, p.email, p.contact_name, p.city))).map((p): Item => ({
      id: `p-${p.id}`, group: "Prospects", label: p.business_name, sub: `${p.domain ? p.domain + " · " : ""}${p.archived_at ? "Archived" : PROSPECT_LABEL[p.status]}`, icon: "right", run: to(`#/prospects/${p.id}`),
    })));
    out.push(...take(clients.filter((c) => has(s, c.company, c.contact_name, c.email))).map((c): Item => ({
      id: `c-${c.id}`, group: "Clients", label: c.company || c.contact_name || "Client", sub: c.company ? c.contact_name ?? undefined : undefined, icon: "right", run: to(`#/clients/${c.id}`),
    })));
    out.push(...take(proposals.filter((p) => has(s, quoteNo(p), p.title, p.recipient_name, ownerOf(p, clients, leads)?.label))).map((p): Item => ({
      id: `q-${p.id}`, group: "Quotes", label: `${quoteNo(p)} ${p.title}`, sub: `${ownerOf(p, clients, leads)?.label ?? p.recipient_name} · ${statusLabel(p)}`, icon: "right", run: to(`#/quotes/${p.id}`),
    })));
    out.push(...take(projects.filter((p) => has(s, p.name))).map((p): Item => ({ id: `j-${p.id}`, group: "Projects", label: p.name, icon: "right", run: to(`#/projects/${p.id}`) })));
    out.push(...PAGES.filter((a) => has(s, a.label, a.words)));
    return out;
  });
  // Rows in the order they are drawn, each under its group's heading.
  const groups = $derived.by(() => {
    const m = new Map<string, Item[]>();
    for (const it of items) m.set(it.group, [...(m.get(it.group) ?? []), it]);
    return [...m].map(([name, rows]) => ({ name, rows }));
  });
  const flat = $derived(groups.flatMap((g) => g.rows));

  $effect(() => {
    if (!dlg) return;
    if (open && !dlg.open) {
      q = ""; at = 0;
      dlg.showModal();
      tick().then(() => input?.focus());
    }
    if (!open && dlg.open) dlg.close();
  });
  $effect(() => { void q; at = 0; });

  function pick(it: Item | undefined) {
    if (!it) return;
    open = false;
    it.run();
  }
  async function move(to: number) {
    if (!flat.length) return;
    at = (to + flat.length) % flat.length;
    await tick();
    listEl?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
  }
  function onkey(e: KeyboardEvent) {
    if (e.key === "ArrowDown") { e.preventDefault(); move(at + 1); }
    else if (e.key === "ArrowUp") { e.preventDefault(); move(at - 1); }
    else if (e.key === "Home" && !q) { e.preventDefault(); move(0); }
    else if (e.key === "End" && !q) { e.preventDefault(); move(flat.length - 1); }
    else if (e.key === "Enter") { e.preventDefault(); pick(flat[at]); }
  }
</script>

<dialog bind:this={dlg} class="palette" aria-label="Search and commands" onclose={() => (open = false)} onclick={(e) => { if (e.target === dlg) open = false; }}>
  {#if open}
    <div class="box">
      <div class="top">
        <Icon name="search" size={17} />
        <input
          bind:this={input} bind:value={q} type="text" role="combobox" autocomplete="off" spellcheck="false"
          placeholder="Search, or type a website to scan"
          aria-label="Search leads, prospects, clients, quotes and pages" aria-expanded="true" aria-controls="{uid}-list"
          aria-activedescendant={flat[at] ? `${uid}-${flat[at]!.id}` : undefined} onkeydown={onkey}
        />
        <button type="button" class="esc" onclick={() => (open = false)}><span class="kbd">Esc</span><span class="sr-only"> closes search</span></button>
      </div>
      <div class="list" id="{uid}-list" role="listbox" aria-label="Results" bind:this={listEl}>
        {#each groups as g (g.name)}
          <div role="group" aria-labelledby="{uid}-g-{g.name}">
            <p class="gname" id="{uid}-g-{g.name}">{g.name}</p>
            {#each g.rows as it (it.id)}
              {@const on = flat[at]?.id === it.id}
              <!-- Options are picked with the arrow keys and Enter from the input above, as in any combobox. -->
              <!-- svelte-ignore a11y_click_events_have_key_events -->
              <div class="opt" id="{uid}-{it.id}" role="option" tabindex="-1" aria-selected={on} onclick={() => pick(it)} onpointermove={() => { if (!on) at = flat.indexOf(it); }}>
                <span class="ic"><Icon name={it.icon} size={15} /></span>
                <span class="txt"><span class="lbl">{it.label}</span>{#if it.sub}<span class="sub">{it.sub}</span>{/if}</span>
                {#if on}<span class="kbd" aria-hidden="true">↵</span>{/if}
              </div>
            {/each}
          </div>
        {:else}
          <p class="none">Nothing matches “{q.trim()}”.</p>
        {/each}
      </div>
      <p class="foot" aria-hidden="true"><span><span class="kbd">↑</span><span class="kbd">↓</span> to move</span><span><span class="kbd">↵</span> to open</span></p>
    </div>
  {/if}
</dialog>

<style>
  dialog.palette { width: min(620px, calc(100% - 24px)); margin-top: min(14vh, 120px); overflow: hidden; }
  .box { display: flex; flex-direction: column; max-height: min(560px, calc(100dvh - 48px - min(14vh, 120px))); }
  .top { display: flex; align-items: center; gap: 10px; padding: 0 12px 0 16px; border-bottom: 1px solid var(--line-2); color: var(--muted); }
  input { flex: 1; min-width: 0; height: 52px; border: 0; outline: none; background: none; font-size: var(--fs-lg); color: var(--text); }
  /* The ring is drawn round the whole bar, since the field has no edge of its own. */
  .top:focus-within { box-shadow: inset 0 -1px 0 var(--lime); }
  .esc { border: 0; background: none; padding: 6px; border-radius: var(--radius-sm); }
  .list { overflow-y: auto; padding: 6px; scroll-padding: 34px 0 6px; }
  .gname { position: sticky; top: -6px; z-index: 1; padding: 10px 10px 4px; background: var(--surface); font-size: var(--fs-xs); font-weight: 500; color: var(--muted); }
  .opt { display: flex; align-items: center; gap: 12px; min-height: 40px; padding: 6px 10px; border-radius: var(--radius-md); cursor: pointer; }
  .opt[aria-selected="true"] { background: var(--surface-3); }
  .ic { display: grid; place-items: center; width: 26px; height: 26px; flex: none; border: 1px solid var(--line); border-radius: var(--radius-sm); background: var(--surface-2); color: var(--text-2); }
  .opt[aria-selected="true"] .ic { color: var(--text); border-color: var(--line-2); }
  .txt { flex: 1; min-width: 0; display: flex; align-items: baseline; gap: 10px; }
  .lbl { font-weight: 500; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .sub { flex: 1; min-width: 0; font-size: var(--fs-sm); color: var(--muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .opt[aria-selected="true"] .sub { color: var(--text-2); }
  .none { padding: 28px 12px; text-align: center; color: var(--muted); }
  .foot { display: flex; gap: 16px; padding: 8px 14px; border-top: 1px solid var(--line); font-size: var(--fs-xs); color: var(--muted); }
  .foot span { display: inline-flex; align-items: center; gap: 4px; }
  @media (max-width: 560px) {
    dialog.palette { margin-top: 12px; }
    .txt { flex-direction: column; align-items: flex-start; gap: 0; }
    .sub { flex: none; max-width: 100%; }
    .foot { display: none; }
  }
</style>
