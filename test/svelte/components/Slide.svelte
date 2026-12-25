<script lang="ts">
  // A slide, as large as there is room for.
  import type { WebFonts } from '@tensorworks-net/tenoffice/core/fonts/web';
  import type { Presentation } from '@tensorworks-net/tenoffice/slides';
  import { paintSlide, type SlideEnvironment } from '@tensorworks-net/tenoffice/slides/layout';
  import { accessSlide } from '@tensorworks-net/tenoffice/slides/layout/access';
  import Page from './Page.svelte';

  interface Props { document: Presentation; web: WebFonts; environment: SlideEnvironment; index?: number }
  const { document, web, environment, index = 0 }: Props = $props();

  let width = $state(0), height = $state(0), fonts = $state.raw(web.fonts);
  const slide = $derived(document.slides[index]!), now = $derived({ ...environment, fonts });
  const page = $derived({ width: document.width, height: document.height, scene: paintSlide(document, slide, now) });
  const scale = $derived(Math.min(width / document.width, height / document.height));

  $effect(() => {
    void page;
    void web.load().then((isMore) => { if (isMore) ({ fonts } = web); });
  });
</script>

<div class="window" bind:clientWidth={width} bind:clientHeight={height}>
  {#if scale}<Page {page} access={accessSlide(document, slide, now)} media={document.media} {fonts} {scale} />{/if}
</div>

<style>
  .window { display: grid; place-content: center; overflow: hidden; }
</style>
