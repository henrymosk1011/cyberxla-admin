<script lang="ts">
  // Every settings page in the app, as one row of tabs under the Settings title.
  let { current }: { current: "services" | "quote-templates" | "quote-settings" | "audits" | "report-template" | "report-settings" } = $props();
  const tabs = [
    { id: "services", href: "#/services", label: "Services and prices" },
    { id: "quote-templates", href: "#/quotes/templates", label: "Quote templates" },
    { id: "quote-settings", href: "#/quotes/settings", label: "Quote emails" },
    { id: "audits", href: "#/prospects/settings", label: "Prospect audits" },
    { id: "report-template", href: "#/reports/template", label: "Report template" },
    { id: "report-settings", href: "#/reports/settings", label: "Report emails" },
  ] as const;
</script>

<nav class="subnav" aria-label="Settings pages">
  {#each tabs as t (t.id)}<a href={t.href} aria-current={current === t.id ? "page" : undefined}>{t.label}</a>{/each}
</nav>

<style>
  .subnav { display: flex; gap: 4px; margin: -4px 0 20px; border-bottom: 1px solid var(--line); overflow-x: auto; scrollbar-width: none; }
  .subnav::-webkit-scrollbar { display: none; }
  a { flex: none; padding: 10px 14px; margin-bottom: -1px; border-bottom: 2px solid transparent; border-radius: 8px 8px 0 0; font-size: var(--fs-md); font-weight: 600; color: var(--text-2); text-decoration: none; white-space: nowrap; transition: color 0.15s, background 0.15s; }
  a:hover { color: var(--text); background: var(--surface); }
  a:focus-visible { outline-offset: -2px; }
  a[aria-current="page"] { color: var(--text); border-bottom-color: var(--lime); }
</style>
