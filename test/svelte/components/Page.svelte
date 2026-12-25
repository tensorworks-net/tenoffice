<script lang="ts">
  // A page, a slide or the window of a sheet: a canvas for the eyes, and above it elements for everybody else.
  import type { Snippet } from 'svelte';
  import { AccessLayer, type AccessNode, type positionOf } from '@tensorworks-net/tenoffice/core/access';
  import { showPage, type Page, type ShowOptions } from '@tensorworks-net/tenoffice/core/paint';

  interface Props extends ShowOptions { page: Page; access?: AccessNode | undefined; follow?: { field: HTMLElement; place: ReturnType<typeof positionOf> | undefined } | undefined; children?: Snippet }
  const { page, access, follow, children, ...options }: Props = $props();

  function speak(element: HTMLElement) {
    const layer = new AccessLayer(options.fonts ? { fonts: options.fonts } : {});
    element.append(layer.element);
    $effect(() => {
      layer.show(access, options.scale);
      if (follow) layer.follow(follow.field, follow.place); // the field speaks for what is selected
    });
    return () => layer.close();
  }
</script>

<div class="page" style:width="{page.width * (options.scale ?? 1)}px" style:height="{page.height * (options.scale ?? 1)}px" {@attach speak}>
  <canvas aria-hidden="true" {@attach (canvas) => { void showPage(canvas, page, options); }}></canvas>
  {@render children?.()}
</div>

<style>
  .page { position: relative; }
  canvas { position: absolute; inset: 0; }
</style>
