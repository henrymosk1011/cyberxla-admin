<script lang="ts">
  // The next step for a record, in plain words, with the buttons that do it.
  // Every record in a pipeline opens with this, so you never have to work out
  // what a stage means or where the button for it lives.
  import type { Snippet } from "svelte";
  import type { Guide, GuideAction } from "../lib/pipeline.ts";

  let { guide, onact, busy = false, children }: {
    guide: Guide;
    /** Runs an action that isn't a link. */
    onact: (a: GuideAction) => void;
    busy?: boolean;
    /** Top right: where the record stands, and a way to move it by hand. */
    children?: Snippet;
  } = $props();

  const uid = $props.id();
</script>

<section class="guide" aria-labelledby="{uid}-t">
  <div class="top">
    <p class="eyebrow">Next step</p>
    {#if children}<div class="stand">{@render children()}</div>{/if}
  </div>
  <h2 id="{uid}-t">{#if guide.working}<span class="spinner" aria-hidden="true"></span>{/if}{guide.title}</h2>
  <p class="say">{guide.say}</p>
  {#if guide.actions.length}
    <div class="acts">
      {#each guide.actions as a (a.label)}
        {#if a.href}
          <a class="btn lg" class:primary={a.kind === "primary"} class:ghost={a.kind === "quiet"} class:quiet={a.kind === "quiet"} href={a.href}>{a.label}</a>
        {:else}
          <button type="button" class="btn lg" class:primary={a.kind === "primary"} class:ghost={a.kind === "quiet"} class:quiet={a.kind === "quiet"} disabled={busy} onclick={() => onact(a)}>{a.label}</button>
        {/if}
      {/each}
    </div>
  {/if}
</section>

<style>
  /* Tinted all round, so it reads as the one thing to act on. No stripe down a side. */
  .guide { padding: 16px 20px 18px; border: 1px solid color-mix(in srgb, var(--lime) 30%, var(--line-2)); border-radius: var(--radius); background: color-mix(in srgb, var(--lime) 4%, var(--surface)); }
  .top { display: flex; align-items: center; justify-content: space-between; gap: 12px; min-height: 28px; margin-bottom: 6px; }
  .eyebrow { color: var(--lime); font-weight: 600; }
  .stand { display: flex; align-items: center; gap: 8px; font-size: var(--fs-xs); color: var(--muted); }
  h2 { display: flex; align-items: center; gap: 10px; font-size: var(--fs-lg); letter-spacing: -0.015em; line-height: 1.3; }
  .say { margin-top: 4px; max-width: 640px; font-size: var(--fs-md); color: var(--text-2); overflow-wrap: anywhere; }
  .acts { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-top: 16px; }
  .quiet { margin-left: auto; }
  @media (max-width: 640px) {
    .acts .btn { flex: 1 1 auto; }
    .quiet { margin-left: 0; }
  }
</style>
