<script lang="ts">
  // Opens a file and shows it. What it takes for a kind of document is loaded when there is one.
  import type { WebFonts } from '@tensorworks-net/tenoffice/core/fonts/web';

  const { url, index = 0 }: { url: string; index?: number } = $props();

  async function open(url: string) {
    const [{ read }, { webFonts }, file] = await Promise.all([import('@tensorworks-net/tenoffice'), import('@tensorworks-net/tenoffice/core/fonts/web'), fetch(url)]);
    const [web, document] = await Promise.all([webFonts('/fonts/'), file.arrayBuffer().then((data) => read(new Uint8Array(data), { name: url }))]);
    return { web, document, fonts: web.fonts };
  }
  type Opened = Awaited<ReturnType<typeof open>>;

  async function word(document: Extract<Opened['document'], { kind: 'word' }>, web: WebFonts) {
    const [View, { loadPainters }] = await Promise.all([import('./WordPages.svelte'), import('@tensorworks-net/tenoffice/word/layout')]);
    return { View: View.default, painters: await loadPainters(document) };
  }
  async function sheets(document: Extract<Opened['document'], { kind: 'sheets' }>, web: WebFonts) {
    const [View, { loadPainters, prepare }] = await Promise.all([import('./SheetGrid.svelte'), import('@tensorworks-net/tenoffice/sheets/layout')]);
    return { View: View.default, environment: await prepare(document, { fonts: web.fonts, ...await loadPainters(document) }) };
  }
  async function slides(document: Extract<Opened['document'], { kind: 'slides' }>, web: WebFonts) {
    const [View, { loadPainters }] = await Promise.all([import('./Slide.svelte'), import('@tensorworks-net/tenoffice/slides/layout')]);
    return { View: View.default, environment: { fonts: web.fonts, ...await loadPainters(document) } };
  }
</script>

{#await open(url) then { web, document }}
  {#if document.kind === 'word'}
    {#await word(document, web) then { View, painters }}<View {document} {web} {painters} />{/await}
  {:else if document.kind === 'sheets'}
    {#await sheets(document, web) then { View, environment }}<View {document} {web} {environment} {index} />{/await}
  {:else}
    {#await slides(document, web) then { View, environment }}<View {document} {web} {environment} {index} />{/await}
  {/if}
{:catch error}
  <p role="alert">{error.message}</p>
{/await}
