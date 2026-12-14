<script lang="ts" module>
  export type SettingsId = "services" | "quote-templates" | "quote-settings" | "audits" | "report-template" | "report-settings";
  /** Every settings page, grouped the way the menu groups the work. */
  export const SETTINGS: { group: string; items: { id: SettingsId; href: string; label: string; say: string }[] }[] = [
    { group: "Sales", items: [
      { id: "services", href: "#/services", label: "Services and prices", say: "What you sell and what it costs, on the website and in quotes." },
      { id: "quote-templates", href: "#/quotes/templates", label: "Quote templates", say: "Starting points for new quotes." },
      { id: "quote-settings", href: "#/quotes/settings", label: "Quote emails", say: "Who quotes come from, and when follow ups go out." },
      { id: "audits", href: "#/prospects/settings", label: "Prospect audits", say: "Preview or live, what the scanner may run, and the outreach email." },
    ] },
    { group: "Clients", items: [
      { id: "report-template", href: "#/reports/template", label: "Report template", say: "The wording every new patch report starts from." },
      { id: "report-settings", href: "#/reports/settings", label: "Report emails", say: "Preview or live, and when reports are made and sent." },
    ] },
  ];
  export const settingsLabel = (id: SettingsId) => SETTINGS.flatMap((g) => g.items).find((i) => i.id === id)!.label;
</script>

<script lang="ts">
  // Settings works like every other section: the list of things on the left,
  // the one you picked on the right. On a narrow screen it is the list first,
  // then the page with a way back.
  import type { Snippet } from "svelte";
  import { arrival } from "../lib/nav.svelte.ts";

  let { current, children }: {
    /** The page that is open, or null on the bare Settings address. */
    current: SettingsId | null;
    children: Snippet;
  } = $props();

  let wide = $state(matchMedia("(min-width: 1100px)").matches);
  $effect(() => {
    const mq = matchMedia("(min-width: 1100px)");
    const on = () => (wide = mq.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  });
  // With room for both, the first page is open from the start.
  const shown = $derived(current ?? (wide ? "services" : null));

  function heading(el: HTMLElement) {
    el.tabIndex = -1;
    if (!current && arrival.pending) { arrival.pending = false; el.focus({ preventScroll: true }); }
  }
</script>

<div class="ws" class:has-record={!!current}>
  <header class="ws-head">
    <div class="ws-titles">
      <h1 use:heading>Settings</h1>
      <p class="sub">Set up once. It applies everywhere.</p>
    </div>
  </header>
  <div class="ws-body">
    <nav class="ws-list" aria-label="Settings pages">
      {#each SETTINGS as g (g.group)}
        <p class="grp" id="set-{g.group}">{g.group}</p>
        <ul class="ws-rows" aria-labelledby="set-{g.group}">
          {#each g.items as i (i.id)}
            <li class="ws-row"><a href={i.href} aria-current={shown === i.id ? "page" : undefined}>
              <span class="nm">{i.label}</span>
              <span class="sb">{i.say}</span>
            </a></li>
          {/each}
        </ul>
      {/each}
    </nav>
    <section class="ws-pane" aria-label={shown ? settingsLabel(shown) : "Settings page"}>
      {#if shown}<div class="spane">{@render children()}</div>{/if}
    </section>
  </div>
</div>

<style>
  .ws-head { border-bottom: 1px solid var(--line); }
  .grp { padding: 16px 16px 6px; font-size: var(--fs-xs); font-weight: 600; color: var(--muted); }
  .ws-row a { padding-block: 12px; }
  .ws-row .sb { white-space: normal; line-height: 1.4; margin-top: 2px; }
  .spane { width: 100%; max-width: 1040px; margin-inline: auto; padding: 20px 24px 72px; }
  @media (max-width: 640px) {
    .spane { padding: 14px 16px 64px; }
  }
</style>
