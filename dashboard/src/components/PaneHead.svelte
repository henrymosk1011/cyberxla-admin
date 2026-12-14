<script lang="ts">
  // The top of an open record in a workspace: its name, the way back to the
  // list on a narrow screen, the buttons that step to the record above and
  // below it in the list, and the menu of everything else you can do to it.
  import type { Snippet } from "svelte";
  import Icon from "./Icon.svelte";
  import Menu, { type MenuItem } from "./Menu.svelte";
  import { pageHeading } from "../lib/nav.svelte.ts";
  import { neighbors, type ListView } from "../lib/view.svelte.ts";

  let { title, back, view, id, base, noun, items, children, value }: {
    title: string;
    back: { href: string; label: string };
    view: ListView;
    id: string;
    /** "#/leads/": a record's address is this plus its id. */
    base: string;
    /** "lead" or "prospect", for the button names. */
    noun: string;
    items: MenuItem[];
    /** Under the name: how to reach them. */
    children?: Snippet;
    /** Beside the name: the record's headline number. */
    value?: Snippet;
  } = $props();

  const n = $derived(neighbors(view, id));
</script>

<header class="phead">
  <a class="back" href={back.href}><Icon name="arrow-left" size={14} /> {back.label}</a>
  <div class="row">
    <div class="titles">
      <h2 use:pageHeading>{title}</h2>
      {#if children}{@render children()}{/if}
    </div>
    {#if value}<div class="value">{@render value()}</div>{/if}
    <div class="tools">
      {#if n.of > 1}
        <div class="pager" role="group" aria-label="Step through the list">
          {#if n.prev}<a class="iconbtn" href={base + n.prev} aria-label="Previous {noun}"><Icon name="up" size={16} /></a>
          {:else}<span class="iconbtn off" aria-hidden="true"><Icon name="up" size={16} /></span>{/if}
          <span class="at num">{n.at} of {n.of}</span>
          {#if n.next}<a class="iconbtn" href={base + n.next} aria-label="Next {noun}"><Icon name="down" size={16} /></a>
          {:else}<span class="iconbtn off" aria-hidden="true"><Icon name="down" size={16} /></span>{/if}
        </div>
      {/if}
      <Menu label="More actions for this {noun}" {items} />
    </div>
  </div>
</header>

<style>
  .back { display: none; margin-bottom: 8px; }
  .row { display: flex; align-items: flex-start; gap: 12px 20px; }
  .titles { flex: 1; min-width: 0; }
  h2 { font-size: var(--fs-2xl); letter-spacing: -0.03em; line-height: 1.15; overflow-wrap: anywhere; }
  .value { flex: none; text-align: right; }
  .tools { flex: none; display: flex; align-items: center; gap: 6px; }
  .pager { display: flex; align-items: center; gap: 2px; padding: 1px; border: 1px solid var(--line-2); border-radius: var(--radius-md); }
  .at { padding: 0 4px; font-size: var(--fs-xs); color: var(--muted); white-space: nowrap; }
  .off { opacity: 0.3; }
  @media (max-width: 1099px) {
    .back { display: inline-flex; }
  }
  @media (max-width: 640px) {
    h2 { font-size: var(--fs-xl); }
    .row { flex-wrap: wrap; }
    .titles { flex: 1 1 100%; order: 2; }
    .value { order: 3; text-align: left; }
    .tools { order: 1; margin-left: auto; margin-top: -34px; }
    .at { display: none; }
  }
</style>
