<script lang="ts">
  // A page, a slide or the window of a sheet: a canvas for the eyes, and above it elements for everybody else.
  import type { Snippet } from 'svelte';
  import type { AccessLayer, AccessNode, positionOf } from '@tensorworks-net/tenoffice/core/access';
  import { showPage, type Page, type ShowOptions } from '@tensorworks-net/tenoffice/core/paint';

  interface Props extends ShowOptions { page: Page; access: () => Promise<AccessNode | undefined>; follow?: { field: HTMLElement; place: ReturnType<typeof positionOf> | undefined } | undefined; children?: Snippet }
  const { page, access, follow, children, ...options }: Props = $props();

  // Nobody hears a page before it is painted, or while it is scrolled, so what they hear is loaded and made in a quiet moment.
  function speak(element: HTMLElement) {
    let layer: AccessLayer | undefined;
    $effect(() => {
      const make = access, at = follow, { scale, fonts } = options;
      let isOver = false;
      const timer = setTimeout(async () => {
        const [{ AccessLayer }, node] = await Promise.all([import('@tensorworks-net/tenoffice/core/access'), make()]);
        if (isOver) return;
        if (!layer) element.append((layer = new AccessLayer(fonts ? { fonts } : {})).element);
        layer.show(node, scale);
        if (at) layer.follow(at.field, at.place); // the field speaks for what is selected
      }, 50);
      return () => { isOver = true; clearTimeout(timer); };
    });
    return () => layer?.close();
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
