<script lang="ts">
  // A slide to work on, as large as there is room for, and the numbers of all to choose from.
  import { untrack } from 'svelte';
  import type { Editing } from '@tensorworks-net/tenoffice/core/edit';
  import type { WebFonts } from '@tensorworks-net/tenoffice/core/fonts/web';
  import type { Scene } from '@tensorworks-net/tenoffice/core/paint';
  import type { Presentation } from '@tensorworks-net/tenoffice/slides';
  import { isDrawn, slideInput, type PresentationSelection, type SlideInput } from '@tensorworks-net/tenoffice/slides/input';
  import { loadPainters, needsPainters, paintSlide, type SlideEnvironment } from '@tensorworks-net/tenoffice/slides/layout';
  import Page from './Page.svelte';
  import Tabs from './Tabs.svelte';

  interface Props { editor: Editing<Presentation, PresentationSelection>; web: WebFonts; environment: SlideEnvironment }
  const { editor: given, web, environment: first }: Props = $props();
  const MARGIN = 16;

  const editor = untrack(() => given);     // for another document there is another component

  let environment = $state.raw(untrack(() => first)), document = $state.raw(editor.document), selection = $state.raw<PresentationSelection>({ drawings: [] });
  let marks = $state.raw<Scene>([]), caret = $state.raw<SlideInput['caret']>(), cursor = $state<string>();
  let width = $state(0), height = $state(0), all: HTMLElement, field = $state.raw<HTMLElement>();

  // The slide is known by its id, for others may put one in before it. If it is gone, another is shown.
  let id = $state(editor.document.slides[0]?.id);
  const index = $derived(Math.max(0, document.slides.findIndex((slide) => slide.id === id))), slide = $derived(document.slides[index]);
  const scale = $derived(Math.max(0.1, Math.min((width - 2 * MARGIN) / document.width, (height - 2 * MARGIN) / document.height)));
  const page = $derived({ width: document.width, height: document.height, scene: slide ? [...paintSlide(document, slide, environment), ...marks] : [] });
  const access = $derived.by(() => { const shown = [document, slide!, environment] as const; return async () => (slide ? (await import('@tensorworks-net/tenoffice/slides/layout/access')).accessSlide(...shown) : undefined); });
  const follow = $derived(field && { field, place: isDrawn(selection) ? selection.drawings[0] : undefined });

  const input = slideInput({
    editor,
    label: 'Slide',
    sheet: () => ['slides', index],
    environment: () => environment,
    zoom: () => scale,
    pointAt,
    changed: show,
  });
  function pointAt({ clientX, clientY }: MouseEvent): [number, number] {
    const { left, top } = all.getBoundingClientRect();
    return [(clientX - left) / scale, (clientY - top) / scale];
  }
  function show(): void {
    ({ document, selection } = input.shown); // with what is being dragged where the pointer has it
    marks = input.marks();
    ({ caret } = input);
  }
  function choose(to: number): void {
    id = document.slides[to]?.id;
    editor.selection = { drawings: [] };
  }

  $effect(() => { // what drawings are taken by is as large at any scale
    void [scale, index, environment];
    untrack(show);
  });
  $effect(() => { // a chart may have been pasted into a presentation without any
    if (needsPainters(document, environment)) void loadPainters(document).then((painters) => { environment = { ...environment, ...painters }; });
  });
  $effect(() => {
    void page;
    void web.load().then(() => { if (web.fonts !== environment.fonts) environment = { ...environment, fonts: web.fonts }; });
  });
  $effect(() => { if (caret) input.place(caret.from[0] * scale, caret.from[1] * scale, (caret.to[1] - caret.from[1]) * scale); });
</script>

<div class="slides">
  <div class="window" bind:clientWidth={width} bind:clientHeight={height}>
    <div class="all" bind:this={all} style:cursor role="presentation" onmousemove={(event) => { cursor = input.cursor(pointAt(event)); }} {@attach (all) => { const stop = input.listen(all); field = input.field; return stop; }}>
      <Page {page} {access} {follow} media={document.media} fonts={environment.fonts} {scale}>
        {#if caret}{#key caret}<svg class="caret"><line x1={caret.from[0] * scale} y1={caret.from[1] * scale} x2={caret.to[0] * scale} y2={caret.to[1] * scale} /></svg>{/key}{/if}
      </Page>
    </div>
  </div>
  <Tabs names={document.slides.map((_, i) => `${i + 1}`)} {index} {choose} />
</div>

<style>
  .slides { display: grid; grid-template-rows: minmax(0, 1fr) auto; }
  .window { display: grid; place-content: center; overflow: hidden; background: #eee; }
  .all { position: relative; }
  .caret { position: absolute; inset: 0; width: 100%; height: 100%; overflow: visible; pointer-events: none; animation: blink 1s steps(1) 0.5s infinite; }
  .caret line { stroke: black; stroke-width: 1.5; }
  @keyframes blink { 50% { opacity: 0; } }
</style>
