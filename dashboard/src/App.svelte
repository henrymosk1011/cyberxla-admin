<script lang="ts">
  import Icon from "./components/Icon.svelte";
  import db from "$db";
  import Login from "./pages/Login.svelte";
  import Overview from "./pages/Overview.svelte";
  import Leads from "./pages/Leads.svelte";
  import Clients from "./pages/Clients.svelte";
  import Projects from "./pages/Projects.svelte";
  import Services from "./pages/Services.svelte";
  import SettingsShell, { type SettingsId } from "./components/SettingsShell.svelte";
  import Quotes from "./pages/Quotes.svelte";
  import { catalog } from "./lib/store.svelte.ts";
  import { lock } from "./lib/vault.svelte.ts";
  import Toast from "./components/Toast.svelte";
  import Palette from "./components/Palette.svelte";
  import { attention } from "./lib/pipeline.ts";
  import Brand from "./components/Brand.svelte";
  import Skeleton from "./components/Skeleton.svelte";
  import { tick } from "svelte";
  import { fly } from "svelte/transition";
  import { cubicOut } from "svelte/easing";
  import { watchIdle } from "./lib/idle.ts";
  import { money } from "./lib/format.ts";
  import { arrival, leave, pageHeading } from "./lib/nav.svelte.ts";
  import { ms } from "./lib/motion.ts";
  import { messageOf, toast } from "./lib/toast.svelte.ts";
  import type { AuditRow, AuthState, Client, ClientService, Lead, LeadStatus, Project, ProjectService, Prospect, ProposalRow, Quote } from "./lib/types.ts";

  const IDLE_MS = 30 * 60 * 1000;
  const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

  let auth = $state<AuthState | null>(null);
  let leads = $state<Lead[]>([]);
  let quotes = $state<Quote[]>([]);
  let clients = $state<Client[]>([]);
  let clientLines = $state<ClientService[]>([]);
  let projects = $state<Project[]>([]);
  let projectLines = $state<ProjectService[]>([]);
  let proposals = $state<ProposalRow[]>([]);
  let prospects = $state<Prospect[]>([]);
  let prospectAudits = $state<AuditRow[]>([]);
  let loaded = $state(false);
  let stale = $state(false);
  let loadError = $state("");
  let version = $state(0);
  let live = $state(false);
  let unseen = $state(0);
  let hash = $state(location.hash);
  let navOpen = $state(false);

  const route = $derived.by(() => {
    const full = hash.replace(/^#/, "") || "/";
    const h = full.split("?")[0]!;
    const query = new URLSearchParams(full.split("?")[1] ?? "");
    if (h === "/quotes") return { page: "quotes" as const, newFor: query.get("new") ?? "", stage: query.get("stage") ?? "" };
    if (h === "/quotes/templates") return { page: "quote-templates" as const };
    if (h === "/quotes/settings") return { page: "quote-settings" as const };
    if (h === "/quotes/payments") return { page: "payments" as const };
    const qd = h.match(/^\/quotes\/([^/]+)$/);
    if (qd) return UUID.test(qd[1]!) ? { page: "quote" as const, id: qd[1]!, act: query.get("send") === "1" ? ("send" as const) : query.get("publish") === "1" ? ("publish" as const) : ("" as const) } : { page: "notfound" as const };
    const m = h.match(/^\/leads\/([^/]+)$/);
    if (m) return UUID.test(m[1]!) ? { page: "lead" as const, id: m[1]! } : { page: "notfound" as const };
    if (h === "/leads") return { page: "leads" as const, stage: query.get("stage") ?? "" };
    if (h === "/board") return { page: "board" as const };
    if (h === "/clients") return { page: "clients" as const, stage: query.get("stage") ?? "" };
    if (h === "/services") return { page: "services" as const };
    if (h === "/settings") return { page: "settings" as const };
    if (h === "/insights") return { page: "insights" as const };
    if (h === "/projects") return { page: "projects" as const, stage: query.get("stage") ?? "" };
    if (h === "/reports") return { page: "reports" as const, stage: query.get("stage") ?? "" };
    if (h === "/reports/settings") return { page: "report-settings" as const };
    if (h === "/reports/template") return { page: "report-template" as const };
    const r = h.match(/^\/reports\/([^/]+)$/);
    if (r) return UUID.test(r[1]!) ? { page: "report" as const, id: r[1]!, tab: query.get("tab") ?? "" } : { page: "notfound" as const };
    if (h === "/prospects") return { page: "prospects" as const, stage: query.get("stage") ?? "" };
    if (h === "/prospects/settings") return { page: "prospect-settings" as const };
    const pr = h.match(/^\/prospects\/([^/]+)$/);
    if (pr) return UUID.test(pr[1]!) ? { page: "prospect" as const, id: pr[1]! } : { page: "notfound" as const };
    const ad = h.match(/^\/audits\/([^/]+)$/);
    if (ad) return UUID.test(ad[1]!) ? { page: "audit" as const, id: ad[1]! } : { page: "notfound" as const };
    const c = h.match(/^\/clients\/([^/]+)$/);
    if (c) return UUID.test(c[1]!) ? { page: "client" as const, id: c[1]! } : { page: "notfound" as const };
    const p = h.match(/^\/projects\/([^/]+)$/);
    if (p) return UUID.test(p[1]!) ? { page: "project" as const, id: p[1]! } : { page: "notfound" as const };
    if (h === "/") return { page: "overview" as const };
    return { page: "notfound" as const };
  });
  // Archived leads and quotes stay out of the pipeline, board, and stats.
  const activeLeads = $derived(leads.filter((l) => !l.archived_at));
  const activeQuotes = $derived.by(() => {
    const ids = new Set(activeLeads.map((l) => l.id));
    return quotes.filter((q) => !q.archived_at && ids.has(q.lead_id));
  });
  // What is waiting on you. Home lists it; the menu shows how much of it sits in each section.
  const todo = $derived(attention({ leads, clients, proposals, prospects, audits: prospectAudits }));
  const WAITING: Record<string, string[]> = { "#/prospects": ["replied", "ready", "failed"], "#/leads": ["new-leads", "to-quote", "won"], "#/quotes": ["changes", "drafts"] };
  const waiting = (href: string) => todo.filter((t) => WAITING[href]?.includes(t.key)).reduce((n, t) => n + t.count, 0);
  // Every section is a workspace: the list and the open record share the
  // screen, so a list and its records are one page.
  const WORKSPACES: Record<string, string[]> = {
    leads: ["leads", "lead", "board"], prospects: ["prospects", "prospect", "audit"], quotes: ["quotes", "quote", "payments"],
    clients: ["clients", "client"], projects: ["projects", "project"], reports: ["reports", "report"],
    settings: ["settings", "services", "quote-templates", "quote-settings", "prospect-settings", "report-template", "report-settings"],
  };
  const SETTINGS_ID: Record<string, SettingsId> = {
    services: "services", "quote-templates": "quote-templates", "quote-settings": "quote-settings",
    "prospect-settings": "audits", "report-template": "report-template", "report-settings": "report-settings",
  };
  const workspace = $derived(Object.keys(WORKSPACES).find((k) => WORKSPACES[k]!.includes(route.page)) ?? "");
  // An audit's address opens its prospect, on that audit.
  const auditProspect = $derived(route.page === "audit" ? prospectAudits.find((a) => a.id === route.id)?.prospect_id ?? null : null);

  // The command bar: search everything, jump anywhere, start an action.
  let paletteOpen = $state(false);
  const shortcut = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent) ? "⌘K" : "Ctrl K";

  $effect(() => {
    // Every history entry carries a number, so a leave that is turned down can
    // go back exactly the way it came (a link, a button, or Back and Forward).
    const step = () => (history.state as { i?: number } | null)?.i;
    let at = step() ?? 0;
    if (step() === undefined) history.replaceState({ i: at }, "");
    let asking = false;
    const onHash = async () => {
      if (location.hash === hash) return;
      // A new entry has no number yet; Back and Forward land on one that has.
      if (step() === undefined) history.replaceState({ i: at + 1 }, "");
      // A page with unsaved edits gets to ask first.
      const guard = leave.guard;
      if (guard) {
        if (asking) return;
        asking = true;
        const ok = await guard();
        asking = false;
        if (!ok) {
          history.go(at - (step() ?? at));
          return;
        }
        leave.guard = null;
      }
      at = step() ?? at;
      // The new page's heading takes focus. Inside a workspace, picking a stage
      // or switching to the board keeps focus where it is; opening a record
      // moves it to the record's name.
      const from = workspace;
      hash = location.hash; navOpen = false; window.scrollTo(0, 0);
      arrival.pending = !(from && from === workspace) || "id" in route || workspace === "settings";
      // Lists are cheap to reload; keeps clients and totals current after edits on detail pages.
      if (auth?.step === "ready" && loaded) refresh();
    };
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  });

  db.onSignedOut(() => {
    lock();
    auth = { step: "signed-out" };
    leads = []; quotes = []; projects = []; projectLines = []; loaded = false;
  });
  db.authState().then((s) => (auth = s), () => (auth = { step: "signed-out" }));

  async function refresh() {
    stale = true;
    try {
      [leads, quotes, clients, clientLines, projects, projectLines, catalog.categories, catalog.services, proposals, prospects, prospectAudits] = await Promise.all([
        db.leads(), db.quotes(), db.clients(), db.allClientServices(), db.projects(), db.allProjectServices(), db.categories(), db.services(), db.proposals(), db.prospects(), db.audits(),
      ]);
      loaded = true;
      loadError = "";
      version++;
    } catch (e) {
      loadError = e instanceof Error ? e.message : "Couldn't load data.";
    } finally {
      stale = false;
    }
  }

  // Signed in: load data, go live, and sign out after inactivity.
  $effect(() => {
    if (auth?.step !== "ready") return;
    refresh();
    let pending: ReturnType<typeof setTimeout> | undefined;
    const unsub = db.subscribe((e) => {
      if (e.table === "quotes" && e.type === "INSERT") {
        unseen++;
        const lead = leads.find((l) => l.id === e.row.lead_id);
        toast.info("New quote request", `${lead?.company || lead?.name || "A new lead"} · ${money(Number(e.row.monthly_total ?? 0))}/mo`, e.row.lead_id ? { href: `#/leads/${e.row.lead_id}`, label: "Open lead" } : undefined);
      }
      clearTimeout(pending);
      pending = setTimeout(refresh, 400);
    });
    // Quotes you send: a client opening, accepting or asking for changes refreshes the lists.
    const unsubQuotes = db.subscribeProposals(() => { clearTimeout(pending); pending = setTimeout(refresh, 600); });
    const unsubProspecting = db.subscribeProspecting(() => { clearTimeout(pending); pending = setTimeout(refresh, 400); });
    live = true;
    const stopIdle = watchIdle(IDLE_MS, () => db.signOut());
    return () => { unsub(); unsubQuotes(); unsubProspecting(); stopIdle(); clearTimeout(pending); live = false; };
  });

  // The browser tab names the page you are on.
  const pageTitle = $derived.by(() => {
    switch (route.page) {
      case "overview": return "Home";
      case "leads": return "Leads";
      case "board": return "Leads";
      case "lead": { const l = leads.find((x) => x.id === route.id); return l ? l.company || l.name : "Lead"; }
      case "clients": return "Clients";
      case "client": { const c = clients.find((x) => x.id === route.id); return c ? c.company || c.contact_name || "Client" : "Client"; }
      case "projects": return "Projects";
      case "project": return projects.find((x) => x.id === route.id)?.name ?? "Project";
      case "services": return "Settings";
      case "settings": return "Settings";
      case "insights": return "Insights";
      case "quotes": return "Quotes";
      case "quote": { const q = proposals.find((x) => x.id === route.id); return q ? `Q${q.number}` : "Quote"; }
      case "quote-templates": return "Settings";
      case "quote-settings": return "Settings";
      case "payments": return "Payments";
      case "reports": return "Reports";
      case "report": return "Report";
      case "report-settings": return "Settings";
      case "report-template": return "Settings";
      case "prospects": return "Prospects";
      case "prospect": { const p = prospects.find((x) => x.id === route.id); return p ? p.business_name : "Prospect"; }
      case "audit": return "Audit";
      case "prospect-settings": return "Settings";
      default: return "Page not found";
    }
  });
  $effect(() => {
    const page = auth?.step === "ready" ? pageTitle : auth ? "Sign in" : "";
    document.title = `${unseen ? `(${unseen}) ` : ""}${page ? `${page} · ` : ""}cyberxLA Admin`;
  });
  $effect(() => {
    const clear = () => { if (document.visibilityState === "visible") setTimeout(() => (unseen = 0), 1500); };
    document.addEventListener("visibilitychange", clear);
    return () => document.removeEventListener("visibilitychange", clear);
  });

  async function setStatus(id: string, status: LeadStatus) {
    const l = leads.find((x) => x.id === id);
    const before = l?.status;
    if (l) l.status = status;
    try {
      await db.setLeadStatus(id, status);
    } catch (e) {
      if (l && before) l.status = before;
      toast.error(`Couldn't change the stage. ${messageOf(e, "Try again.")}`);
    }
  }

  // The menu follows the work: a prospect becomes a lead, a lead gets a quote,
  // a won quote becomes a client. Everything you set up once (services and
  // prices, templates, how emails go out) lives under Settings.
  const nav = [
    { group: "", items: [
      { href: "#/", label: "Home", match: ["overview"], icon: "M4 11l8-7 8 7v8a1 1 0 0 1-1 1h-4v-6h-6v6H5a1 1 0 0 1-1-1z" },
    ] },
    { group: "Sales", items: [
      { href: "#/prospects", label: "Prospects", match: ["prospects", "prospect", "audit"], icon: "M12 3l7 3v5c0 4.7-3.1 7.8-7 9-3.9-1.2-7-4.3-7-9V6zM9 12l2 2 4-4" },
      { href: "#/leads", label: "Leads", match: ["leads", "lead", "board"], icon: "M16 19v-1a4 4 0 0 0-4-4H7a4 4 0 0 0-4 4v1M9.5 10a3 3 0 1 0 0-6 3 3 0 0 0 0 6M21 19v-1a4 4 0 0 0-3-3.87M15.5 4.13a3 3 0 0 1 0 5.74" },
      { href: "#/quotes", label: "Quotes", match: ["quotes", "quote", "payments"], icon: "M6 3h9l4 4v14H6zM15 3v4h4M9 12h7M9 16h7M9 8h3" },
    ] },
    { group: "Clients", items: [
      { href: "#/clients", label: "Clients", match: ["clients", "client"], icon: "M3 21h18M5 21V7l7-4 7 4v14M9 21v-6h6v6M9 10h.01M15 10h.01" },
      { href: "#/projects", label: "Projects", match: ["projects", "project"], icon: "M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM3 10h18" },
      { href: "#/reports", label: "Reports", match: ["reports", "report"], icon: "M7 3h7l5 5v13H7zM14 3v5h5M10 13h6M10 17h6M10 9h2" },
    ] },
  ];
  const settings = { href: "#/settings", label: "Settings", match: WORKSPACES.settings!, icon: "M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0M16 4v4M10 10v4M18 16v4" };
  // A workspace keeps its list while you move between its records.
  const pageKey = $derived(workspace || route.page + ("id" in route ? route.id : ""));

  // The menu on narrow screens: a drawer. Closed, nothing in it can be reached
  // by keyboard; open, the page behind it can't, and Escape or a tap outside closes it.
  let narrow = $state(matchMedia("(max-width: 860px)").matches);
  let menuBtn = $state<HTMLButtonElement | null>(null);
  let railEl = $state<HTMLElement | null>(null);
  $effect(() => {
    const mq = matchMedia("(max-width: 860px)");
    const on = () => {
      narrow = mq.matches;
      if (!mq.matches) navOpen = false;
    };
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  });
  async function openNav() {
    navOpen = true;
    await tick();
    (railEl?.querySelector<HTMLElement>('nav a[aria-current="page"]') ?? railEl?.querySelector<HTMLElement>("nav a"))?.focus();
  }
  async function closeNav() {
    if (!navOpen) return;
    navOpen = false;
    // The Menu button can take focus again once the page behind is live.
    await tick();
    menuBtn?.focus();
  }
</script>

{#if auth === null}
  <div class="boot" role="status" aria-label="Loading cyberxLA Admin"><Brand admin size={24} /></div>
{:else if auth.step !== "ready"}
  <Login {auth} onauth={(s) => (auth = s)} />
{:else}
  <!-- First stop for the keyboard: past the menu, straight to the page. -->
  <button class="skip" onclick={() => document.querySelector<HTMLElement>("main h1")?.focus()}>Skip to content</button>
  <div class="shell">
    <aside class="rail" id="main-menu" class:open={navOpen} bind:this={railEl} inert={narrow && !navOpen}>
      <div class="railtop">
        <a class="brand" href="#/" aria-label="cyberxLA Admin, home"><Brand admin size={20} /></a>
        <button class="closenav" aria-label="Close menu" onclick={closeNav}><Icon name="close" size={20} /></button>
      </div>
      <button class="find" aria-keyshortcuts="Control+K Meta+K" onclick={() => { navOpen = false; paletteOpen = true; }}>
        <Icon name="search" size={15} /><span>Search</span><kbd class="kbd" aria-hidden="true">{shortcut}</kbd>
      </button>
      <nav aria-label="Main">
        {#each nav as g (g.group)}
          <div class="navgroup" role="group" aria-label={g.group || undefined}>
            {#if g.group}<p class="grouplabel" aria-hidden="true">{g.group}</p>{/if}
            {#each g.items as n (n.href)}
              {@const count = waiting(n.href)}
              <a href={n.href} aria-current={n.match.includes(route.page) ? "page" : undefined}>
                <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d={n.icon} /></svg>
                <span class="label">{n.label}</span>
                {#if count}<span class="badge num">{count}<span class="sr-only"> waiting on you</span></span>{/if}
              </a>
            {/each}
          </div>
        {/each}
      </nav>
      <div class="foot-nav">
      <a class="settings" href="#/insights" aria-current={route.page === "insights" ? "page" : undefined}>
        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 20V10M10 20V4M16 20v-8M22 20H2" /></svg>
        <span class="label">Insights</span>
      </a>
      <a class="settings" href={settings.href} aria-current={settings.match.includes(route.page) ? "page" : undefined}>
        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d={settings.icon} /></svg>
        <span class="label">Settings</span>
      </a>
      </div>
      <div class="me">
        <div class="state">
          <span class="live" class:on={live}><i aria-hidden="true"></i>{live ? "Live" : "Offline"}</span>
          {#if db.demo}<span class="tag warn">Demo data</span>{/if}
        </div>
        <span class="email" title={auth.email}>{auth.email}</span>
        <button class="btn sm" onclick={() => db.signOut()}>Sign out</button>
      </div>
    </aside>

    {#if navOpen}<button class="scrim" tabindex="-1" aria-label="Close menu" onclick={closeNav}></button>{/if}

    <div class="topbar" inert={narrow && navOpen}>
      <button class="menubtn" bind:this={menuBtn} aria-expanded={navOpen} aria-controls="main-menu" onclick={openNav}><Icon name="menu" size={20} /><span class="sr-only">Menu</span></button>
      <!-- Which page this is, for the eye; the page's own heading says it to screen readers. -->
      <span class="where" aria-hidden="true">{pageTitle}</span>
      <span class="live" class:on={live}><i aria-hidden="true"></i><span class="sr-only">{live ? "Live" : "Offline"}</span></span>
      <button class="menubtn" aria-label="Search" onclick={() => (paletteOpen = true)}><Icon name="search" size={19} /></button>
    </div>

    <main class="content" class:wide={!!workspace && loaded} inert={narrow && navOpen}>
      <!-- A thin line while the lists reload in the background, in place of dimming the page. -->
      {#if stale && loaded}<div class="progress" aria-hidden="true"></div>{/if}
      {#if loadError}
        <p class="error banner" role="alert">{loadError} <button class="btn sm" onclick={refresh}>Retry</button></p>
      {/if}
      {#if !loaded}
        {#if !loadError}<Skeleton rows={6} />{/if}
      {:else}
      {#key pageKey}
      <div class="page" in:fly={{ y: 6, duration: ms(160), easing: cubicOut }}>
      {#if route.page === "overview"}
        <Overview leads={activeLeads} {clients} {clientLines} {proposals} {prospects} {projects} {todo} />
      {:else if route.page === "insights"}
        {#await import("./pages/Insights.svelte")}{@render pageLoading()}{:then { default: Insights }}<Insights leads={activeLeads} quotes={activeQuotes} {proposals} />{:catch}{@render pageFailed()}{/await}
      {:else if workspace === "leads"}
        <Leads {leads} quotes={activeQuotes} {clients} {proposals} {projects} {projectLines} {prospects} audits={prospectAudits} {version}
          view={route.page === "board" ? "board" : "list"} selected={route.page === "lead" ? route.id : null} stage={route.page === "leads" ? route.stage : ""}
          onstatus={setStatus} onchanged={refresh} />
      {:else if workspace === "clients"}
        <Clients {clients} services={clientLines} {projects} {projectLines} {proposals} {version}
          selected={route.page === "client" ? route.id : null} stage={route.page === "clients" ? route.stage : ""} />
      {:else if workspace === "projects"}
        <Projects {projects} lines={projectLines} {clients} {leads} quotes={activeQuotes} {proposals} {version}
          selected={route.page === "project" ? route.id : null} stage={route.page === "projects" ? route.stage : ""} />
      {:else if workspace === "quotes"}
        <Quotes {proposals} {clients} {leads} {projects} {version} onchanged={refresh}
          view={route.page === "payments" ? "payments" : "list"} selected={route.page === "quote" ? route.id : null}
          stage={route.page === "quotes" ? route.stage : ""} newFor={route.page === "quotes" ? route.newFor : ""} autoact={route.page === "quote" ? route.act : ""} />
      {:else if workspace === "reports"}
        <!-- The report pages load on first visit, so they don't slow down the rest. -->
        {#await import("./pages/Reports.svelte")}{@render pageLoading()}{:then { default: Reports }}
          <Reports {clients} selected={route.page === "report" ? route.id : null} stage={route.page === "reports" ? route.stage : ""} tab={route.page === "report" ? route.tab : ""} />
        {:catch}{@render pageFailed()}{/await}
      {:else if workspace === "settings"}
        <SettingsShell current={SETTINGS_ID[route.page] ?? null}>
          {#if route.page === "quote-templates"}
            {#await import("./pages/QuoteTemplates.svelte")}{@render pageLoading()}{:then { default: QuoteTemplates }}<QuoteTemplates />{:catch}{@render pageFailed()}{/await}
          {:else if route.page === "quote-settings"}
            {#await import("./pages/QuoteSettings.svelte")}{@render pageLoading()}{:then { default: QuoteSettings }}<QuoteSettings />{:catch}{@render pageFailed()}{/await}
          {:else if route.page === "prospect-settings"}
            {#await import("./pages/AuditSettings.svelte")}{@render pageLoading()}{:then { default: AuditSettings }}<AuditSettings />{:catch}{@render pageFailed()}{/await}
          {:else if route.page === "report-settings"}
            {#await import("./pages/ReportSettings.svelte")}{@render pageLoading()}{:then { default: ReportSettings }}<ReportSettings {clients} />{:catch}{@render pageFailed()}{/await}
          {:else if route.page === "report-template"}
            {#await import("./pages/ReportTemplate.svelte")}{@render pageLoading()}{:then { default: ReportTemplate }}<ReportTemplate />{:catch}{@render pageFailed()}{/await}
          {:else}
            <Services />
          {/if}
        </SettingsShell>
      {:else if route.page === "audit" && !auditProspect}
        <div class="empty"><h1 class="nf" use:pageHeading>Audit not found</h1><p>That audit doesn't exist or was deleted. <a href="#/prospects">Go to Prospects</a></p></div>
      {:else if workspace === "prospects"}
        {#await import("./pages/Prospects.svelte")}{@render pageLoading()}{:then { default: Prospects }}
          <Prospects {prospects} audits={prospectAudits} {version} onchanged={refresh}
            selected={route.page === "prospect" ? route.id : auditProspect} auditId={route.page === "audit" ? route.id : null} stage={route.page === "prospects" ? route.stage : ""} />
        {:catch}{@render pageFailed()}{/await}
      {:else}
        <div class="empty"><h1 class="nf" use:pageHeading>Page not found</h1><p>That address doesn't match a page. <a href="#/">Go to Home</a></p></div>
      {/if}
      </div>
      {/key}
      {/if}
    </main>
  </div>
  <Palette bind:open={paletteOpen} {leads} {prospects} {clients} {proposals} {projects} onsignout={() => db.signOut()} />
  <Toast />
{/if}

<svelte:window onkeydown={(e) => {
  if (e.key === "Escape" && navOpen) closeNav();
  if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "k" && auth?.step === "ready") { e.preventDefault(); navOpen = false; paletteOpen = !paletteOpen; }
}} />

{#snippet pageLoading()}<Skeleton />{/snippet}
<!-- The page's code didn't arrive: offline, or a new version went live while this tab was open. -->
{#snippet pageFailed()}
  <div class="banner" role="alert">
    <p class="error">This page couldn't load. If a new version just went live, reloading fixes it.</p>
    <button class="btn sm" onclick={() => location.reload()}>Reload</button>
  </div>
{/snippet}

<style>
  .boot { min-height: 100dvh; display: grid; place-items: center; opacity: 0.7; }
  .skip { position: fixed; left: 12px; top: 12px; z-index: 80; height: var(--control-md); padding: 0 14px; border: 1px solid var(--lime); border-radius: var(--radius-md); background: var(--ink); color: var(--text); font-weight: 600; font-size: var(--fs-md); transform: translateY(-200%); }
  .skip:focus { transform: none; }
  .progress { position: fixed; left: 0; right: 0; top: 0; z-index: 60; height: 2px; background: linear-gradient(90deg, transparent, var(--lime), transparent); background-size: 50% 100%; background-repeat: no-repeat; animation: slide 1s linear infinite; animation-delay: 0.4s; opacity: 0; }
  @keyframes slide { from { background-position: -50% 0; opacity: 1; } to { background-position: 150% 0; opacity: 1; } }
  .shell { display: grid; grid-template-columns: 224px minmax(0, 1fr); min-height: 100dvh; }
  .rail { position: sticky; top: 0; height: 100dvh; display: flex; flex-direction: column; gap: 14px; padding: 16px 12px; border-right: 1px solid var(--line); background: var(--ink); overflow-y: auto; }
  .brand { display: inline-flex; padding: 4px 8px; text-decoration: none; border-radius: var(--radius-sm); }
  .railtop { display: flex; align-items: center; justify-content: space-between; gap: 8px; min-height: 32px; }
  .closenav, .scrim { display: none; }
  .nf { font-size: var(--fs-xl); letter-spacing: -0.02em; color: var(--text); margin-bottom: 6px; }
  .find { display: flex; align-items: center; gap: 8px; width: 100%; height: var(--control-md); padding: 0 6px 0 10px; border: 1px solid var(--line-2); border-radius: var(--radius-md); background: var(--surface); color: var(--text-2); font-size: var(--fs-sm); text-align: left; transition: border-color 0.12s, color 0.12s; }
  .find span { flex: 1; }
  .find:hover { border-color: var(--axis); color: var(--text); }
  nav { display: flex; flex-direction: column; gap: 16px; }
  .navgroup { display: flex; flex-direction: column; gap: 1px; }
  .grouplabel { padding: 0 10px 4px; font-size: var(--fs-xs); font-weight: 500; color: var(--muted); }
  nav a { display: flex; align-items: center; gap: 10px; height: var(--control-md); padding: 0 10px; border-radius: var(--radius-sm); text-decoration: none; font-size: var(--fs-md); font-weight: 500; color: var(--text-2); transition: color 0.12s, background 0.12s; }
  nav a svg { flex: none; color: var(--muted); transition: color 0.12s; }
  nav a:hover:not([aria-current="page"]) { color: var(--text); background: var(--surface); }
  nav a:hover svg { color: var(--text-2); }
  nav a[aria-current="page"] { color: var(--text); font-weight: 600; background: var(--surface-3); }
  nav a[aria-current="page"] svg { color: var(--text); }
  .label { flex: 1; }
  .badge { min-width: 20px; padding: 1px 6px; border-radius: var(--radius-pill); background: var(--surface-3); color: var(--text-2); font-size: var(--fs-xs); font-weight: 600; text-align: center; }
  nav a[aria-current="page"] .badge { background: var(--axis); color: var(--text); }
  .page { min-width: 0; }
  /* A workspace runs to the edges and fills the height; its panes scroll, not the page. */
  .content.wide { padding: 0; max-width: none; }
  .content.wide .page { height: 100%; }
  @media (min-width: 1100px) { .content.wide { height: 100dvh; overflow: hidden; } }
  .settings { display: flex; align-items: center; gap: 10px; height: var(--control-md); padding: 0 10px; border-radius: var(--radius-sm); text-decoration: none; font-size: var(--fs-md); font-weight: 500; color: var(--text-2); transition: color 0.12s, background 0.12s; }
  .settings svg { flex: none; color: var(--muted); }
  .foot-nav { margin-top: auto; display: flex; flex-direction: column; gap: 1px; }
  .settings:hover:not([aria-current="page"]) { color: var(--text); background: var(--surface); }
  .settings[aria-current="page"] { color: var(--text); font-weight: 600; background: var(--surface-3); }
  .settings[aria-current="page"] svg { color: var(--text); }
  .me { display: flex; flex-direction: column; align-items: flex-start; gap: 8px; padding: 12px 8px 0; border-top: 1px solid var(--line); font-size: var(--fs-sm); }
  .state { display: flex; align-items: center; gap: 10px; }
  .email { color: var(--muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 100%; }
  .live { display: inline-flex; align-items: center; gap: 7px; font-size: var(--fs-xs); font-weight: 500; color: var(--muted); }
  .live i { width: 7px; height: 7px; border-radius: 50%; background: var(--muted); }
  .live.on { color: var(--text-2); }
  .live.on i { background: var(--good-text); }
  .content { padding: 24px var(--gutter) 72px; max-width: 1400px; width: 100%; min-width: 0; margin-inline: auto; }
  .banner { display: flex; align-items: center; gap: 12px; margin-bottom: 16px; }
  .topbar { display: none; }
  @media (max-width: 860px) {
    .shell { grid-template-columns: minmax(0, 1fr); align-content: start; }
    .topbar { display: flex; align-items: center; gap: 4px; position: sticky; top: 0; z-index: 20; height: 52px; padding: 0 6px; background: var(--ink); border-bottom: 1px solid var(--line); }
    .menubtn { display: grid; place-items: center; flex: none; width: 40px; height: 40px; border: 0; border-radius: var(--radius-md); background: none; color: var(--text); }
    .menubtn:hover { background: var(--surface-2); }
    .where { flex: 1; min-width: 0; padding-left: 6px; font-size: var(--fs-md); font-weight: 600; color: var(--text); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .topbar .live { padding: 0 6px; }
    .rail { position: fixed; z-index: 30; inset: 0 auto 0 0; width: 264px; transform: translateX(-100%); transition: transform 0.3s var(--ease); }
    .rail.open { transform: none; box-shadow: 20px 0 60px rgba(0,0,0,0.6); }
    .find { height: 40px; }
    nav a, .settings { height: 40px; }
    .closenav { display: grid; place-items: center; width: 40px; height: 40px; border: 0; border-radius: var(--radius-md); background: none; color: var(--text-2); font-size: var(--fs-xl); line-height: 1; }
    .closenav:hover { color: var(--text); background: var(--surface-2); }
    .scrim { display: block; position: fixed; inset: 0; z-index: 25; border: 0; padding: 0; background: rgba(0, 0, 0, 0.6); cursor: default; }
  }
  @media (prefers-reduced-motion: reduce) { .rail { transition: none; } }
</style>
