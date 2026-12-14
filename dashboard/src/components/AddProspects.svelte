<script lang="ts" module>
  export type IntakeTab = "scan" | "find" | "hand" | "csv";
</script>

<script lang="ts">
  // Every way a prospect gets on the list, in one dialog: scan a website,
  // search a business directory, type one in, or import a spreadsheet.
  import db from "$db";
  import Modal from "./Modal.svelte";
  import Field from "./Field.svelte";
  import GradePill from "./GradePill.svelte";
  import { messageOf, toast } from "../lib/toast.svelte.ts";
  import type { DiscoverParams, Prospect, ProspectInput, QuickScanResult } from "../lib/types.ts";

  let { tab = $bindable(null), url = "", prospects, onchanged }: {
    /** Which way is showing; null closes the dialog. */
    tab: IntakeTab | null;
    /** A website to scan straight away when the dialog opens on Scan. */
    url?: string;
    /** The current list, to skip businesses already on it. */
    prospects: Prospect[];
    onchanged?: () => void;
  } = $props();

  const TABS: { key: IntakeTab; label: string }[] = [
    { key: "scan", label: "Scan a website" },
    { key: "find", label: "Find businesses" },
    { key: "hand", label: "Add by hand" },
    { key: "csv", label: "Import CSV" },
  ];
  const close = () => (tab = null);
  const openProspect = (id: string) => (location.hash = `#/prospects/${id}`);

  // --- Scan one website now, then choose to keep it ---
  let qUrl = $state("");
  let qRunning = $state(false);
  let qResult = $state<QuickScanResult | null>(null);
  let qSaving = $state(false);
  const qProblems = $derived((qResult?.findings ?? []).filter((f) => !f.passed && f.severity !== "info"));
  const qKnown = $derived(qResult ? prospects.find((p) => p.domain === qResult!.domain) ?? null : null);

  // Opening on Scan with a website already typed (from the command bar) starts the scan.
  let was: IntakeTab | null = null;
  $effect(() => {
    const now = tab;
    if (now && !was) {
      qResult = null; qUrl = now === "scan" ? url : "";
      if (now === "scan" && url) runScan();
    }
    was = now;
  });

  async function runScan(e?: SubmitEvent) {
    e?.preventDefault();
    const u = qUrl.trim();
    if (!u || qRunning) return;
    qRunning = true;
    qResult = null;
    try {
      qResult = await db.quickScan(u);
    } catch (err) {
      toast.error(messageOf(err, "Couldn't run the scan."));
    } finally {
      qRunning = false;
    }
  }
  async function saveScan() {
    if (!qResult || qSaving) return;
    qSaving = true;
    const r = qResult;
    try {
      const id = await db.createProspect({
        business_name: r.domain, website: r.target, domain: r.domain, contact_name: null, email: null,
        phone: null, city: null, region: null, industry: null, source: "manual", source_ref: null, notes: null,
      });
      if (r.reachable && r.grade) {
        // Keep the scan that just ran as this prospect's audit, then build its PDF. No second scan.
        const auditId = await db.saveQuickAudit(id, r);
        try { await db.auditAction(auditId, "rebuild"); } catch { /* the findings are saved; the PDF can be built later */ }
        toast.success("Saved with its audit. The report PDF is being built.");
      } else {
        // The quick scan couldn't reach the site, so the full scanner tries.
        try { if (await db.scanProspects([id], true)) await db.scanQueue(); } catch { /* saved regardless */ }
        toast.success("Saved. The quick scan couldn't reach the site, so a full scan is running.");
      }
      close();
      onchanged?.();
      openProspect(id);
    } catch (err) {
      toast.error(messageOf(err, "Couldn't save it to your prospects."));
    } finally {
      qSaving = false;
    }
  }

  // --- Find businesses (Yelp or Google Places) ---
  let dBusy = $state(false);
  let autoScan = $state(true);
  let dForm = $state<DiscoverParams>({ term: "", location: "", limit: 10, source: "yelp" });
  async function runDiscover(e: SubmitEvent) {
    e.preventDefault();
    if (!dForm.term.trim() || !dForm.location.trim() || dBusy) return;
    dBusy = true;
    try {
      const { found, added } = await db.discoverProspects({ ...dForm, term: dForm.term.trim(), location: dForm.location.trim() });
      close();
      onchanged?.();
      // Scanning the new finds is a bonus: a hiccup there never turns the search into an error.
      let scanMsg = "";
      if (added > 0 && autoScan) {
        try {
          const n = await db.scanProspects(null, false);
          if (n > 0) { await db.scanQueue(); scanMsg = ` Scanning ${n} now.`; }
        } catch {
          scanMsg = " You can scan them from the list.";
        }
        onchanged?.();
      }
      toast.success(added
        ? `Added ${added} new ${added === 1 ? "business" : "businesses"} (${found} found).${scanMsg}`
        : `No new businesses (all ${found} were already on your list).`);
    } catch (err) {
      toast.error(messageOf(err, "Couldn't search the directory."));
    } finally {
      dBusy = false;
    }
  }

  // --- Add one by hand ---
  let saving = $state(false);
  const blank = () => ({ business_name: "", website: "", email: "", contact_name: "", phone: "", city: "", industry: "" });
  let form = $state(blank());
  async function addByHand(e: SubmitEvent) {
    e.preventDefault();
    if (!form.business_name.trim() || saving) return;
    saving = true;
    try {
      const input: ProspectInput = {
        business_name: form.business_name.trim(), website: form.website.trim() || null, domain: null,
        contact_name: form.contact_name.trim() || null, email: form.email.trim() || null, phone: form.phone.trim() || null,
        city: form.city.trim() || null, region: null, industry: form.industry.trim() || null, source: "manual", source_ref: null, notes: null,
      };
      const id = await db.createProspect(input);
      // A website is all a scan needs, so it starts right away.
      let scanning = false;
      if (input.website) { try { if (await db.scanProspects([id], false)) { await db.scanQueue(); scanning = true; } } catch { /* added regardless */ } }
      form = blank();
      close();
      onchanged?.();
      toast.success(scanning ? "Prospect added. Its scan is running." : "Prospect added.");
      openProspect(id);
    } catch (err) {
      toast.error(messageOf(err, "Couldn't add the prospect."));
    } finally {
      saving = false;
    }
  }

  // --- Import a CSV ---
  let fileInput = $state<HTMLInputElement | null>(null);
  let importing = $state(false);
  async function importCsv(e: Event) {
    const file = (e.target as HTMLInputElement).files?.[0];
    if (fileInput) fileInput.value = "";
    if (!file) return;
    importing = true;
    try {
      const rowsIn = parseCsv(await file.text());
      if (!rowsIn.length) { toast.error("That file had no rows to read. It needs a header row with at least business_name."); return; }
      const have = new Set(prospects.map((p) => p.domain).filter(Boolean));
      const toAdd: ProspectInput[] = [];
      let skipped = 0;
      for (const r of rowsIn) {
        const website = r.website ? (/^https?:\/\//i.test(r.website) ? r.website : `https://${r.website}`) : "";
        let domain: string | null = null;
        if (website) { try { domain = new URL(website).hostname.replace(/^www\./, "").toLowerCase(); } catch { domain = null; } }
        if (domain && have.has(domain)) { skipped++; continue; }
        if (domain) have.add(domain);
        toAdd.push({ business_name: r.business_name ?? "", website: website || null, domain, contact_name: r.contact_name || null, email: r.email || null, phone: r.phone || null, city: r.city || null, region: r.region || null, industry: r.industry || null, source: "csv", source_ref: null, notes: null });
      }
      if (!toAdd.length) { toast.info("Nothing to import", `All ${rowsIn.length} rows were already on your list.`); return; }
      const added = await db.importProspects(toAdd);
      close();
      onchanged?.();
      toast.success(`Imported ${added} ${added === 1 ? "prospect" : "prospects"}${skipped ? `, skipped ${skipped} already on the list` : ""}.`);
    } catch (err) {
      toast.error(messageOf(err, "Couldn't import that file."));
    } finally {
      importing = false;
    }
  }

  /** A small CSV reader: a header row, commas, and optional double quotes. */
  function parseCsv(csvText: string): Record<string, string>[] {
    const rows: string[][] = [];
    let row: string[] = [], cell = "", inQ = false;
    const t = csvText.replace(/\r\n?/g, "\n");
    for (let i = 0; i < t.length; i++) {
      const c = t[i]!;
      if (inQ) {
        if (c === '"') { if (t[i + 1] === '"') { cell += '"'; i++; } else inQ = false; }
        else cell += c;
      } else if (c === '"') inQ = true;
      else if (c === ",") { row.push(cell); cell = ""; }
      else if (c === "\n") { row.push(cell); rows.push(row); row = []; cell = ""; }
      else cell += c;
    }
    if (cell.length || row.length) { row.push(cell); rows.push(row); }
    const header = (rows.shift() ?? []).map((h) => h.trim().toLowerCase().replace(/\s+/g, "_"));
    const alias: Record<string, string> = { name: "business_name", business: "business_name", company: "business_name", url: "website", site: "website", web: "website", state: "region", category: "industry", type: "industry" };
    return rows
      .filter((r) => r.some((c) => c.trim()))
      .map((r) => {
        const o: Record<string, string> = {};
        header.forEach((h, i) => { o[alias[h] ?? h] = (r[i] ?? "").trim(); });
        return o;
      })
      .filter((o) => o.business_name);
  }
</script>

<Modal open={tab !== null} title="Add prospects" onclose={close} persistent={qRunning || dBusy || !!form.business_name.trim()}>
  <div class="seg tabs" role="group" aria-label="How to add">
    {#each TABS as t (t.key)}<button type="button" aria-pressed={tab === t.key} onclick={() => (tab = t.key)}>{t.label}</button>{/each}
  </div>

  {#if tab === "scan"}
    <form class="stack" onsubmit={runScan}>
      <p class="muted hint">Grades one website's public security right now. It only reads what anyone can see, so it needs no permission. Nothing is saved until you say so.</p>
      <div class="go">
        <label class="sr-only" for="ap-url">Website</label>
        <!-- svelte-ignore a11y_autofocus -->
        <input id="ap-url" class="input" bind:value={qUrl} placeholder="example.com" maxlength="300" autocomplete="off" autocapitalize="off" spellcheck="false" autofocus required />
        <button class="btn lg" class:primary={!qResult} disabled={!qUrl.trim() || qRunning}>{qRunning ? "Scanning…" : qResult ? "Scan again" : "Scan"}</button>
      </div>
    </form>
    <div aria-live="polite">
      {#if qRunning}
        <p class="state"><span class="spinner" aria-hidden="true"></span> Checking the site's public security…</p>
      {:else if qResult}
        {@const r = qResult}
        {#if r.reachable && r.grade}
          <div class="result">
            <GradePill grade={r.grade} score={r.score} size="lg" />
            <div class="rtxt">
              <strong>{r.summary}</strong>
              <span class="muted small">{r.domain} · {qProblems.length} {qProblems.length === 1 ? "issue" : "issues"} found</span>
            </div>
          </div>
          {#if qProblems.length}
            <ul class="findings">
              {#each qProblems as f (f.id)}
                <li><span class="dot sev-{f.severity}" aria-hidden="true"></span><span class="ft">{f.title}</span><span class="tag">{f.severity}</span></li>
              {/each}
            </ul>
          {:else}
            <p class="state">No issues found from the outside.</p>
          {/if}
          {#if r.notes.length}<p class="muted small note">{r.notes[0]}</p>{/if}
        {:else}
          <p class="state">{r.notes[0] ?? "Couldn't load the site over HTTPS."}</p>
        {/if}
        <div class="actions">
          {#if qKnown}
            <span class="muted small fill">{qKnown.business_name} is already on your list.</span>
            <a class="btn primary" href="#/prospects/{qKnown.id}" onclick={close}>Open prospect</a>
          {:else}
            <button type="button" class="btn primary" disabled={qSaving} onclick={saveScan}>{qSaving ? "Saving…" : "Save to prospects"}</button>
          {/if}
        </div>
      {/if}
    </div>

  {:else if tab === "find"}
    <form class="stack" onsubmit={runDiscover}>
      <p class="muted hint">Searches a business directory and adds the matches to your list. Ones already on it are skipped.</p>
      <div class="two">
        <Field id="d-term" label="What kind of business" required><input id="d-term" class="input" bind:value={dForm.term} placeholder="dentist, law firm, HVAC" autocomplete="off" required /></Field>
        <Field id="d-loc" label="Where" required><input id="d-loc" class="input" bind:value={dForm.location} placeholder="Pasadena, CA" autocomplete="off" required /></Field>
      </div>
      <div class="two">
        <Field id="d-src" label="Directory"><select id="d-src" class="input" bind:value={dForm.source}><option value="yelp">Yelp</option><option value="google_places">Google Places</option></select></Field>
        <Field id="d-lim" label="How many"><input id="d-lim" class="input" type="number" min="1" max="50" bind:value={dForm.limit} /></Field>
      </div>
      <label class="chk"><input type="checkbox" bind:checked={autoScan} /> <span>Scan each new business right away</span></label>
      <div class="actions">
        <button type="button" class="btn ghost" onclick={close}>Cancel</button>
        <button class="btn primary" disabled={dBusy || !dForm.term.trim() || !dForm.location.trim()}>{dBusy ? "Searching…" : "Find and add"}</button>
      </div>
    </form>

  {:else if tab === "hand"}
    <form class="stack" onsubmit={addByHand}>
      <div class="two">
        <Field id="p-name" label="Business name" required><input id="p-name" class="input" bind:value={form.business_name} maxlength="200" autocomplete="off" required /></Field>
        <Field id="p-web" label="Website" hint="With a website, the scan starts on its own."><input id="p-web" class="input" bind:value={form.website} placeholder="example.com" maxlength="300" autocomplete="off" autocapitalize="off" /></Field>
      </div>
      <div class="two">
        <Field id="p-contact" label="Contact name"><input id="p-contact" class="input" bind:value={form.contact_name} maxlength="160" autocomplete="off" /></Field>
        <Field id="p-email" label="Email" hint="Where the audit is sent"><input id="p-email" class="input" type="email" bind:value={form.email} maxlength="254" autocomplete="off" /></Field>
      </div>
      <div class="three">
        <Field id="p-phone" label="Phone"><input id="p-phone" class="input" type="tel" bind:value={form.phone} maxlength="40" autocomplete="off" /></Field>
        <Field id="p-city" label="City"><input id="p-city" class="input" bind:value={form.city} maxlength="120" autocomplete="off" /></Field>
        <Field id="p-industry" label="Industry"><input id="p-industry" class="input" bind:value={form.industry} maxlength="120" autocomplete="off" /></Field>
      </div>
      <div class="actions">
        <button type="button" class="btn ghost" onclick={close}>Cancel</button>
        <button class="btn primary" disabled={saving || !form.business_name.trim()}>{saving ? "Adding…" : "Add prospect"}</button>
      </div>
    </form>

  {:else if tab === "csv"}
    <div class="stack">
      <p class="muted hint">A spreadsheet saved as CSV, with a header row. Businesses whose website is already on your list are skipped.</p>
      <dl class="colhelp">
        <div><dt>Needed</dt><dd><code>business_name</code> (or name, company)</dd></div>
        <div><dt>Optional</dt><dd><code>website</code>, <code>contact_name</code>, <code>email</code>, <code>phone</code>, <code>city</code>, <code>region</code>, <code>industry</code></dd></div>
      </dl>
      <input bind:this={fileInput} id="ap-file" type="file" accept=".csv,text/csv" class="sr-only" onchange={importCsv} />
      <div class="actions">
        <button type="button" class="btn ghost" onclick={close}>Cancel</button>
        <button type="button" class="btn primary" disabled={importing} onclick={() => fileInput?.click()}>{importing ? "Importing…" : "Choose a CSV file"}</button>
      </div>
    </div>
  {/if}
</Modal>

<style>
  .tabs { align-self: flex-start; max-width: 100%; overflow-x: auto; scrollbar-width: none; }
  .tabs::-webkit-scrollbar { display: none; }
  .tabs button { flex: none; }
  .stack { display: flex; flex-direction: column; gap: 14px; }
  .two { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
  .three { display: grid; grid-template-columns: repeat(3, 1fr); gap: 12px; }
  .hint { font-size: var(--fs-sm); }
  .small { font-size: var(--fs-xs); }
  .go { display: flex; gap: 8px; }
  .go .input { flex: 1; min-width: 0; font-size: var(--fs-lg); }
  .actions { display: flex; justify-content: flex-end; align-items: center; gap: 8px; margin-top: 4px; }
  .fill { flex: 1; }
  .chk { display: flex; align-items: center; gap: 8px; font-size: var(--fs-md); cursor: pointer; }
  .state { display: flex; align-items: center; gap: 10px; padding: 14px 0 4px; color: var(--text-2); font-size: var(--fs-md); }
  .result { display: flex; align-items: center; gap: 14px; padding: 6px 0 10px; }
  .rtxt { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
  .rtxt strong { font-weight: 600; }
  .findings { list-style: none; display: flex; flex-direction: column; max-height: 232px; overflow-y: auto; border: 1px solid var(--line); border-radius: var(--radius-md); }
  .findings li { display: flex; align-items: center; gap: 10px; padding: 8px 12px; font-size: var(--fs-sm); }
  .findings li + li { border-top: 1px solid var(--line); }
  .ft { flex: 1; min-width: 0; }
  .findings .tag { text-transform: capitalize; }
  .note { margin-top: 10px; }
  .dot { width: 8px; height: 8px; border-radius: 50%; flex: none; background: var(--muted); }
  .dot.sev-critical { background: var(--critical); }
  .dot.sev-high { background: #ff8f5a; }
  .dot.sev-medium { background: var(--warning); }
  .dot.sev-low { background: var(--st-contacted); }
  .colhelp { display: flex; flex-direction: column; gap: 8px; padding: 12px 14px; border: 1px solid var(--line); border-radius: var(--radius-md); background: var(--surface-2); font-size: var(--fs-sm); }
  .colhelp div { display: grid; grid-template-columns: 72px minmax(0, 1fr); gap: 10px; }
  .colhelp dt { color: var(--muted); }
  .colhelp dd { color: var(--text-2); overflow-wrap: anywhere; }
  code { font-family: var(--mono); font-size: var(--fs-xs); color: var(--text); }
  @media (max-width: 560px) { .two, .three { grid-template-columns: 1fr; } }
</style>
