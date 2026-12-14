<script lang="ts">
  // The line above a record's title: the way back to its list and, when the
  // record was opened from that list, buttons to the one before and after it.
  import Icon from "./Icon.svelte";
  import { neighbors, type ListView } from "../lib/view.svelte.ts";

  let { back, view, id, base, noun }: {
    back: { href: string; label: string };
    view: ListView;
    id: string;
    /** What a record's address starts with, e.g. "#/leads/". */
    base: string;
    /** "lead" or "prospect", for the button names. */
    noun: string;
  } = $props();

  const nb = $derived(neighbors(view, id));
</script>

<div class="recnav">
  <a class="back" href={back.href}><Icon name="arrow-left" size={14} /> {back.label}</a>
  {#if nb.of > 1}
    <nav class="pager" aria-label="{noun} {nb.at} of {nb.of} in the list">
      <span class="muted num" aria-hidden="true">{nb.at} of {nb.of}</span>
      {#if nb.prev}<a class="iconbtn" href="{base}{nb.prev}" aria-label="Previous {noun}" title="Previous {noun}"><Icon name="left" /></a>
      {:else}<span class="iconbtn off" aria-hidden="true"><Icon name="left" /></span>{/if}
      {#if nb.next}<a class="iconbtn" href="{base}{nb.next}" aria-label="Next {noun}" title="Next {noun}"><Icon name="right" /></a>
      {:else}<span class="iconbtn off" aria-hidden="true"><Icon name="right" /></span>{/if}
    </nav>
  {/if}
</div>

<style>
  .recnav { display: flex; align-items: center; justify-content: space-between; gap: 12px; min-height: 28px; margin-bottom: 10px; }
  .back { margin-bottom: 0; }
  .pager { display: flex; align-items: center; gap: 2px; font-size: var(--fs-xs); }
  .pager .muted { margin-right: 6px; }
  .iconbtn { border: 1px solid var(--line-2); color: var(--text-2); }
  .off { opacity: 0.35; }
  .off:hover { background: none; color: var(--text-2); }
</style>
