<script lang="ts">
  // An audit's own address (links in emails and older bookmarks point here).
  // An audit lives on its prospect's page, so this finds the prospect and shows
  // that page with this audit selected.
  import db from "$db";
  import LoadState from "../components/LoadState.svelte";
  import ProspectDetail from "./ProspectDetail.svelte";
  import { messageOf } from "../lib/toast.svelte.ts";

  let { id, version, onchanged }: { id: string; version: number; onchanged?: () => void } = $props();

  let prospectId = $state<string | null | undefined>(undefined);
  let loadError = $state("");

  async function load() {
    try {
      const a = await db.audit(id);
      prospectId = a?.prospect_id ?? null;
      loadError = "";
    } catch (e) {
      loadError = messageOf(e, "Check your connection and try again.");
    }
  }
  $effect(() => { void id; prospectId = undefined; load(); });
</script>

{#if prospectId === undefined}
  <LoadState error={loadError} what="this audit" onretry={() => { loadError = ""; load(); }} />
{:else if prospectId === null}
  <a class="back" href="#/prospects">Prospects</a>
  <p class="empty">This audit doesn't exist or was deleted.</p>
{:else}
  <ProspectDetail id={prospectId} {version} {onchanged} auditId={id} />
{/if}
