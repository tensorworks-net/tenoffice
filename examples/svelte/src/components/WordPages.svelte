<script lang="ts">
  // A Word document to read and to write in. Only the pages in sight are drawn, and those after them are laid out in the
  // pauses. In a window as narrow as a phone it has no pages, but lines as long as there is room for.
  import { untrack } from 'svelte';
  import type { WebFonts } from '@tensorworks-net/tenoffice/core/fonts/web';
  import { PIXELS_PER_POINT, stackPages } from '@tensorworks-net/tenoffice/core/paint';
  import type { Editing } from '@tensorworks-net/tenoffice/core/edit';
  import type { WordDocument } from '@tensorworks-net/tenoffice/word';
  import { select } from '@tensorworks-net/tenoffice/word/edit';
  import { isDrawn, placeOf, selectedRects, wordInput, type WordSelection } from '@tensorworks-net/tenoffice/word/input';
  import { layoutDocument, loadPainters, needsPainters, paintPage, type LaidPage, type Painters, type WordLayout, type WordLayoutOptions } from '@tensorworks-net/tenoffice/word/layout';
  import Page from './Page.svelte';

  interface Props { editor: Editing<WordDocument, WordSelection>; web: WebFonts; painters: Painters; scale?: number }
  const { editor: given, web, painters: first, scale = PIXELS_PER_POINT }: Props = $props();
  const NARROW = 600, MARGIN = 12;

  const editor = untrack(() => given);     // for another document there is another component
  editor.selection ??= select(['body'], 0);
  let used = $state.raw<WordLayoutOptions>(untrack(() => ({ fonts: web.fonts, hyphenate: web.hyphenate, ...first })));

  // A layout grows in place, so what it is made of is kept beside it.
  let layout = $state.raw(untrack(() => layoutDocument(editor.document, used)));
  let pages = $state.raw(untrack(() => layout.expected)), selection = $state.raw(editor.selection);
  let scrolled = $state(0), width = $state(0), height = $state(0), all: HTMLElement;

  const pageless = $derived(width && width < NARROW ? { width: width / scale, margin: MARGIN } : undefined);
  const stack = $derived(stackPages(pages, { scale, gap: used.pageless ? 0 : 16 }));
  const seen = $derived(stack.seen(scrolled, scrolled + height).flatMap((i) => layout.pageAt(i) ?? []));
  const marks = $derived(selectedRects(layout, selection, seen));
  const at = $derived.by(() => {
    const place = placeOf(layout, selection), [x, y] = place ? stack.place(place) : [0, 0];
    return place && { x, y, height: place.height * scale, angle: place.angle };
  });

  // Pages that are to be seen are made at once.
  function show(next: WordLayout): void {
    next.pageAt(seen.at(-1)?.index ?? 0);
    placeOf(next, input.shown.selection);
    layout = next;
    pages = [...next.expected];
    ({ selection } = input.shown);
  }
  function paint(page: LaidPage) {
    void selection;                        // which the marks are for
    const painted = paintPage(layout.context, page);
    return { ...painted, scene: [...painted.scene, ...input.marks(page.index)] };
  }

  const accessOf = (layout: WordLayout, index: number) => async () => (await import('@tensorworks-net/tenoffice/word/layout/access')).accessPage(layout, index);

  const input = wordInput({
    editor,
    label: 'Document',
    layout: () => layout,
    zoom: () => scale,
    pointAt({ clientX, clientY }) {
      const { left, top } = all.getBoundingClientRect();
      return stack.at(clientX - left, clientY - top);
    },
    changed: () => { show(layout.update(input.shown.document)); }, // with what is being dragged where the pointer has it
  });

  $effect(() => {
    const current = layout;
    return current.finishLater(() => { pages = [...current.expected]; });
  });
  // The fonts for what has been laid out come after it, and so does what paints a chart that was pasted. With them it is laid
  // out again, and is shown when that is as far as this.
  async function load(pageless: WordLayoutOptions['pageless']): Promise<void> {
    const painters = needsPainters(editor.document, used) ? await loadPainters(editor.document) : {};
    await web.load();
    const options = { ...used, ...painters, fonts: web.fonts, hyphenate: web.hyphenate, pageless };
    if (Object.entries(options).every(([name, value]) => used[name as keyof typeof used] === value)) return;
    used = options;
    const next = layout.withOptions(options), stop = next.finishLater(() => {
      if (!next.complete && next.pages.length <= (seen.at(-1)?.index ?? 0)) return;
      stop();
      show(next.update(editor.document));
    });
  }
  $effect(() => {
    void [pages, seen]; // painting asks for fonts as well
    void load(pageless);
  });
  $effect(() => { if (at) input.place(at.x, at.y, at.height); });
</script>

<div class="window" bind:clientWidth={width} bind:clientHeight={height} onscroll={({ currentTarget }) => { scrolled = currentTarget.scrollTop; }}>
  <div class="all" bind:this={all} style:width="{stack.width}px" style:height="{stack.height}px" {@attach input.listen}>
    {#each seen as page (page.index)}
      <div class="place" style:left="{stack.places[page.index]!.x}px" style:top="{stack.places[page.index]!.y}px">
        <Page page={paint(page)} access={accessOf(layout, page.index)} media={layout.document.media} fonts={layout.context.fonts} {scale}>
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
