<script lang="ts">
  // The dialog that adds a lead by hand, or edits who a lead is and how to
  // reach them.
  import db from "$db";
  import Modal from "./Modal.svelte";
  import Field from "./Field.svelte";
  import { messageOf, toast } from "../lib/toast.svelte.ts";
  import type { Lead } from "../lib/types.ts";

  let { open, lead = null, onclose, onsaved }: {
    open: boolean;
    /** The lead being edited; none adds a new one. */
    lead?: Lead | null;
    onclose: () => void;
    /** Called with the lead's id once it is saved. */
    onsaved: (id: string) => void;
  } = $props();

  let form = $state({ name: "", company: "", email: "", phone: "" });
  let saving = $state(false);
  $effect(() => {
    if (open) form = { name: lead?.name ?? "", company: lead?.company ?? "", email: lead?.email ?? "", phone: lead?.phone ?? "" };
  });
  const dirty = $derived(!!(form.name.trim() || form.company.trim() || form.email.trim() || form.phone.trim()));
  const ready = $derived(!!form.name.trim() && /^\S+@\S+\.\S+$/.test(form.email.trim()));

  async function save(e: SubmitEvent) {
    e.preventDefault();
    if (!ready || saving) return;
    saving = true;
    const body = { name: form.name.trim(), company: form.company.trim() || null, email: form.email.trim(), phone: form.phone.trim() || null };
    try {
      const id = lead ? (await db.updateLead(lead.id, body), lead.id) : await db.createLead(body);
      toast.success(lead ? "Saved." : "Lead added.");
      onsaved(id);
    } catch (err) {
      toast.error(messageOf(err, lead ? "Couldn't save the changes." : "Couldn't add the lead."));
    } finally {
      saving = false;
    }
  }
</script>

<Modal {open} title={lead ? "Edit lead" : "New lead"} {onclose} persistent={!lead && dirty}>
  <form class="stack" onsubmit={save}>
    <div class="two">
      <Field id="lf-name" label="Contact name" required>{#snippet children(a)}<input {...a} class="input" bind:value={form.name} maxlength="160" autocomplete="off" required />{/snippet}</Field>
      <Field id="lf-company" label="Company">{#snippet children(a)}<input {...a} class="input" bind:value={form.company} maxlength="200" autocomplete="off" />{/snippet}</Field>
    </div>
    <div class="two">
      <Field id="lf-email" label="Email" required>{#snippet children(a)}<input {...a} class="input" type="email" bind:value={form.email} maxlength="254" autocomplete="off" required />{/snippet}</Field>
      <Field id="lf-phone" label="Phone">{#snippet children(a)}<input {...a} class="input" type="tel" bind:value={form.phone} maxlength="40" autocomplete="off" />{/snippet}</Field>
    </div>
    <div class="actions">
      <button type="button" class="btn ghost" onclick={onclose}>Cancel</button>
      <button class="btn primary" disabled={saving || !ready}>{saving ? "Saving…" : lead ? "Save" : "Add lead"}</button>
    </div>
  </form>
</Modal>

<style>
  .stack { display: flex; flex-direction: column; gap: 14px; }
  .two { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
  .actions { display: flex; justify-content: flex-end; gap: 8px; margin-top: 4px; }
  @media (max-width: 560px) { .two { grid-template-columns: 1fr; } }
</style>
