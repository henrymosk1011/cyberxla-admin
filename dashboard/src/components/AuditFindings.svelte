<script lang="ts">
  // What an audit found, worst first, each with how to fix it. The checks that
  // passed are folded away at the bottom.
  import Icon from "./Icon.svelte";
  import { toast } from "../lib/toast.svelte.ts";
  import { remediationFor } from "../lib/remediation.ts";
  import { FINDING_SEVERITIES, type AuditFinding, type FindingSeverity } from "../lib/types.ts";

  let { findings }: { findings: AuditFinding[] } = $props();

  const SEV_LABEL: Record<FindingSeverity, string> = { critical: "Critical", high: "High", medium: "Medium", low: "Low", info: "Info" };
  const problems = $derived(findings.filter((f) => !f.passed));
  const passed = $derived(findings.filter((f) => f.passed));
  const grouped = $derived(FINDING_SEVERITIES.map((sev) => ({ sev, items: problems.filter((f) => f.severity === sev) })).filter((g) => g.items.length));

  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      toast.success("Copied.");
    } catch {
      toast.error("Couldn't copy it. Select the text and copy it by hand.");
    }
  }
</script>

<section class="card">
  <div class="card-head">
    <h2>Findings</h2>
    {#if problems.length}
      <p class="counts">
        {#each grouped as g (g.sev)}<span class="count"><span class="dot sev-{g.sev}" aria-hidden="true"></span>{g.items.length} {SEV_LABEL[g.sev].toLowerCase()}</span>{/each}
      </p>
    {/if}
  </div>
  {#if problems.length}
    {#each grouped as g (g.sev)}
      <h3 class="sev"><span class="dot sev-{g.sev}" aria-hidden="true"></span>{SEV_LABEL[g.sev]}</h3>
      <ul class="findings">
        {#each g.items as f (f.id)}{@render finding(f)}{/each}
      </ul>
    {/each}
  {:else}
    <p class="empty">No issues found.</p>
  {/if}
  {#if passed.length}
    <details class="passed">
      <summary>{passed.length} {passed.length === 1 ? "check" : "checks"} passed</summary>
      <ul>
        {#each passed as f (f.id)}
          <li><Icon name="check" size={14} /><div><strong>{f.title}</strong>{#if f.detail}<p>{f.detail}</p>{/if}</div></li>
        {/each}
      </ul>
    </details>
  {/if}
</section>

{#snippet finding(f: AuditFinding)}
  {@const fix = remediationFor(f.id)}
  <li class="finding">
    <div class="f-head"><strong>{f.title}</strong><span class="tag">{f.category}</span></div>
    {#if f.detail}<p>{f.detail}</p>{/if}
    {#if fix}
      <details class="fix">
        <summary>How to fix<span class="fixmeta">{fix.effort}</span></summary>
        <div class="fixbody">
          <p class="fixlede">{fix.summary}</p>
          <p class="fixwho"><span class="muted">Who does it:</span> {fix.who}</p>
          <ol class="steps">{#each fix.steps as s, i (i)}<li>{s}</li>{/each}</ol>
          {#if fix.snippet}
            <div class="snip">
              <div class="snip-head"><span class="muted">{fix.snippet.label}</span><button type="button" class="btn sm" onclick={() => copy(fix.snippet!.code)}>Copy</button></div>
              <code class="snip-code">{fix.snippet.code}</code>
            </div>
          {/if}
          {#if fix.providers}
            <div class="provs">
              <span class="provlabel muted">Exact steps for your provider</span>
              {#each fix.providers as pv (pv.name)}
                <details class="prov">
                  <summary>{pv.name}</summary>
                  <ol class="steps">{#each pv.steps as s, i (i)}<li>{s}</li>{/each}</ol>
                </details>
              {/each}
            </div>
          {/if}
          {#if fix.verify}<p class="verify"><Icon name="check" size={13} /> <span>{fix.verify}</span></p>{/if}
          {#if fix.learn}<p class="learnline">{#each fix.learn as l, i (l.url)}{#if i > 0} · {/if}<a href={l.url} target="_blank" rel="noopener noreferrer">{l.label}</a>{/each}</p>{/if}
        </div>
      </details>
    {:else if f.recommendation}
      <p class="rec"><span class="muted">Fix:</span> {f.recommendation}</p>
    {/if}
  </li>
{/snippet}

<style>
  .card-head { flex-wrap: wrap; }
  .counts { display: flex; flex-wrap: wrap; gap: 4px 14px; font-size: var(--fs-sm); color: var(--text-2); }
  .count { display: inline-flex; align-items: center; gap: 6px; white-space: nowrap; }
  .sev { display: flex; align-items: center; gap: 8px; font-size: var(--fs-sm); font-weight: 600; margin: 18px 0 8px; color: var(--text); }
  .sev:first-of-type { margin-top: 2px; }
  .findings { list-style: none; display: flex; flex-direction: column; border: 1px solid var(--line); border-radius: var(--radius-md); }
  .finding { padding: 12px 14px; }
  .finding + .finding { border-top: 1px solid var(--line); }
  .f-head { display: flex; align-items: baseline; gap: 10px; }
  .f-head strong { font-weight: 550; flex: 1; min-width: 0; }
  .finding > p { margin-top: 4px; font-size: var(--fs-sm); color: var(--text-2); }
  .finding .rec { color: var(--text); }

  /* How to fix: a folded section per finding, with provider steps inside. */
  .fix { margin-top: 10px; border: 1px solid var(--line-2); border-radius: var(--radius-sm); background: var(--ink); }
  summary { cursor: pointer; list-style: none; display: flex; align-items: center; gap: 8px; user-select: none; border-radius: var(--radius-sm); }
  summary::-webkit-details-marker { display: none; }
  summary::after { content: ""; width: 6px; height: 6px; margin: 0 2px 2px auto; border-right: 1.5px solid var(--muted); border-bottom: 1.5px solid var(--muted); transform: rotate(45deg); transition: transform 0.15s; }
  details[open] > summary::after { transform: rotate(225deg); margin-bottom: -3px; }
  summary:focus-visible { outline-offset: -2px; }
  .fix > summary { padding: 8px 12px; font-size: var(--fs-sm); font-weight: 550; color: var(--text); }
  .fix > summary:hover { background: var(--surface-2); }
  .fixmeta { font-weight: 400; color: var(--muted); font-size: var(--fs-xs); }
  .fixbody { padding: 2px 12px 12px; border-top: 1px solid var(--line); display: flex; flex-direction: column; gap: 10px; }
  .fixlede { margin-top: 10px; font-size: var(--fs-sm); color: var(--text); }
  .fixwho { font-size: var(--fs-xs); color: var(--text-2); }
  .steps { padding-left: 20px; display: flex; flex-direction: column; gap: 5px; font-size: var(--fs-sm); color: var(--text-2); }
  .steps li { padding-left: 3px; }
  .snip { border: 1px solid var(--line-2); border-radius: var(--radius-sm); background: var(--surface-2); overflow: hidden; }
  .snip-head { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 6px 6px 6px 10px; border-bottom: 1px solid var(--line); }
  .snip-head .muted { font-size: var(--fs-xs); }
  .snip-code { display: block; padding: 10px; font-family: var(--mono); font-size: var(--fs-xs); line-height: 1.5; color: var(--text); white-space: pre-wrap; overflow-wrap: anywhere; }
  .provs { display: flex; flex-direction: column; gap: 5px; }
  .provlabel { font-size: var(--fs-xs); font-weight: 500; }
  .prov { border: 1px solid var(--line); border-radius: var(--radius-sm); }
  .prov > summary { padding: 7px 10px; font-size: var(--fs-xs); font-weight: 550; color: var(--text-2); }
  .prov > summary:hover { color: var(--text); }
  .prov .steps { padding: 0 12px 10px 30px; font-size: var(--fs-xs); }
  .verify { display: flex; gap: 7px; align-items: flex-start; font-size: var(--fs-xs); color: var(--good-text); background: color-mix(in srgb, var(--good) 8%, transparent); border: 1px solid color-mix(in srgb, var(--good) 24%, var(--line)); border-radius: var(--radius-sm); padding: 8px 10px; }
  .verify :global(svg) { flex: none; margin-top: 1px; }
  .learnline { font-size: var(--fs-xs); }
  .passed { margin-top: 16px; border: 1px solid var(--line); border-radius: var(--radius-md); }
  .passed > summary { padding: 10px 14px; font-size: var(--fs-sm); font-weight: 550; color: var(--text-2); }
  .passed > summary:hover { color: var(--text); }
  .passed ul { list-style: none; border-top: 1px solid var(--line); }
  .passed li { display: flex; gap: 10px; align-items: flex-start; padding: 10px 14px; font-size: var(--fs-sm); color: var(--good-text); }
  .passed li + li { border-top: 1px solid var(--line); }
  .passed li strong { font-weight: 500; color: var(--text); }
  .passed li p { color: var(--text-2); }
  .passed li :global(svg) { margin-top: 3px; }
  .dot { width: 8px; height: 8px; border-radius: 50%; flex: none; background: var(--muted); }
  .dot.sev-critical { background: var(--critical); }
  .dot.sev-high { background: #ff8f5a; }
  .dot.sev-medium { background: var(--warning); }
  .dot.sev-low { background: var(--st-contacted); }
  .dot.sev-info { background: var(--muted); }
</style>
