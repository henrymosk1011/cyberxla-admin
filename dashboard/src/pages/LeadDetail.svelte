<script lang="ts">
  // One lead, open in the leads workspace. It leads with the next step in plain
  // words and its buttons, then what you need for it (what they asked for, the
  // quotes), then the record (notes and history in one timeline, the details).
  import db from "$db";
  import Icon from "../components/Icon.svelte";
  import Confirm from "../components/Confirm.svelte";
  import Menu, { type MenuItem } from "../components/Menu.svelte";
  import ProjectsCard from "../components/ProjectsCard.svelte";
  import QuotesCard from "../components/QuotesCard.svelte";
  import QuoteEditor from "../components/QuoteEditor.svelte";
  import PaneHead from "../components/PaneHead.svelte";
  import Guide from "../components/Guide.svelte";
  import Timeline from "../components/Timeline.svelte";
  import LeadForm from "../components/LeadForm.svelte";
  import GradePill from "../components/GradePill.svelte";
  import LoadState from "../components/LoadState.svelte";
  import { guardUnsaved } from "../lib/nav.svelte.ts";
  import { messageOf, toast } from "../lib/toast.svelte.ts";
  import { describeProject } from "../lib/activity.ts";
  import { dateTime, money, phone, shortDate } from "../lib/format.ts";
  import { LEAD_LABEL, leadGuide, type GuideAction } from "../lib/pipeline.ts";
  import { leadsView } from "../lib/view.svelte.ts";
  import { LEAD_STATUSES, type AuditEntry, type AuditRow, type Client, type Lead, type LeadStatus, type Note, type Project, type ProjectService, type Prospect, type ProposalRow, type Quote } from "../lib/types.ts";

  let { id, version, onstatus, clientFor = null, onchanged, back, projects, projectLines, proposals = [], prospect = null, prospectAudit = null, known = true }: {
    id: string; version: number; onstatus: (id: string, s: LeadStatus) => Promise<void>;
    clientFor?: string | null; onchanged?: () => void;
    /** The way back to the list, shown on a narrow screen. */
    back: { href: string; label: string };
    projects: Project[]; projectLines: ProjectService[];
    /** Outgoing quotes for this lead. */
    proposals?: ProposalRow[];
    /** The prospect this lead came from, if it started as one, and its newest audit. */
    prospect?: Prospect | null;
    prospectAudit?: AuditRow | null;
    /** False when the lists don't have this lead (deleted, or a bad address). */
    known?: boolean;
  } = $props();

  let lead = $state<Lead | null | undefined>(undefined);
  let quotes = $state<Quote[]>([]);
  let notes = $state<Note[]>([]);
  let activity = $state<AuditEntry[]>([]);
  let draft = $state("");
  let loadError = $state("");
  let converting = $state(false);
  let editing = $state(false);
  let editingQuote = $state<Record<string, boolean>>({});
  let openQuote = $state<Record<string, boolean>>({});
  let showArchived = $state(false);
  let showProjects = $state(false);
  let confirm: Confirm;

  const activeQuotes = $derived(quotes.filter((q) => !q.archived_at));
  const archivedQuotes = $derived(quotes.filter((q) => q.archived_at));
  const guide = $derived(lead ? leadGuide(lead, { clients: clientFor ? [{ id: clientFor, lead_id: id } as Client] : [], proposals }) : null);
  const SOURCE: Record<Lead["source"], string> = { quote_builder: "Website quote builder", contact: "Website contact form", manual: "Added by hand" };

  async function load() {
    try {
      const [l, q, n, a] = await Promise.all([db.lead(id), db.quotesFor(id), db.notesFor(id), db.activityFor(id)]);
      lead = l; quotes = q; notes = n; activity = a;
      loadError = "";
    } catch (e) {
      const m = messageOf(e, "Check your connection and try again.");
      if (lead === undefined) loadError = m;
      else toast.error(`Couldn't refresh this lead. ${m}`);
    }
  }
  $effect(() => {
    void id; void version;
    load();
  });

  /** Run an action and reload; a failure is said in a message that shows wherever you are on the page. */
  async function run(fn: () => Promise<void>, failMsg: string) {
    try {
      await fn();
    } catch (e) {
      toast.error(messageOf(e, failMsg));
    }
    await load();
  }
  // A note typed but not added yet: ask before leaving it behind.
  guardUnsaved(() => !!draft.trim(), () => confirm.ask({ title: "Leave without adding the note?", body: "The note you typed hasn't been added.", action: "Leave", danger: true }));

  async function setStatus(s: LeadStatus) {
    if (!lead || lead.status === s) return;
    lead.status = s;
    await onstatus(id, s);
    load();
  }
  async function convert() {
    if (!lead) return;
    if (!(await confirm.ask({
      title: `Convert ${lead.company || lead.name} to a client?`,
      body: `Creates a client with their contact details and the services and prices from their newest quote request (you can change anything after).${projects.length ? " Their projects move to the client." : ""} The lead is marked Won.`,
      action: "Convert to client",
    }))) return;
    converting = true;
    try {
      const cid = await db.convertLead(id);
      onchanged?.();
      location.hash = `#/clients/${cid}`;
    } catch (e) {
      toast.error(messageOf(e, "Couldn't convert this lead."));
    } finally {
      converting = false;
    }
  }
  async function toggleArchiveLead() {
    if (!lead) return;
    const archiving = !lead.archived_at;
    if (archiving && !(await confirm.ask({ title: "Archive this lead?", body: "It leaves your pipeline and stats, but nothing is deleted. You can restore it from the Archived stage.", action: "Archive" }))) return;
    await run(() => db.archiveLead(id, archiving), "Couldn't update the lead.");
    onchanged?.();
  }
  async function deleteLead() {
    if (!lead) return;
    const name = lead.company || lead.name;
    const also = projects.length ? `, its notes, and its ${projects.length === 1 ? "project" : `${projects.length} projects`} (with any saved credentials)` : ", and its notes";
    if (!(await confirm.ask({ title: `Delete ${name}?`, body: `This permanently deletes the lead, all of its quotes${also}. This can't be undone. (Archive instead if you might need it later.)`, action: "Delete permanently", danger: true }))) return;
    try {
      await db.deleteLead(id);
      toast.success(`${name} was deleted.`);
      onchanged?.();
      location.hash = back.href;
    } catch (e) {
      toast.error(messageOf(e, "Couldn't delete the lead."));
    }
  }
  function act(a: GuideAction) {
    if (a.act === "contacted" || a.act === "reopen") setStatus("contacted");
    else if (a.act === "won") setStatus("won");
    else if (a.act === "lost") setStatus("lost");
    else if (a.act === "convert") convert();
    else if (a.act === "restore") toggleArchiveLead();
  }
  const more = $derived.by((): MenuItem[] => {
    if (!lead) return [];
    const items: MenuItem[] = [{ label: "Edit details", onselect: () => (editing = true) }];
    if (!clientFor && lead.status !== "won") items.push({ label: "Create quote", onselect: () => (location.hash = `#/quotes?new=lead:${id}`) });
    if (!clientFor && !projects.length) items.push({ label: "Add a project", onselect: () => (showProjects = true) });
    if (!clientFor && lead.status !== "won") items.push({ label: "Convert to client", onselect: convert });
    items.push({ label: lead.archived_at ? "Restore lead" : "Archive lead", onselect: toggleArchiveLead }, { label: "Delete lead", danger: true, onselect: deleteLead });
    return items;
  });

  // --- Quote requests from the website ---
  async function saveServices(q: Quote, ids: string[], ws: number, sv: number) {
    await db.updateQuoteServices(q.id, ids, ws, sv);
    editingQuote[q.id] = false;
    await load();
  }
  async function toggleArchiveQuote(q: Quote) {
    const archiving = !q.archived_at;
    if (archiving && !(await confirm.ask({ title: "Archive this request?", body: "It's hidden from your stats and the lead's value, but kept. You can restore it under Archived requests.", action: "Archive" }))) return;
    await run(() => db.archiveQuote(q.id, archiving), "Couldn't update the request.");
  }
  async function deleteQuote(q: Quote) {
    if (!(await confirm.ask({ title: "Delete this request?", body: `The ${money(q.monthly_total)}/mo request from ${dateTime(q.created_at)} will be permanently deleted. This can't be undone.`, action: "Delete permanently", danger: true }))) return;
    await run(() => db.deleteQuote(q.id), "Couldn't delete the request.");
  }

  // --- Timeline ---
  async function addNote(body: string) {
    try {
      await db.addNote(id, body);
    } catch (err) {
      toast.error(messageOf(err, "Couldn't save the note."));
      throw err;
    }
    await load();
  }
  async function deleteNote(n: { id: string; body: string }) {
    const preview = n.body.length > 80 ? n.body.slice(0, 80) + "…" : n.body;
    if (!(await confirm.ask({ title: "Delete this note?", body: `"${preview}" will be permanently deleted.`, action: "Delete", danger: true }))) return;
    await run(() => db.deleteNote(n.id), "Couldn't delete the note.");
  }
  const toggleHidden = (a: AuditEntry) => run(() => db.hideActivity(a.id, !a.hidden), "Couldn't update the timeline.");

  function describe(a: AuditEntry): string {
    const n = a.new_data ?? {}, o = a.old_data ?? {};
    const who = a.actor_role === "authenticated" ? "You" : a.actor_role === "quote_intake" || a.actor_role === "postgres" ? "Website" : a.actor_role;
    const stage = (s: unknown) => LEAD_LABEL[String(s) as LeadStatus] ?? String(s);
    const archivedChange = a.action === "update" && (n.archived_at ?? null) !== (o.archived_at ?? null);
    if (a.table_name === "leads") {
      if (a.action === "insert") return `${who}: lead created`;
      if (archivedChange) return `${who}: lead ${n.archived_at ? "archived" : "restored"}`;
      if (a.action === "update" && n.status === o.status && n.value_monthly !== o.value_monthly) return `Lead value updated to ${money(Number(n.value_monthly ?? 0))}/mo`;
      if (a.action === "update" && n.status !== o.status) return `${who}: stage ${stage(o.status)} → ${stage(n.status)}`;
      if (a.action === "update") return `${who}: lead details updated`;
      return `${who}: lead deleted`;
    }
    if (a.table_name === "quotes") {
      if (a.action === "insert") return `${who}: quote request received (${money(Number(n.monthly_total ?? 0))}/mo)`;
      if (a.action === "delete") return `${who}: quote request deleted (${money(Number(o.monthly_total ?? 0))}/mo)`;
      if (archivedChange) return `${who}: quote request ${n.archived_at ? "archived" : "restored"}`;
      if (a.action === "update" && Array.isArray(n.items) && Array.isArray(o.items)) {
        const names = (xs: unknown[]) => new Map(xs.map((x) => [String((x as { id: string }).id), String((x as { name: string }).name)]));
        const before = names(o.items), after = names(n.items);
        const add = [...after].filter(([k]) => !before.has(k)).map(([, nm]) => nm);
        const rem = [...before].filter(([k]) => !after.has(k)).map(([, nm]) => nm);
        const parts = [
          add.length ? `added ${add.join(", ")}` : "",
          rem.length ? `removed ${rem.join(", ")}` : "",
          n.workstations !== o.workstations || n.servers !== o.servers ? `devices ${o.workstations}+${o.servers} → ${n.workstations}+${n.servers}` : "",
        ].filter(Boolean);
        if (parts.length) return `${who}: quote request edited, ${parts.join("; ")} (now ${money(Number(n.monthly_total ?? 0))}/mo)`;
      }
      return `${who}: quote request updated`;
    }
    if (a.table_name === "projects") return describeProject(a);
    if (a.table_name === "clients") return a.action === "insert" ? `${who}: converted to a client` : a.action === "delete" ? `${who}: client deleted` : `${who}: client details updated`;
    return a.action === "insert" ? `${who}: note added` : a.action === "delete" ? `${who}: note deleted` : `${who}: note edited`;
  }
  const tel = (p: string) => "tel:" + p.replace(/[^0-9+]/g, "");
</script>

{#if lead === undefined}
  <div class="pane"><LoadState error={loadError} what="this lead" onretry={() => { loadError = ""; load(); }} /></div>
{:else if lead === null || !known}
  <div class="pane"><a class="back" href={back.href}><Icon name="arrow-left" size={14} /> {back.label}</a><p class="empty">This lead doesn't exist or was deleted.</p></div>
{:else}
  {@const l = lead}
  <div class="pane">
    <PaneHead title={l.company || l.name} {back} view={leadsView} {id} base="#/leads/" noun="lead" items={more}>
      <p class="contact">
        {#if l.company}<span>{l.name}</span>{/if}
        <a href="mailto:{l.email}">{l.email}</a>
        {#if l.phone}<a href={tel(l.phone)}>{phone(l.phone)}</a>{/if}
      </p>
      {#snippet value()}
        <span class="big num">{money(l.value_monthly)}<small>/mo</small></span>
        {#if l.value_one_time}<span class="once muted num">{money(l.value_one_time)} one time</span>{/if}
      {/snippet}
    </PaneHead>

    {#if guide}
      <Guide {guide} onact={act} busy={converting}>
        <label for="lead-stage">Stage</label>
        <select id="lead-stage" class="standsel" value={l.status} disabled={!!l.archived_at} onchange={(e) => setStatus(e.currentTarget.value as LeadStatus)}>
          {#each LEAD_STATUSES as st (st)}<option value={st}>{LEAD_LABEL[st]}</option>{/each}
        </select>
      </Guide>
    {/if}

    <div class="pane-cols">
      <div class="pane-main">
        {#each activeQuotes as q, i (q.id)}
          {@render request(q, i === 0)}
        {:else}
          <section class="card none">
            <h2>No request from the website</h2>
            <p class="muted">{archivedQuotes.length ? "Every request from this lead is archived." : SOURCE[l.source] === SOURCE.manual ? "This lead was added by hand. Create a quote to put numbers on it." : "This lead hasn't built a quote on the website yet."}</p>
          </section>
        {/each}
        {#if archivedQuotes.length}
          <button class="btn ghost sm toggle" aria-expanded={showArchived} onclick={() => (showArchived = !showArchived)}>
            {showArchived ? "Hide" : "Show"} archived requests ({archivedQuotes.length})
          </button>
          {#if showArchived}
            {#each archivedQuotes as q (q.id)}{@render request(q, false)}{/each}
          {/if}
        {/if}

        {#if proposals.length}<QuotesCard {proposals} owner="lead:{id}" noun="lead" />{/if}
        {#if projects.length || showProjects}<ProjectsCard {projects} lines={projectLines} owner={{ lead_id: id, client_id: null }} noun="lead" />{/if}
      </div>

      <div class="pane-side">
        <Timeline {notes} {activity} {describe} onadd={addNote} ondelete={deleteNote} ontoggle={toggleHidden} bind:draft placeholder="Call notes, next steps" />

        <section class="card">
          <div class="card-head"><h2>Details</h2><button class="btn ghost sm" onclick={() => (editing = true)}><Icon name="edit" size={14} /> Edit</button></div>
          <dl class="factlist">
            <div><dt>Contact</dt><dd>{l.name}</dd></div>
            <div><dt>Company</dt><dd class:unset={!l.company}>{l.company || "Not set"}</dd></div>
            <div><dt>Email</dt><dd><a href="mailto:{l.email}">{l.email}</a></dd></div>
            <div><dt>Phone</dt><dd class:unset={!l.phone}>{#if l.phone}<a href={tel(l.phone)}>{phone(l.phone)}</a>{:else}Not set{/if}</dd></div>
            <div><dt>Came from</dt><dd>{prospect ? "Prospecting" : SOURCE[l.source]}</dd></div>
            <div><dt>Added</dt><dd>{shortDate(l.created_at)}</dd></div>
            {#if l.archived_at}<div><dt>Archived</dt><dd>{shortDate(l.archived_at)}</dd></div>{/if}
            {#if prospect}
              <div><dt>Prospect</dt><dd class="withpill"><a href="#/prospects/{prospect.id}">{prospect.business_name}</a>{#if prospectAudit?.scan_status === "done"}<GradePill grade={prospectAudit.grade} score={prospectAudit.score} size="sm" />{/if}</dd></div>
            {/if}
            {#if clientFor}<div><dt>Client</dt><dd><a href="#/clients/{clientFor}">Open the client's page</a></dd></div>{/if}
          </dl>
        </section>
      </div>
    </div>
  </div>
{/if}

{#snippet request(q: Quote, first: boolean)}
  {@const open = first || !!openQuote[q.id] || !!q.archived_at}
  <section class="card request" class:archived={!!q.archived_at}>
    <div class="card-head">
      <div>
        <h2>{first ? "What they asked for" : "Earlier request"}{#if q.archived_at}<span class="tag warn">Archived</span>{/if}</h2>
        <p class="sub">From the website, {dateTime(q.created_at)} · {q.workstations} {q.workstations === 1 ? "workstation" : "workstations"} · {q.servers} {q.servers === 1 ? "server" : "servers"}{#if !open} · {money(q.monthly_total)}/mo{/if}</p>
      </div>
      <div class="racts">
        {#if !open}<button class="btn sm" aria-expanded="false" onclick={() => (openQuote[q.id] = true)}>Show</button>
        {:else if !editingQuote[q.id]}<button class="btn sm" onclick={() => (editingQuote[q.id] = true)}><Icon name="edit" size={14} /> Edit</button>{/if}
        <Menu label="More actions for the request from {dateTime(q.created_at)}" items={[
          { label: q.archived_at ? "Restore request" : "Archive request", onselect: () => toggleArchiveQuote(q) },
          { label: "Delete request", danger: true, onselect: () => deleteQuote(q) },
        ]} />
      </div>
    </div>
    {#if open}
      {#if q.message}<blockquote><span class="sr-only">Their message: </span>{q.message}</blockquote>{/if}
      {#if editingQuote[q.id]}
        <QuoteEditor quote={q} onsave={(ids, ws, sv) => saveServices(q, ids, ws, sv)} oncancel={() => (editingQuote[q.id] = false)} />
      {:else}
        <table class="table">
          <thead><tr><th>Service</th><th>Billed</th><th class="r">Price</th></tr></thead>
          <tbody>
            {#each q.items as it (it.id)}
              <tr>
                <td>{it.name}</td>
                <td class="kind"><span class="qdot" class:mo={it.kind === "monthly"} class:once={it.kind !== "monthly"} aria-hidden="true"></span>{it.kind === "monthly" ? "Monthly" : "One time"}</td>
                <td class="r num">{it.from ? "from " : ""}{money(it.cost)}</td>
              </tr>
            {/each}
          </tbody>
        </table>
        <div class="totals">
          <div><span class="muted">Monthly</span><strong class="num">{money(q.monthly_total)}</strong>{#if q.monthly_minimum_applied}<span class="muted small">monthly minimum applied</span>{/if}</div>
          <div><span class="muted">One time</span><strong class="num">{money(q.one_time_total)}</strong></div>
        </div>
      {/if}
    {/if}
  </section>
{/snippet}

<LeadForm open={editing} lead={lead ?? null} onclose={() => (editing = false)} onsaved={() => { editing = false; load(); onchanged?.(); }} />
<Confirm bind:this={confirm} />

<style>
  .big { display: block; font-size: var(--fs-xl); font-weight: 600; letter-spacing: -0.02em; line-height: 1.2; }
  .big small { font-size: var(--fs-sm); color: var(--muted); font-weight: 500; letter-spacing: 0; margin-left: 2px; }
  .once { font-size: var(--fs-xs); }
  .standsel { height: var(--control-sm); padding: 0 26px 0 9px; border: 1px solid var(--line-2); border-radius: var(--radius-sm); background-color: var(--surface-2); background-position: right 8px center; font-size: var(--fs-sm); font-weight: 550; color: var(--text); }
  .standsel:hover:not(:disabled) { border-color: rgba(255, 255, 255, 0.24); }
  .request .card-head { flex-wrap: wrap; align-items: flex-start; }
  .request .card-head > div:first-child { flex: 1 1 220px; min-width: 0; }
  .request h2 .tag { margin-left: 8px; }
  .racts { display: flex; gap: 4px; align-items: center; }
  /* Archived requests are marked by the dashed edge and the Archived tag, not by fading the text. */
  .request.archived { border-style: dashed; }
  .request .table th:first-child, .request .table td:first-child { padding-left: 0; }
  .request .table th:last-child, .request .table td:last-child { padding-right: 0; }
  .kind { white-space: nowrap; font-size: var(--fs-sm); color: var(--text-2); }
  .qdot { margin-right: 7px; }
  .small { font-size: var(--fs-xs); }
  blockquote { margin-bottom: 14px; padding: 12px 14px; border: 1px solid var(--line-2); background: var(--surface-2); border-radius: var(--radius-md); color: var(--text); font-size: var(--fs-md); white-space: pre-wrap; overflow-wrap: anywhere; }
  .none h2 { font-size: var(--fs-md); margin-bottom: 4px; }
  .none p { font-size: var(--fs-md); }
  .toggle { align-self: flex-start; }
  .withpill { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
  @media (pointer: coarse) { .standsel { height: 36px; } }
</style>
