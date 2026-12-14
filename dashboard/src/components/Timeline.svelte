<script lang="ts">
  // One timeline for a record: your notes and what happened, newest first, with
  // the box for a new note on top. Notes stand out; the automatic entries are
  // quieter lines between them.
  import Icon from "./Icon.svelte";
  import { dateTime } from "../lib/format.ts";
  import type { AuditEntry } from "../lib/types.ts";

  type NoteLike = { id: string; created_at: string; body: string };

  let { notes, activity, describe, onadd, ondelete, ontoggle, draft = $bindable(""), placeholder = "Write a note" }: {
    notes: NoteLike[];
    activity: AuditEntry[];
    /** An activity entry in words; null leaves it off the timeline. */
    describe: (a: AuditEntry) => string | null;
    /** Save a note. Throwing keeps the text in the box. */
    onadd: (body: string) => Promise<void>;
    ondelete: (n: NoteLike) => void;
    /** Remove an activity entry from the timeline, or put it back. Without it, entries can't be removed. */
    ontoggle?: (a: AuditEntry) => void;
    /** The text being typed, so the page can warn before it is lost. */
    draft?: string;
    placeholder?: string;
  } = $props();

  const uid = $props.id();
  let only = $state<"all" | "notes">("all");
  let showHidden = $state(false);
  let showAll = $state(false);
  let saving = $state(false);
  const FIRST = 12;

  type Row = { key: string; at: string; note?: NoteLike; entry?: AuditEntry; text: string };
  const rows = $derived.by(() => {
    const out: Row[] = notes.map((n) => ({ key: `n${n.id}`, at: n.created_at, note: n, text: n.body }));
    if (only === "all") {
      for (const a of activity) {
        // A note is already on the timeline as itself.
        if (a.table_name === "lead_notes" || a.table_name === "prospect_notes") continue;
        if (a.hidden && !showHidden) continue;
        const text = describe(a);
        if (text !== null) out.push({ key: `a${a.id}`, at: a.at, entry: a, text });
      }
    }
    return out.sort((x, y) => y.at.localeCompare(x.at));
  });
  const hiddenCount = $derived(activity.filter((a) => a.hidden && a.table_name !== "lead_notes" && a.table_name !== "prospect_notes" && describe(a) !== null).length);
  const shown = $derived(showAll ? rows : rows.slice(0, FIRST));

  async function add(e?: SubmitEvent) {
    e?.preventDefault();
    const body = draft.trim();
    if (!body || saving) return;
    saving = true;
    try {
      await onadd(body);
      draft = "";
    } catch { /* the page says what went wrong; the text stays */ }
    saving = false;
  }
</script>

<section class="card">
  <div class="card-head">
    <h2>Timeline</h2>
    <div class="seg" role="group" aria-label="Show">
      <button aria-pressed={only === "all"} onclick={() => (only = "all")}>Everything</button>
      <button aria-pressed={only === "notes"} onclick={() => (only = "notes")}>Notes <span class="c">{notes.length}</span></button>
    </div>
  </div>

  <form onsubmit={add}>
    <label class="sr-only" for="{uid}-note">New note</label>
    <textarea id="{uid}-note" class="input" rows="2" maxlength="10000" {placeholder} bind:value={draft}
      onkeydown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); add(); } }}></textarea>
    {#if draft.trim()}
      <div class="send"><span class="muted hint"><span class="kbd">Ctrl</span> <span class="kbd">↵</span> saves</span><button class="btn primary sm" disabled={saving}>{saving ? "Saving…" : "Add note"}</button></div>
    {/if}
  </form>

  <ol class="tl">
    {#each shown as r (r.key)}
      {#if r.note}
        {@const n = r.note}
        <li class="note">
          <span class="ic" aria-hidden="true"><Icon name="note" size={13} /></span>
          <div class="body">
            <p class="text">{n.body}</p>
            <span class="when">{dateTime(n.created_at)}</span>
          </div>
          <button class="iconbtn danger" title="Delete note" aria-label="Delete the note from {dateTime(n.created_at)}" onclick={() => ondelete(n)}><Icon name="close" /></button>
        </li>
      {:else if r.entry}
        {@const a = r.entry}
        <li class="entry" class:removed={a.hidden}>
          <span class="dot" aria-hidden="true"></span>
          <div class="body"><p>{r.text}</p><span class="when">{dateTime(a.at)}{a.hidden ? " · removed" : ""}</span></div>
          {#if ontoggle}
            <button class="iconbtn" title={a.hidden ? "Put back on the timeline" : "Remove from timeline"} aria-label={a.hidden ? "Restore this entry" : "Remove this entry from the timeline"} onclick={() => ontoggle(a)}><Icon name={a.hidden ? "undo" : "close"} /></button>
          {/if}
        </li>
      {/if}
    {:else}
      <li class="none">{only === "notes" ? "No notes yet." : "Nothing here yet."}</li>
    {/each}
  </ol>

  {#if rows.length > FIRST || hiddenCount}
    <div class="more">
      {#if rows.length > FIRST}<button class="btn ghost sm" onclick={() => (showAll = !showAll)}>{showAll ? "Show less" : `Show all ${rows.length}`}</button>{/if}
      {#if hiddenCount && only === "all"}<button class="btn ghost sm" onclick={() => (showHidden = !showHidden)}>{showHidden ? "Hide" : "Show"} removed ({hiddenCount})</button>{/if}
    </div>
  {/if}
</section>

<style>
  form { display: flex; flex-direction: column; gap: 8px; }
  textarea { width: 100%; min-height: 56px; }
  .send { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
  .hint { font-size: var(--fs-xs); }
  .tl { list-style: none; display: flex; flex-direction: column; margin-top: 14px; }
  li { display: flex; gap: 10px; align-items: flex-start; padding: 8px 0; font-size: var(--fs-sm); }
  .body { flex: 1; min-width: 0; }
  .when { font-size: var(--fs-xs); color: var(--muted); }
  .entry p { color: var(--text-2); }
  .dot { width: 7px; height: 7px; margin: 6px 6px 0 7px; border-radius: 50%; background: var(--axis); flex: none; }
  .note { margin: 4px 0; padding: 10px 6px 10px 10px; border: 1px solid var(--line); border-radius: var(--radius-md); background: var(--surface-2); }
  .note .ic { display: grid; place-items: center; width: 20px; height: 20px; flex: none; color: var(--muted); }
  .text { white-space: pre-wrap; overflow-wrap: anywhere; font-size: var(--fs-md); color: var(--text); }
  .none { color: var(--muted); }
  .removed p { color: var(--muted); }
  /* The small buttons show on hover or keyboard focus, and always on touch screens and removed entries. */
  .iconbtn { margin: -4px 0; opacity: 0; }
  li:hover .iconbtn, .iconbtn:focus-visible, .removed .iconbtn { opacity: 1; }
  @media (hover: none) { .iconbtn { opacity: 1; } }
  .more { display: flex; gap: 6px; flex-wrap: wrap; margin-top: 6px; }
</style>
