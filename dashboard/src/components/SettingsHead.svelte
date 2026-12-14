<script lang="ts">
  // The top of a settings page: its name, one line on what it is for, and its
  // tools. On a narrow screen it also carries the way back to the list.
  import type { Snippet } from "svelte";
  import Icon from "./Icon.svelte";
  import { pageHeading } from "../lib/nav.svelte.ts";
  import { settingsLabel, type SettingsId } from "./SettingsShell.svelte";

  let { current, sub = "", children }: { current: SettingsId; sub?: string; children?: Snippet } = $props();
</script>

<header class="shead">
  <a class="back" href="#/settings"><Icon name="arrow-left" size={14} /> Settings</a>
  <div class="row">
    <div class="titles">
      <h2 use:pageHeading>{settingsLabel(current)}</h2>
      {#if sub}<p class="sub">{sub}</p>{/if}
    </div>
    {#if children}<div class="tools">{@render children()}</div>{/if}
  </div>
</header>

<style>
  .shead { margin-bottom: 20px; }
  .back { display: none; margin-bottom: 8px; }
  .row { display: flex; align-items: flex-end; justify-content: space-between; gap: 12px 20px; flex-wrap: wrap; }
  .titles { min-width: 0; flex: 1 1 320px; }
  h2 { font-size: var(--fs-2xl); letter-spacing: -0.03em; line-height: 1.15; }
  .sub { margin-top: 6px; font-size: var(--fs-md); color: var(--muted); max-width: 680px; }
  .tools { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
  .tools :global(.search) { width: 220px; height: var(--control-md); }
  @media (max-width: 1099px) {
    .back { display: inline-flex; }
  }
  @media (max-width: 640px) {
    h2 { font-size: var(--fs-xl); }
    .tools { width: 100%; }
    .tools :global(.search) { flex: 1 1 100%; width: auto; }
  }
</style>
