<script lang="ts">
  // A Word document to read and to write in. Only the pages in sight are drawn, and those after them are laid out in the
  // pauses. In a window as narrow as a phone it has no pages, but lines as long as there is room for.
  import { tick, untrack } from 'svelte';
  import type { WebFonts } from '@tensorworks-net/tenoffice/core/fonts/web';
  import { PIXELS_PER_POINT } from '@tensorworks-net/tenoffice/core/paint';
  import type { Editing } from '@tensorworks-net/tenoffice/core/edit';
  import type { WordDocument } from '@tensorworks-net/tenoffice/word';
  import { select } from '@tensorworks-net/tenoffice/word/edit';
  import { isDrawn, placeOf, ScrolledPages, selectedRects, textAt, wordInput, type WordSelection } from '@tensorworks-net/tenoffice/word/input';
  import { loadPainters, needsPainters, paintPage, type LaidPage, type Painters, type WordLayoutOptions } from '@tensorworks-net/tenoffice/word/layout';
  import Page from './Page.svelte';

  interface Props { editor: Editing<WordDocument, WordSelection>; web: WebFonts; painters: Painters; scale?: number }
  const { editor: given, web, painters: first, scale = PIXELS_PER_POINT }: Props = $props();
  const NARROW = 600, MARGIN = 12;

  const editor = untrack(() => given);     // for another document there is another component
  editor.selection ??= select(['body'], 0);
  let used: WordLayoutOptions = untrack(() => ({ fonts: web.fonts, hyphenate: web.hyphenate, ...first }));

  const pages = new ScrolledPages(editor.document, { ...used, scale: untrack(() => scale), changed: show });
  let shown = $state.raw(pages.shown), selection = $state.raw(editor.selection);
  let scrolled = $state(0), width = $state(0), height = $state(0), view: HTMLElement, all: HTMLElement;

  const layout = $derived(shown.layout), seen = $derived(shown.seen);
  const marks = $derived(selectedRects(layout, selection, seen));
  const at = $derived.by(() => {
    const place = placeOf(layout, selection, layout.pages), [x, y] = place ? shown.place(place) : [0, 0];
    return place && { x, y, height: place.height * scale, angle: place.angle };
  });

  function show(): void {
    const before = shown.scrolled;
    shown = pages.shown;
    // Other pages than before may be in the window, and what is seen is to stay where it is.
    if (shown.scrolled !== before) void tick().then(() => { if (Math.abs(view.scrollTop - shown.scrolled) >= 1) view.scrollTop = shown.scrolled; });
  }
  function paint(page: LaidPage) {
    void selection;                        // which the marks are for
    const painted = paintPage(layout.context, page);
    return { ...painted, scene: [...painted.scene, ...input.marks(page.index)] };
  }

  const accessOf = (index: number) => async () => (await import('@tensorworks-net/tenoffice/word/layout/access')).accessPage(layout, index);

  const input = wordInput({
    editor,
    label: 'Document',
    layout: () => pages.shown.layout,
    zoom: () => scale,
    pointAt({ clientX, clientY }) {
      const { left, top } = all.getBoundingClientRect();
      return pages.shown.at(clientX - left, clientY - top);
    },
    changed() {
      ({ selection } = input.shown);
      pages.update(input.shown.document, input.isOwn ? textAt(selection).focus : undefined); // with what is being dragged where the pointer has it
    },
  });

  $effect(() => {
    void scrolled;
    const room = height;
    untrack(() => { pages.scroll(view.scrollTop, room); }); // it may have been scrolled again, by the input when there is less room
  });
  // The fonts for what has been laid out come after it, and so does what paints a chart that was pasted.
  async function load(pageless: WordLayoutOptions['pageless']): Promise<void> {
    const painters = needsPainters(editor.document, used) ? await loadPainters(editor.document) : {};
    await web.load();
    const options = { ...used, ...painters, fonts: web.fonts, hyphenate: web.hyphenate, pageless };
    if (Object.entries(options).every(([name, value]) => used[name as keyof typeof used] === value)) return;
    used = options;
    pages.withOptions(options);
  }
  const pageless = $derived(width && width < NARROW ? { width: width / scale, margin: MARGIN } : undefined);
  $effect(() => {
    void shown;                            // painting asks for fonts as well
    void load(pageless);
  });
  $effect(() => { if (at) input.place(at.x, at.y, at.height); });
  $effect(() => () => { pages.stop(); });
</script>

<div class="window" bind:this={view} bind:clientWidth={width} bind:clientHeight={height} onscroll={({ currentTarget }) => { scrolled = currentTarget.scrollTop; }}>
  <div class="all" bind:this={all} style:width="{shown.width}px" style:height="{shown.height}px" {@attach input.listen}>
    {#each seen as page (page.index)}
      {@const [left, top] = shown.place({ page: page.index, x: 0, y: 0 })}
      <div class="place" style:left="{left}px" style:top="{top}px">
        <Page page={paint(page)} access={accessOf(page.index)} media={layout.document.media} fonts={layout.context.fonts} {scale}>
          {#each marks.filter((mark) => mark.page === page.index) as { matrix, rects }}
            <div class="marks" style:transform="scale({scale}) matrix({matrix.join()})">
              {#each rects as { x, y, width, height }}<i style:left="{x}px" style:top="{y}px" style:width="{width}px" style:height="{height}px"></i>{/each}
            </div>
          {/each}
        </Page>
      </div>
    {/each}
    {#if at && !isDrawn(selection)}{#key at}<div class="caret" style:left="{at.x}px" style:top="{at.y}px" style:height="{at.height}px" style:rotate="{at.angle}deg"></div>{/key}{/if}
  </div>
</div>

<style>
  .window { overflow: auto; background: #eee; }
  .all { position: relative; margin: 0 auto; cursor: text; }
  .place { position: absolute; }
  .marks { position: absolute; top: 0; left: 0; transform-origin: 0 0; pointer-events: none; mix-blend-mode: multiply; }
  .marks i { position: absolute; background: #b5d5ff; }
  .caret { position: absolute; width: 1.5px; margin-left: -0.75px; background: black; transform-origin: 0 0; pointer-events: none; animation: blink 1s steps(1) 0.5s infinite; }
  @keyframes blink { 50% { opacity: 0; } }
</style>
