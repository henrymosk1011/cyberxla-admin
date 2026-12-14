<script lang="ts">
  // One prospect, start to finish on one page: where it is on its path, the
  // audit and what it found, the email that sends the report, and the history.
  // The button in the header is always the next thing to do.
  import db from "$db";
  import Icon from "../components/Icon.svelte";
  import Confirm from "../components/Confirm.svelte";
  import Menu, { type MenuItem } from "../components/Menu.svelte";
  import Modal from "../components/Modal.svelte";
  import Field from "../components/Field.svelte";
  import PageHeader from "../components/PageHeader.svelte";
  import GradePill from "../components/GradePill.svelte";
  import LoadState from "../components/LoadState.svelte";
  import RecordNav from "../components/RecordNav.svelte";
  import StageTrack from "../components/StageTrack.svelte";
  import Timeline from "../components/Timeline.svelte";
  import AuditFindings from "../components/AuditFindings.svelte";
  import PageLightbox from "../components/PageLightbox.svelte";
  import { guardUnsaved } from "../lib/nav.svelte.ts";
  import { messageOf, toast } from "../lib/toast.svelte.ts";
  import { dateTime, localDay, phone, shortDate, STATUS_LABEL } from "../lib/format.ts";
  import { PROSPECT_LABEL, prospectNext, reopenedStatus } from "../lib/pipeline.ts";
  import { prospectsView } from "../lib/view.svelte.ts";
  import { AUTH_METHODS, type Audit, type AuditAction, type AuditAuthorization, type AuditEntry, type AuditRow, type AuditSettings, type AuthMethod, type AuthorizationInput, type Prospect, type ProspectNote, type ProspectStatus, type ReportPage } from "../lib/types.ts";

  let { id, version, onchanged, auditId = null }: {
    id: string;
    version: number;
    onchanged?: () => void;
    /** Open on this audit instead of the newest one. */
    auditId?: string | null;
  } = $props();

  let prospect = $state<Prospect | null | undefined>(undefined);
  let audits = $state<AuditRow[]>([]);
  let auths = $state<AuditAuthorization[]>([]);
  let notes = $state<ProspectNote[]>([]);
  let activity = $state<AuditEntry[]>([]);
  let settings = $state<AuditSettings | null>(null);
  let audit = $state<Audit | null>(null);
  let pages = $state<ReportPage[]>([]);
  let loadError = $state("");
  let draft = $state("");
  let saving = $state(false);
  let busy = $state(false);
  let picked = $state<string | null>(null);
  let confirm: Confirm;
  let lightbox = $state<PageLightbox>();
  let toField = $state<HTMLInputElement | null>(null);

  const AUTH_METHOD_LABEL: Record<AuthMethod, string> = { signed_doc: "Signed document", contract: "Contract", email: "Email confirmation", verbal_recorded: "Recorded verbal" };
  const SOURCE: Record<string, string> = { manual: "Added by hand", csv: "CSV import", import: "Import", yelp: "Found on Yelp", google_places: "Found on Google" };

  const authLive = (a: AuditAuthorization) => !a.revoked_at && a.signed_on <= localDay() && a.expires_on >= localDay();
  const liveAuth = $derived(auths.find((a) => authLive(a) && prospect?.domain != null && (prospect.domain === a.domain || prospect.domain.endsWith("." + a.domain))));
  const latest = $derived(audits[0]);
  const selId = $derived(picked && audits.some((a) => a.id === picked) ? picked : auditId && audits.some((a) => a.id === auditId) ? auditId : (latest?.id ?? null));
  const row = $derived(audits.find((a) => a.id === selId) ?? null);
  const scanning = $derived(row?.scan_status === "queued" || row?.scan_status === "running");
  const step = $derived(prospect ? prospectNext(prospect, latest) : null);

  // --- The email that carries the report ---
  let subject = $state("");
  let body = $state("");
  let recips = $state("");
  let touched = $state(false);
  let seeded = "";
  const recipList = $derived(recips.split(/[,;\s]+/).map((s) => s.trim()).filter(Boolean));
  const locked = $derived(!audit || audit.delivery === "sending" || audit.delivery === "sent");
  const differs = $derived(!!audit && (subject !== (audit.subject ?? "") || body !== (audit.email_body ?? "") || recipList.join(", ") !== audit.recipients.join(", ")));
  const live = $derived(settings?.mode === "live" && !!audit && !audit.is_test);
  const problems = $derived((audit?.findings ?? []).filter((f) => !f.passed).length);
  const passes = $derived((audit?.findings ?? []).filter((f) => f.passed).length);

  function seed(a: Audit) {
    subject = a.subject ?? "";
    body = a.email_body ?? "";
    // Nobody to send to yet: start with the prospect's own address.
    recips = (a.recipients.length ? a.recipients : prospect?.email && a.delivery !== "sent" ? [prospect.email] : []).join(", ");
    touched = false;
    seeded = a.id;
  }
  async function loadAudit() {
    const sel = selId;
    if (!sel) { audit = null; pages = []; return; }
    const a = await db.audit(sel);
    if (sel !== selId) return;
    const pg = a && a.rendered_version > 0 ? await db.auditPages(sel) : [];
    if (sel !== selId) return;
    audit = a; pages = pg;
    if (a && (seeded !== a.id || !touched)) seed(a);
  }
  async function load() {
    try {
      const [p, a, au, n, act, st] = await Promise.all([db.prospect(id), db.auditsFor(id), db.authorizations(id), db.prospectNotes(id), db.prospectActivity(id), db.auditSettings()]);
      prospect = p; audits = a; auths = au; notes = n; activity = act; settings = st;
      await loadAudit();
      loadError = "";
    } catch (e) {
      const m = messageOf(e, "Check your connection and try again.");
      if (prospect === undefined) loadError = m; else toast.error(`Couldn't refresh this prospect. ${m}`);
    }
  }
  let shownFor = "";
  $effect(() => {
    void version;
    if (shownFor !== id) { shownFor = id; prospect = undefined; audit = null; pages = []; picked = null; seeded = ""; draft = ""; }
    load();
  });

  guardUnsaved(() => !!draft.trim() || (touched && differs && !locked), () => confirm.ask({
    title: draft.trim() ? "Leave without adding the note?" : "Leave without saving the email?",
    body: draft.trim() ? "The note you typed hasn't been added." : "Your changes to the email haven't been saved.",
    action: "Leave", danger: true,
  }));

  async function run(fn: () => Promise<unknown>, failMsg: string, ok = "") {
    if (busy) return;
    busy = true;
    try { await fn(); if (ok) toast.success(ok); } catch (e) { toast.error(messageOf(e, failMsg)); }
    busy = false;
    onchanged?.();
    await load();
  }

  // --- Scanning ---
  async function startScan(kind: "passive" | "active") {
    if (busy || !prospect) return;
    busy = true;
    try {
      const newId = await db.startAudit(id, kind, false);
      try {
        await db.auditAction(newId, "scan");
        toast.success(kind === "active" ? "Active audit started." : "Scan started. The grade shows here when it finishes.");
      } catch {
        toast.info("Scan queued", "It will run once the scanner is connected.");
      }
      picked = newId;
      if (auditId) location.hash = `#/prospects/${id}`;
    } catch (e) {
      toast.error(messageOf(e, "Couldn't start the scan."));
    } finally {
      busy = false;
      onchanged?.();
      await load();
    }
  }
  const auditAct = (action: AuditAction, ok: string, failMsg: string) => { if (row) run(() => db.auditAction(row.id, action), failMsg, ok); };
  async function deleteAudit() {
    if (!row) return;
    if (!(await confirm.ask({ title: "Delete this audit?", body: "Permanently deletes this audit and its report. A sent audit can't be deleted. This can't be undone.", action: "Delete", danger: true }))) return;
    const gone = row.id;
    await run(() => db.deleteAudit(gone), "Couldn't delete the audit.", "Audit deleted.");
    picked = null;
    if (auditId === gone) location.hash = `#/prospects/${id}`;
  }

  // --- Sending ---
  const patch = () => ({ subject: subject.trim() || null, email_body: body, recipients: recipList });
  async function saveEmail() {
    if (!audit) return;
    const a = audit;
    await run(async () => { await db.updateAudit(a.id, patch()); touched = false; }, "Couldn't save the email.", "Saved.");
  }
  async function send() {
    if (!audit || locked || busy) return;
    const a = audit;
    if (live && !recipList.length) {
      toast.error("Add the email address to send the report to.");
      toField?.focus();
      return;
    }
    const ok = await confirm.ask(live
      ? { title: `Send the report to ${recipList.join(", ")}?`, body: "This emails the audit report to the business. Make sure the findings and the wording are right first.", action: "Send report", danger: true }
      : { title: "Send yourself the preview?", body: "Preview mode is on, so this goes to henry@cyberx.la only, not to the business. Turn on live mode in Audit settings to send to prospects.", action: "Send preview" });
    if (!ok) return;
    await run(async () => {
      if (differs) await db.updateAudit(a.id, patch());
      touched = false;
      await db.auditAction(a.id, "send_now");
    }, "Couldn't send the report.", live ? "Report sent." : "Preview sent to henry@cyberx.la.");
  }

  // --- Where it is on its path ---
  const steps = $derived<{ key: ProspectStatus; label: string }[]>([
    { key: "new", label: prospect?.status === "auditing" ? "Scanning" : "To scan" },
    { key: "audited", label: "Ready to send" },
    { key: "contacted", label: "Awaiting reply" },
    { key: "responded", label: "Replied" },
    { key: "converted", label: "Converted" },
  ]);
  const setStatus = (status: ProspectStatus) => run(() => db.updateProspect(id, { status }), "Couldn't update the prospect.");
  function pickStep(k: ProspectStatus) {
    if (!prospect) return;
    if (k === "converted") { if (prospect.lead_id) location.hash = `#/leads/${prospect.lead_id}`; else convert(); return; }
    if (k === "audited" && !audits.some((a) => a.scan_status === "done")) { toast.info("Scan the website first", "A prospect is ready to send once an audit has finished."); return; }
    setStatus(k);
  }
  async function convert() {
    if (!prospect) return;
    if (!prospect.email) { toast.info("Add an email first", "A lead needs an email address."); openEdit(); return; }
    if (!(await confirm.ask({ title: `Convert ${prospect.business_name} to a lead?`, body: "Creates a sales lead with this business's contact details and links the two. From there you can send a quote.", action: "Convert to lead" }))) return;
    busy = true;
    try {
      const leadId = await db.convertProspect(id);
      onchanged?.();
      location.hash = `#/leads/${leadId}`;
    } catch (e) {
      toast.error(messageOf(e, "Couldn't convert this prospect."));
    } finally { busy = false; }
  }
  function next() {
    if (!prospect || !step) return;
    if (step.act === "scan") startScan("passive");
    else if (step.act === "replied") setStatus("responded");
    else if (step.act === "convert") convert();
    else if (step.act === "reopen") setStatus(reopenedStatus(latest));
    else if (step.act === "restore") run(() => db.archiveProspect(id, false), "Couldn't restore the prospect.");
  }
  async function archive() {
    if (!prospect) return;
    if (!(await confirm.ask({ title: "Archive this prospect?", body: "It leaves your list but nothing is deleted. You can restore it from the Archived group at the bottom of Prospects.", action: "Archive" }))) return;
    await run(() => db.archiveProspect(id, true), "Couldn't archive the prospect.");
  }
  async function del() {
    if (!prospect) return;
    if (!(await confirm.ask({ title: `Delete ${prospect.business_name}?`, body: "Permanently deletes the prospect, its audits, authorizations and notes. A prospect with a sent audit can't be deleted (archive it instead). This can't be undone.", action: "Delete permanently", danger: true }))) return;
    try {
      await db.deleteProspect(id);
      toast.success(`${prospect.business_name} was deleted.`);
      onchanged?.();
      location.hash = "#/prospects";
    } catch (e) {
      toast.error(messageOf(e, "Couldn't delete the prospect."));
    }
  }
  const more = $derived.by((): MenuItem[] => {
    const p = prospect;
    if (!p) return [];
    const items: MenuItem[] = [{ label: "Edit details", onselect: openEdit }];
    if (p.website && audits.length && !scanning) items.push({ label: "Scan again", hint: "A fresh audit. Earlier ones are kept.", onselect: () => startScan("passive") });
    if (p.website) items.push({ label: "Run active audit", hint: liveAuth ? "Authorized intrusive testing" : "Needs a signed authorization on file", disabled: !liveAuth, onselect: () => startScan("active") });
    if (!p.archived_at && p.status !== "declined" && p.status !== "converted") items.push({ label: "Not interested", onselect: () => setStatus("declined") });
    if (!p.archived_at) items.push({ label: "Archive", onselect: archive });
    items.push({ label: "Delete prospect", danger: true, onselect: del });
    return items;
  });
  const auditMore = $derived.by((): MenuItem[] => {
    if (!row) return [];
    const items: MenuItem[] = [];
    if (row.scan_status === "done") {
      items.push({ label: "Rebuild PDF", onselect: () => auditAct("rebuild", "PDF rebuild started.", "Couldn't rebuild the PDF.") });
      items.push({ label: "Send me a copy", onselect: () => auditAct("copy", "A copy is on its way to henry@cyberx.la.", "Couldn't send the copy.") });
    }
    items.push({ label: "Delete audit", danger: true, onselect: deleteAudit });
    return items;
  });

  // --- Notes ---
  async function addNote(text: string) {
    try { await db.addProspectNote(id, text); } catch (e) { toast.error(messageOf(e, "Couldn't save the note.")); throw e; }
    await load();
  }
  async function deleteNote(n: { id: string; body: string }) {
    const preview = n.body.length > 80 ? n.body.slice(0, 80) + "…" : n.body;
    if (!(await confirm.ask({ title: "Delete this note?", body: `"${preview}" will be permanently deleted.`, action: "Delete", danger: true }))) return;
    await run(() => db.deleteProspectNote(n.id), "Couldn't delete the note.");
  }

  // --- Edit details ---
  let editing = $state(false);
  let eForm = $state({ business_name: "", website: "", email: "", contact_name: "", phone: "", city: "", region: "", industry: "" });
  function openEdit() {
    const p = prospect;
    if (!p) return;
    eForm = { business_name: p.business_name, website: p.website ?? "", email: p.email ?? "", contact_name: p.contact_name ?? "", phone: p.phone ?? "", city: p.city ?? "", region: p.region ?? "", industry: p.industry ?? "" };
    editing = true;
  }
  async function saveEdit(e: SubmitEvent) {
    e.preventDefault();
    if (!eForm.business_name.trim()) return;
    saving = true;
    try {
      await db.updateProspect(id, {
        business_name: eForm.business_name.trim(), website: eForm.website.trim() || null,
        email: eForm.email.trim() || null, contact_name: eForm.contact_name.trim() || null, phone: eForm.phone.trim() || null,
        city: eForm.city.trim() || null, region: eForm.region.trim() || null, industry: eForm.industry.trim() || null,
      });
      editing = false;
      onchanged?.();
      await load();
    } catch (err) { toast.error(messageOf(err, "Couldn't save the changes.")); }
    finally { saving = false; }
  }

  // --- Permission for active audits ---
  let authoring = $state(false);
  const blankAuth = () => ({ domain: prospect?.domain ?? "", scope: "External active testing of the public web presence", method: "signed_doc" as AuthMethod, authorized_by_name: "", authorized_by_title: "", authorized_by_email: "", evidence: "", signed_on: localDay(), expires_on: localDay(90) });
  let aForm = $state(blankAuth());
  function openAuth() { aForm = blankAuth(); authoring = true; }
  async function saveAuth(e: SubmitEvent) {
    e.preventDefault();
    if (!aForm.domain.trim() || !aForm.authorized_by_name.trim() || !aForm.authorized_by_email.trim()) return;
    saving = true;
    try {
      const input: AuthorizationInput = {
        prospect_id: id, domain: aForm.domain.trim().toLowerCase(), scope: aForm.scope.trim(), method: aForm.method,
        authorized_by_name: aForm.authorized_by_name.trim(), authorized_by_title: aForm.authorized_by_title.trim() || null,
        authorized_by_email: aForm.authorized_by_email.trim(), evidence: aForm.evidence.trim() || null,
        signed_on: aForm.signed_on, expires_on: aForm.expires_on,
      };
      await db.addAuthorization(input);
      authoring = false;
      await load();
      toast.success("Authorization recorded. Active audits of this domain are now unlocked.");
    } catch (err) { toast.error(messageOf(err, "Couldn't save the authorization.")); }
    finally { saving = false; }
  }
  async function revokeAuth(a: AuditAuthorization) {
    const revoking = !a.revoked_at;
    if (revoking && !(await confirm.ask({ title: "Revoke this authorization?", body: "Active audits of this domain will be blocked again. Audits already run are kept.", action: "Revoke", danger: true }))) return;
    await run(() => db.setAuthorizationRevoked(a.id, revoking), "Couldn't update the authorization.");
  }

  function describe(a: AuditEntry): string {
    const n = a.new_data ?? {}, o = a.old_data ?? {};
    const label = (s: unknown) => PROSPECT_LABEL[String(s) as ProspectStatus] ?? String(s);
    if (a.table_name === "prospects") {
      if (a.action === "insert") return "Prospect added";
      if ((n.archived_at ?? null) !== (o.archived_at ?? null)) return n.archived_at ? "Archived" : "Restored";
      if (n.status !== o.status) return `Moved from ${label(o.status)} to ${label(n.status)}`;
      return "Details updated";
    }
    if (a.table_name === "audits") {
      if (a.action === "insert") return n.kind === "active" ? "Active audit queued" : "Scan queued";
      if (a.action === "delete") return "Audit deleted";
      if (n.scan_status !== o.scan_status) return n.scan_status === "done" ? `Scan finished${n.grade ? `, grade ${String(n.grade)}` : ""}` : `Scan ${STATUS_LABEL[String(n.scan_status)]?.toLowerCase() ?? String(n.scan_status)}`;
      if (n.delivery !== o.delivery) return n.delivery === "sent" ? "Report sent" : n.delivery === "failed" ? "Report failed to send" : `Report ${String(n.delivery)}`;
      return "Audit updated";
    }
    if (a.table_name === "audit_authorizations") return a.action === "insert" ? "Authorization recorded" : a.action === "delete" ? "Authorization deleted" : "Authorization updated";
    return a.action;
  }
  const tel = (p: string) => "tel:" + p.replace(/[^0-9+]/g, "");
  const auditName = (a: AuditRow) => `${a.kind === "active" ? "Active" : "Passive"} · ${shortDate(a.created_at)}${a.scan_status === "done" && a.grade ? ` · ${a.grade}` : a.scan_status !== "done" ? ` · ${STATUS_LABEL[a.scan_status] ?? a.scan_status}` : ""}${a.delivery === "sent" ? " · sent" : ""}`;
  const tls = $derived(audit?.meta?.tls && typeof audit.meta.tls === "object" ? (audit.meta.tls as Record<string, unknown>) : null);
</script>

<RecordNav back={{ href: "#/prospects", label: "Prospects" }} view={prospectsView} {id} base="#/prospects/" noun="prospect" />

{#if prospect === undefined}
  <LoadState error={loadError} what="this prospect" onretry={() => { loadError = ""; load(); }} />
{:else if prospect === null}
  <p class="empty">This prospect doesn't exist or was deleted.</p>
{:else}
  {@const p = prospect}
  <PageHeader title={p.business_name}>
    {#snippet meta()}
      <p class="contact">
        {#if p.website}<a href={p.website} target="_blank" rel="noopener noreferrer">{p.domain ?? p.website}<span class="sr-only"> (opens in a new tab)</span></a>{/if}
        {#if p.email}<a href="mailto:{p.email}">{p.email}</a>{/if}
        {#if p.phone}<a href={tel(p.phone)}>{phone(p.phone)}</a>{/if}
        {#if p.city || p.industry}<span>{[p.city, p.industry].filter(Boolean).join(" · ")}</span>{/if}
      </p>
    {/snippet}
    {#if step}
      {#if step.act === "wait"}<span class="waiting"><span class="spinner" aria-hidden="true"></span> Scanning</span>
      {:else if step.act === "link" && step.href !== `#/prospects/${id}`}<a class="btn primary" href={step.href}>{step.label} <Icon name="arrow-right" size={14} /></a>
      {:else if step.act === "link" && p.status === "audited"}<button class="btn primary" disabled={busy || locked} onclick={send}><Icon name="send" size={15} /> {live ? "Send report" : "Send preview"}</button>
      {:else if step.act === "link"}<button class="btn primary" onclick={openEdit}>{step.label}</button>
      {:else}<button class="btn primary" disabled={busy} onclick={next}>{step.label}</button>{/if}
    {/if}
    <Menu label="More actions for this prospect" items={more} />
  </PageHeader>

  {#if p.archived_at}
    <p class="callout">This prospect was archived on {shortDate(p.archived_at)}. It's off your list but kept.</p>
  {/if}

  <section class="card stage">
    <StageTrack label="Step" {steps} value={p.status === "auditing" ? "new" : p.status} onpick={pickStep} disabled={busy || !!p.archived_at} />
    <div class="stageside">
      {#if p.status === "declined"}<span class="tag">Not interested</span>{/if}
    </div>
  </section>

  <div class="cols">
    <div class="main">
      <section class="card audit" aria-labelledby="audit-h">
        <div class="card-head">
          <h2 id="audit-h">Security audit</h2>
          <div class="auditacts">
            {#if audits.length > 1}
              <label class="sr-only" for="audit-pick">Which audit to show</label>
              <select id="audit-pick" class="input sm" value={selId} onchange={(e) => { picked = e.currentTarget.value; loadAudit().catch(() => toast.error("Couldn't load that audit.")); }}>
                {#each audits as a (a.id)}<option value={a.id}>{auditName(a)}</option>{/each}
              </select>
            {/if}
            {#if row}<Menu label="More actions for this audit" items={auditMore} />{/if}
          </div>
        </div>

        {#if !row}
          <div class="blank">
            <p class="muted">{p.website ? "No audit yet. A scan reads only what is public and takes about a minute." : "Add this business's website, then scan it."}</p>
            {#if p.website}<button class="btn primary" disabled={busy} onclick={() => startScan("passive")}><Icon name="bolt" size={15} /> Scan {p.domain ?? "website"}</button>
            {:else}<button class="btn primary" onclick={openEdit}>Add website</button>{/if}
          </div>
        {:else if scanning}
          <div class="blank" role="status">
            <p><span class="spinner" aria-hidden="true"></span> {row.scan_status === "queued" ? "Queued. The scanner will pick this up shortly." : "Scanning the public posture now."}</p>
            <button class="btn sm" disabled={busy} onclick={() => auditAct("cancel", "Scan cancelled.", "Couldn't cancel.")}>Cancel</button>
          </div>
        {:else if row.scan_status === "failed" || row.scan_status === "cancelled"}
          <div class="blank">
            <p>{#if row.scan_status === "failed"}<span class="tag bad">Scan failed</span> {row.scan_error ?? "The scan didn't finish."}{:else}This scan was cancelled.{/if}</p>
            <button class="btn primary" disabled={busy} onclick={() => auditAct("rescan", "Scan started.", "Couldn't start the scan.")}>Try again</button>
          </div>
        {:else}
          <div class="result">
            <GradePill grade={row.grade} score={row.score} size="lg" />
            <div class="result-txt">
              <strong>{row.summary ?? "Audit complete."}</strong>
              <span class="muted">{problems} {problems === 1 ? "issue" : "issues"} · {passes} {passes === 1 ? "check" : "checks"} passed{row.score !== null ? ` · score ${row.score} of 100` : ""}</span>
            </div>
          </div>
          <dl class="scanfacts">
            <div><dt>Target</dt><dd>{row.target_domain ?? "Unknown"}</dd></div>
            {#if typeof audit?.meta?.ip === "string"}<div><dt>Resolved IP</dt><dd class="num">{audit.meta.ip}</dd></div>{/if}
            {#if tls}<div><dt>Certificate</dt><dd>{[tls.issuer, tls.days_left != null ? `${String(tls.days_left)} days left` : ""].filter(Boolean).join(" · ")}</dd></div>{/if}
            <div><dt>Scanned</dt><dd>{row.finished_at ? dateTime(row.finished_at) : dateTime(row.created_at)}</dd></div>
            <div><dt>Kind</dt><dd>{row.kind === "active" ? "Active" : "Passive"}{row.is_test ? " (test)" : ""}</dd></div>
          </dl>
        {/if}
      </section>

      {#if row?.scan_status === "done" && audit}
        <AuditFindings findings={audit.findings} />

        <section class="card" aria-labelledby="pdf-h">
          <div class="card-head"><h2 id="pdf-h">Report PDF</h2><span class="muted small">Attached to the email</span></div>
          {#if pages.length}
            <ul class="pdf">
              {#each pages as pg, i (pg.page)}
                <li><button type="button" class="pagebtn" onclick={(e) => lightbox?.open(i, e.currentTarget)}><img src={pg.src} alt="Report page {pg.page}. Open it large." loading="lazy" /></button></li>
              {/each}
            </ul>
          {:else}
            <p class="muted">The branded PDF renders when the scanner connects.</p>
          {/if}
        </section>
      {/if}
    </div>

    <aside class="side">
      {#if row?.scan_status === "done" && audit}
        {@const a = audit}
        <section class="card" aria-labelledby="mail-h">
          <div class="card-head">
            <h2 id="mail-h">Send the report</h2>
            {#if a.delivery === "sent"}<span class="tag good"><Icon name="check" size={12} /> Sent {a.sent_at ? shortDate(a.sent_at) : ""}</span>
            {:else if a.delivery === "sending"}<span class="tag">Sending</span>
            {:else if a.delivery === "failed"}<span class="tag bad">Send failed</span>{/if}
          </div>
          {#if a.delivery === "failed" && a.send_error}<p class="callout bad">{a.send_error}</p>{/if}
          {#if a.delivery !== "sent"}
            {#if live}<p class="mode">Live mode. Send emails the report to the business.</p>
            {:else}<p class="mode">Preview mode. Send goes to henry@cyberx.la only. <a href="#/prospects/settings">Audit settings</a></p>{/if}
          {/if}
          <div class="mailform">
            <label for="au-to">To</label>
            <input id="au-to" class="input" type="text" inputmode="email" autocomplete="off" bind:this={toField} bind:value={recips} oninput={() => (touched = true)} disabled={locked} placeholder="owner@example.com" />
            <label for="au-subj">Subject</label>
            <input id="au-subj" class="input" bind:value={subject} oninput={() => (touched = true)} disabled={locked} maxlength="300" />
            <label for="au-body">Message</label>
            <textarea id="au-body" class="input" bind:value={body} oninput={() => (touched = true)} disabled={locked} maxlength="20000" rows="9"></textarea>
          </div>
          {#if !locked}
            <div class="mailacts">
              {#if touched && differs}<button class="btn ghost sm" disabled={busy} onclick={saveEmail}>Save draft</button>{/if}
              <button class="btn sm" disabled={busy} onclick={() => auditAct("copy", "A copy is on its way to henry@cyberx.la.", "Couldn't send the copy.")}>Send me a copy</button>
              <button class="btn primary sm" disabled={busy} onclick={send}><Icon name="send" size={14} /> {live ? "Send report" : "Send preview"}</button>
            </div>
          {/if}
        </section>
      {/if}

      <Timeline {notes} {activity} {describe} onadd={addNote} ondelete={deleteNote} bind:draft placeholder="Outreach notes, replies, next steps" />

      <section class="card">
        <div class="card-head"><h2>Details</h2><button class="btn ghost sm" onclick={openEdit}><Icon name="edit" size={14} /> Edit</button></div>
        <dl class="factlist">
          <div><dt>Website</dt><dd class:unset={!p.website}>{#if p.website}<a href={p.website} target="_blank" rel="noopener noreferrer">{p.domain ?? p.website}</a>{:else}Not set{/if}</dd></div>
          <div><dt>Contact</dt><dd class:unset={!p.contact_name}>{p.contact_name || "Not set"}</dd></div>
          <div><dt>Email</dt><dd class:unset={!p.email}>{#if p.email}<a href="mailto:{p.email}">{p.email}</a>{:else}Not set{/if}</dd></div>
          <div><dt>Phone</dt><dd class:unset={!p.phone}>{#if p.phone}<a href={tel(p.phone)}>{phone(p.phone)}</a>{:else}Not set{/if}</dd></div>
          <div><dt>Location</dt><dd class:unset={!p.city && !p.region}>{[p.city, p.region].filter(Boolean).join(", ") || "Not set"}</dd></div>
          <div><dt>Industry</dt><dd class:unset={!p.industry}>{p.industry || "Not set"}</dd></div>
          <div><dt>Came from</dt><dd>{SOURCE[p.source] ?? STATUS_LABEL[p.source] ?? p.source}</dd></div>
          <div><dt>Added</dt><dd>{shortDate(p.created_at)}</dd></div>
          {#if p.lead_id}<div><dt>Lead</dt><dd><a href="#/leads/{p.lead_id}">Open the lead</a></dd></div>{/if}
        </dl>
      </section>

      <section class="card">
        <div class="card-head">
          <h2>Active audit permission{#if liveAuth}<span class="tag good">On file</span>{/if}</h2>
          <button class="btn ghost sm" onclick={openAuth}>Record</button>
        </div>
        <p class="muted small">A scan only reads what is public and needs no permission. An active audit probes the site, so it stays locked until a current signed authorization for this domain is on file.</p>
        {#if auths.length}
          <ul class="authlist">
            {#each auths as a (a.id)}
              <li class:dead={!authLive(a)}>
                <div class="auth-main">
                  <strong>{a.authorized_by_name}{#if a.authorized_by_title}<span class="muted">, {a.authorized_by_title}</span>{/if}</strong>
                  <span class="muted small">{a.domain} · {AUTH_METHOD_LABEL[a.method]}</span>
                  <span class="muted small">{shortDate(a.signed_on)} to {shortDate(a.expires_on)}</span>
                </div>
                <div class="auth-side">
                  {#if a.revoked_at}<span class="tag bad">Revoked</span>
                  {:else if authLive(a)}<span class="tag good">Live</span>
                  {:else}<span class="tag">Expired</span>{/if}
                  <button class="linkbtn" onclick={() => revokeAuth(a)}>{a.revoked_at ? "Reinstate" : "Revoke"}</button>
                </div>
              </li>
            {/each}
          </ul>
        {/if}
      </section>
    </aside>
  </div>
{/if}

<Modal open={editing} title="Edit prospect" onclose={() => (editing = false)}>
  <form class="stack" onsubmit={saveEdit}>
    <Field id="e-name" label="Business name" required>{#snippet children(a)}<input {...a} class="input" bind:value={eForm.business_name} maxlength="200" required />{/snippet}</Field>
    <Field id="e-web" label="Website" hint="This is what gets scanned. The domain is read from it.">{#snippet children(a)}<input {...a} class="input" bind:value={eForm.website} placeholder="example.com" maxlength="300" autocomplete="off" />{/snippet}</Field>
    <div class="two">
      <Field id="e-contact" label="Contact name">{#snippet children(a)}<input {...a} class="input" bind:value={eForm.contact_name} maxlength="160" autocomplete="off" />{/snippet}</Field>
      <Field id="e-email" label="Email" hint="Where the report is sent">{#snippet children(a)}<input {...a} class="input" type="email" bind:value={eForm.email} maxlength="254" autocomplete="off" />{/snippet}</Field>
    </div>
    <div class="two">
      <Field id="e-phone" label="Phone">{#snippet children(a)}<input {...a} class="input" type="tel" bind:value={eForm.phone} maxlength="40" autocomplete="off" />{/snippet}</Field>
      <Field id="e-industry" label="Industry">{#snippet children(a)}<input {...a} class="input" bind:value={eForm.industry} maxlength="120" />{/snippet}</Field>
    </div>
    <div class="two">
      <Field id="e-city" label="City">{#snippet children(a)}<input {...a} class="input" bind:value={eForm.city} maxlength="120" />{/snippet}</Field>
      <Field id="e-region" label="State or region">{#snippet children(a)}<input {...a} class="input" bind:value={eForm.region} maxlength="120" />{/snippet}</Field>
    </div>
    <div class="actions"><button type="button" class="btn ghost" onclick={() => (editing = false)}>Cancel</button><button class="btn primary" disabled={saving || !eForm.business_name.trim()}>{saving ? "Saving…" : "Save"}</button></div>
  </form>
</Modal>

<Modal open={authoring} title="Record permission for an active audit" onclose={() => (authoring = false)}>
  <form class="stack" onsubmit={saveAuth}>
    <p class="muted small">Only record this when the business has given you written permission to actively test the named domain. It's your paper trail and it unlocks active audits.</p>
    <Field id="a-domain" label="Domain" required hint="Covers this domain and its subdomains">{#snippet children(a)}<input {...a} class="input" bind:value={aForm.domain} placeholder="example.com" required />{/snippet}</Field>
    <Field id="a-scope" label="Scope">{#snippet children(a)}<input {...a} class="input" bind:value={aForm.scope} maxlength="1000" />{/snippet}</Field>
    <div class="two">
      <Field id="a-name" label="Authorized by" required>{#snippet children(a)}<input {...a} class="input" bind:value={aForm.authorized_by_name} maxlength="160" required />{/snippet}</Field>
      <Field id="a-title" label="Title">{#snippet children(a)}<input {...a} class="input" bind:value={aForm.authorized_by_title} maxlength="160" />{/snippet}</Field>
    </div>
    <Field id="a-email" label="Their email" required>{#snippet children(a)}<input {...a} class="input" type="email" bind:value={aForm.authorized_by_email} maxlength="254" required />{/snippet}</Field>
    <div class="two">
      <Field id="a-method" label="How">{#snippet children(a)}<select {...a} class="input" bind:value={aForm.method}>{#each AUTH_METHODS as m (m)}<option value={m}>{AUTH_METHOD_LABEL[m]}</option>{/each}</select>{/snippet}</Field>
      <Field id="a-evidence" label="Reference" hint="File name, contract id, email subject">{#snippet children(a)}<input {...a} class="input" bind:value={aForm.evidence} maxlength="2000" />{/snippet}</Field>
    </div>
    <div class="two">
      <Field id="a-signed" label="Signed on" required>{#snippet children(a)}<input {...a} class="input" type="date" bind:value={aForm.signed_on} required />{/snippet}</Field>
      <Field id="a-expires" label="Expires on" required>{#snippet children(a)}<input {...a} class="input" type="date" bind:value={aForm.expires_on} required />{/snippet}</Field>
    </div>
    <div class="actions"><button type="button" class="btn ghost" onclick={() => (authoring = false)}>Cancel</button><button class="btn primary" disabled={saving}>{saving ? "Saving…" : "Record authorization"}</button></div>
  </form>
</Modal>

{#if prospect && pages.length}<PageLightbox bind:this={lightbox} {pages} title={`${prospect.business_name}, audit report`} />{/if}
<Confirm bind:this={confirm} />

<style>
  .waiting { display: inline-flex; align-items: center; gap: 8px; height: var(--control-md); padding: 0 12px; font-size: var(--fs-md); color: var(--text-2); }
  .stage { display: flex; align-items: center; gap: 16px; padding: 14px 16px 10px; margin-bottom: 16px; }
  .stage :global(.track) { flex: 1; min-width: 0; }
  .stageside { flex: none; }
  .stageside:empty { display: none; }
  .auditacts { display: flex; align-items: center; gap: 8px; min-width: 0; }
  .auditacts select { max-width: 240px; }
  .blank { display: flex; align-items: center; justify-content: space-between; gap: 12px 20px; flex-wrap: wrap; }
  .blank p { display: flex; align-items: center; gap: 10px; flex: 1 1 260px; min-width: 0; }
  .result { display: flex; align-items: center; gap: 16px; }
  .result-txt { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 4px; }
  .result-txt strong { font-weight: 600; font-size: var(--fs-lg); letter-spacing: -0.01em; }
  .result-txt span { font-size: var(--fs-sm); }
  .scanfacts { display: flex; flex-wrap: wrap; gap: 12px 28px; margin-top: 16px; padding-top: 14px; border-top: 1px solid var(--line); }
  .scanfacts div { min-width: 0; }
  .scanfacts dt { font-size: var(--fs-xs); color: var(--muted); }
  .scanfacts dd { font-size: var(--fs-sm); color: var(--text); overflow-wrap: anywhere; margin-top: 2px; }
  .small { font-size: var(--fs-xs); }
  .pdf { list-style: none; display: grid; grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); gap: 12px; }
  .pagebtn { display: block; width: 100%; padding: 0; border: 1px solid var(--line-2); border-radius: var(--radius-sm); overflow: hidden; background: #fff; cursor: zoom-in; transition: border-color 0.15s var(--ease); }
  .pagebtn:hover { border-color: var(--text-2); }
  .pagebtn img { display: block; width: 100%; height: auto; }
  .mode { font-size: var(--fs-sm); color: var(--text-2); padding: 8px 10px; margin-bottom: 12px; border: 1px solid var(--line-2); border-radius: var(--radius-sm); background: var(--surface-2); }
  .mailform { display: flex; flex-direction: column; }
  .mailform label { font-size: var(--fs-xs); font-weight: 500; color: var(--text-2); margin: 10px 0 4px; }
  .mailform label:first-child { margin-top: 0; }
  .mailform textarea { resize: vertical; min-height: 140px; }
  .mailacts { display: flex; gap: 8px; margin-top: 12px; justify-content: flex-end; flex-wrap: wrap; }
  .authlist { list-style: none; margin-top: 10px; }
  .authlist li { display: flex; justify-content: space-between; gap: 12px; align-items: flex-start; padding: 10px 0; border-top: 1px solid var(--line); }
  .authlist li.dead .auth-main { opacity: 0.65; }
  .auth-main { display: flex; flex-direction: column; gap: 2px; min-width: 0; font-size: var(--fs-sm); }
  .auth-side { display: flex; flex-direction: column; align-items: flex-end; gap: 6px; flex: none; }
  .card-head h2 .tag { margin-left: 8px; vertical-align: 2px; }
  .stack { display: flex; flex-direction: column; gap: 14px; }
  .two { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
  .actions { display: flex; justify-content: flex-end; gap: 8px; margin-top: 4px; }
  @media (max-width: 640px) {
    .two { grid-template-columns: 1fr; }
    .result { align-items: flex-start; }
    .auditacts select { max-width: 170px; }
  }
</style>
