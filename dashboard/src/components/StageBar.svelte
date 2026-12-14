<script lang="ts" module>
  export type StageTab = {
    key: string;
    label: string;
    /** How many records sit here. Left out, no number shows. */
    count?: number;
    /** A link to this stage. Without it the tab is a button. Either way onpick runs. */
    href?: string;
    /** A way out (Lost, Archived): quieter, at the end of the row. */
    closed?: boolean;
  };
</script>

<script lang="ts">
  // The one row every list in the app is filtered by. On a pipeline (flow) the
  // stages read left to right in the order a record moves through them, with
  // the count waiting at each; on other lists it is a plain row of filters.
  import Icon from "./Icon.svelte";

  let { label, tabs, value, flow = false, onpick }: {
    /** Names the row, e.g. "Lead stages". */
    label: string;
    tabs: StageTab[];
    /** The key of the stage that is showing. */
    value: string;
    /** Draw the arrows of a journey between the open stages. */
    flow?: boolean;
    onpick?: (key: string) => void;
  } = $props();

  const firstClosed = $derived(tabs.findIndex((t) => t.closed));
</script>

<svelte:element this={tabs.some((t) => t.href) ? "nav" : "div"} class="stagebar" role={tabs.some((t) => t.href) ? undefined : "group"} aria-label={label}>
  <ul>
    {#each tabs as t, i (t.key)}
      {#if flow && i > 0 && !t.closed}<li class="sep" aria-hidden="true"><Icon name="right" size={13} /></li>{/if}
      <li class:closed={t.closed} class:pushed={i === firstClosed && i > 0}>
        {#if t.href}
          <a href={t.href} aria-current={value === t.key ? "true" : undefined} onclick={() => onpick?.(t.key)}>
            <span class="l">{t.label}</span>{#if t.count !== undefined}<span class="c num" class:zero={!t.count}>{t.count}</span>{/if}
          </a>
        {:else}
          <button type="button" aria-pressed={value === t.key} onclick={() => onpick?.(t.key)}>
            <span class="l">{t.label}</span>{#if t.count !== undefined}<span class="c num" class:zero={!t.count}>{t.count}</span>{/if}
          </button>
        {/if}
      </li>
    {/each}
  </ul>
</svelte:element>

<style>
  .stagebar { min-width: 0; overflow-x: auto; scrollbar-width: none; }
  .stagebar::-webkit-scrollbar { display: none; }
  ul { list-style: none; display: flex; align-items: center; gap: 2px; min-width: max-content; }
  li { display: flex; flex: none; }
  .sep { color: var(--axis); padding: 0 1px; }
  .pushed { margin-left: auto; padding-left: 16px; }
  a, button { display: inline-flex; align-items: center; gap: 8px; height: 34px; padding: 0 10px 0 12px; border: 0; border-radius: var(--radius-md); background: none; color: var(--text-2); font-size: var(--fs-md); font-weight: 550; text-decoration: none; white-space: nowrap; transition: background 0.12s, color 0.12s; }
  a:hover, button:hover { background: var(--surface-2); color: var(--text); }
  a:focus-visible, button:focus-visible { outline-offset: -2px; }
  .c { min-width: 22px; height: 20px; padding: 0 6px; display: inline-grid; place-items: center; border-radius: var(--radius-pill); background: var(--surface-3); color: var(--text); font-size: var(--fs-xs); font-weight: 600; }
  .c.zero { background: none; color: var(--muted); font-weight: 500; }
  a[aria-current], button[aria-pressed="true"] { background: var(--surface-3); color: var(--text); font-weight: 600; }
  a[aria-current] .c, button[aria-pressed="true"] .c { background: var(--text); color: var(--ink); }
  .closed a, .closed button { font-weight: 500; color: var(--muted); }
  .closed a:hover, .closed button:hover, .closed a[aria-current], .closed button[aria-pressed="true"] { color: var(--text); }
  .closed .c { background: none; color: inherit; min-width: 0; padding: 0; font-weight: 500; }
  .closed a[aria-current] .c, .closed button[aria-pressed="true"] .c { background: none; color: inherit; }
  @media (pointer: coarse) { a, button { height: 40px; } }
</style>
