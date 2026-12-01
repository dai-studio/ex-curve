<script lang="ts">
  // Settings: a collapsible section at the bottom of the right panel, like Layers and Definitions.
  import type { AppState } from '../state.svelte';
  import SectionHeader from './SectionHeader.svelte';

  let { app }: { app: AppState } = $props();
  let open = $state(false);
</script>

<section class="settings" aria-label="Settings">
  <SectionHeader title="Settings" {open} ontoggle={() => (open = !open)} />
  {#if open}
    <div class="body">
      <label>Precision (decimals)
        <input type="number" min="0" max="8" value={app.settings.precision}
          onchange={(e) => app.setSetting('precision', Number(e.currentTarget.value))} />
      </label>
      <label>Grid size
        <input type="number" min="1" value={app.settings.grid}
          onchange={(e) => app.setSetting('grid', Number(e.currentTarget.value))} />
      </label>
      {#if app.agentStatus !== 'off'}
        <label class="check">Allow AI agents (WebMCP)
          <input type="checkbox" checked={app.agentsAllowed} disabled={app.agentStatus === 'unsupported'}
            onchange={(e) => app.setAgentsAllowed(e.currentTarget.checked)} />
        </label>
        <p class="hint">
          {#if app.agentStatus === 'unsupported'}This browser has no WebMCP yet (Chrome with WebMCP enabled).
          {:else if app.agentStatus === 'on'}AI agents in this browser can read and edit the open document. Every change is one undo step.
          {:else}Agents can't see or change your document.{/if}
        </p>
      {/if}
    </div>
  {/if}
</section>

<style>
  .settings { flex: none; border-top: 1px solid var(--c-border); }
  .body { padding: 2px 12px 10px; }
  label { display: flex; justify-content: space-between; align-items: center; margin: 6px 0; color: var(--c-text-2); font-size: 12px; }
  /* More specific than the panel-wide number-input rule (width: 100%). */
  .body label input[type='number'] { width: 72px; height: 26px; flex: none; }
  .hint { margin: -2px 0 6px; color: var(--c-muted); font-size: 11px; line-height: 1.4; }
</style>
