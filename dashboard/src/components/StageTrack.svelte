<script lang="ts" generics="K extends string">
  // Where a record is on its path, as a row of steps: the ones behind it are
  // ticked, the one it is at is lit. Pressing a step moves the record there.
  import Icon from "./Icon.svelte";

  let { steps, value, onpick, label, disabled = false }: {
    steps: { key: K; label: string }[];
    /** The current step. Anything not in steps (Lost, Not interested) lights none of them. */
    value: string;
    onpick: (k: K) => void;
    /** Names the group, e.g. "Stage". */
    label: string;
    disabled?: boolean;
  } = $props();

  const at = $derived(steps.findIndex((s) => s.key === value));
</script>

<div class="track" role="group" aria-label={label}>
  {#each steps as s, i (s.key)}
    <button type="button" class:done={at > i} class:now={at === i} aria-pressed={at === i} {disabled} onclick={() => { if (at !== i) onpick(s.key); }}>
      <span class="rail" aria-hidden="true"></span>
      <span class="row">
        <span class="mark" aria-hidden="true">{#if at > i}<Icon name="check" size={12} />{:else}{i + 1}{/if}</span>
        <span class="name">{s.label}</span>
        {#if at > i}<span class="sr-only"> (done)</span>{/if}
      </span>
    </button>
  {/each}
</div>

<style>
  .track { display: flex; gap: 4px; }
  button { flex: 1 1 0; min-width: 0; display: flex; flex-direction: column; gap: 8px; padding: 0 0 6px; border: 0; border-radius: var(--radius-sm); background: none; text-align: left; color: var(--muted); }
  button:disabled { cursor: default; }
  .rail { height: 3px; border-radius: 2px; background: var(--surface-3); transition: background 0.2s var(--ease); }
  .done .rail { background: color-mix(in srgb, var(--lime) 45%, var(--surface-3)); }
  .now .rail { background: var(--lime); }
  .row { display: flex; align-items: center; gap: 8px; padding: 0 2px; min-width: 0; }
  .mark { display: grid; place-items: center; flex: none; width: 20px; height: 20px; border: 1px solid var(--line-2); border-radius: 50%; font-size: var(--fs-xs); font-weight: 600; font-variant-numeric: tabular-nums; }
  .name { font-size: var(--fs-sm); font-weight: 500; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .done { color: var(--text-2); }
  .done .mark { border-color: transparent; background: var(--surface-3); color: var(--text); }
  .now { color: var(--text); }
  .now .name { font-weight: 600; }
  .now .mark { border-color: var(--lime); background: var(--lime); color: var(--on-lime); }
  button:not(:disabled):not(.now):hover { color: var(--text); }
  button:not(:disabled):not(.now):hover .rail { background: var(--axis); }
  button:not(:disabled).done:hover .rail { background: color-mix(in srgb, var(--lime) 65%, var(--surface-3)); }
  /* Phones: only the step you are at keeps its name; the rest are numbered marks. */
  @media (max-width: 640px) {
    button:not(.now) { flex: 0 0 34px; }
    button:not(.now) .name { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); }
    @media (pointer: coarse) { button { padding-bottom: 10px; } .mark { width: 24px; height: 24px; } }
  }
</style>
