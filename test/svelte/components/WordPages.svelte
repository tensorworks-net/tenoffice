<script lang="ts">
  // A Word document to read and to write in. Only the pages in sight are drawn, and those after them are laid out in the
  // pauses.
  import { untrack } from 'svelte';
  import type { WebFonts } from '@tensorworks-net/tenoffice/core/fonts/web';
  import { PIXELS_PER_POINT, stackPages } from '@tensorworks-net/tenoffice/core/paint';
  import type { WordDocument } from '@tensorworks-net/tenoffice/word';
  import { editDocument, select } from '@tensorworks-net/tenoffice/word/edit';
  import { selectedRects, sideOf, wordInput } from '@tensorworks-net/tenoffice/word/input';
  import { caret, layoutDocument, paintPage, type WordLayout, type WordLayoutOptions } from '@tensorworks-net/tenoffice/word/layout';
  import { accessPage } from '@tensorworks-net/tenoffice/word/layout/access';
  import Page from './Page.svelte';

  interface Props { document: WordDocument; web: WebFonts; painters: Omit<WordLayoutOptions, 'fonts'>; scale?: number }
  const { document, web, painters, scale = PIXELS_PER_POINT }: Props = $props();

  const editor = untrack(() => editDocument(document));
  editor.selection = select(['body'], 0);
  const options = (): WordLayoutOptions => ({ fonts: web.fonts, hyphenate: web.hyphenate, ...painters });
  let used = untrack(options);

  // A layout grows in place, so what it is made of is kept beside it.
  let layout = $state.raw(untrack(() => layoutDocument(document, used)));
  let pages = $state.raw(untrack(() => layout.expected)), selection = $state.raw(editor.selection);
  let scrolled = $state(0), height = $state(0), all: HTMLElement;

  const stack = $derived(stackPages(pages, { scale }));
  const seen = $derived(stack.seen(scrolled, scrolled + height).flatMap((i) => layout.pageAt(i) ?? []));
  const marks = $derived(selectedRects(layout, selection, seen));
  const at = $derived.by(() => {
    const place = caret(layout, selection.focus, sideOf(selection)), [x, y] = place ? stack.place(place) : [0, 0];
    return place && { x, y, height: place.height * scale, angle: place.angle };
  });

  // Pages that are to be seen are made at once.
  function show(next: WordLayout): void {
    next.pageAt(seen.at(-1)?.index ?? 0);
    caret(next, editor.selection!.focus);
    layout = next;
    pages = [...next.expected];
    selection = editor.selection!;
  }

  const input = wordInput({
    editor,
    label: 'Document',
    layout: () => layout,
    pointAt({ clientX, clientY }) {
      const { left, top } = all.getBoundingClientRect();
      return stack.at(clientX - left, clientY - top);
    },
    changed: () => { show(layout.update(editor.document)); },
  });

  $effect(() => {
    const current = layout;
    return current.finishLater(() => { pages = [...current.expected]; });
  });
  // The fonts for what has been laid out come after it. With them it is laid out again, and is shown when that is as far as this.
  $effect(() => {
    void pages;
    void web.load().then(() => {
      if (web.fonts === used.fonts && web.hyphenate === used.hyphenate) return;
      const next = layout.withOptions(used = options()), stop = next.finishLater(() => {
        if (!next.complete && next.pages.length <= (seen.at(-1)?.index ?? 0)) return;
        stop();
        show(next.update(editor.document));
      });
    });
  });
  $effect(() => { if (at) input.place(at.x, at.y, at.height); });
</script>

<div class="window" bind:clientHeight={height} onscroll={({ currentTarget }) => { scrolled = currentTarget.scrollTop; }}>
  <div class="all" bind:this={all} style:width="{stack.width}px" style:height="{stack.height}px" {@attach input.listen}>
    {#each seen as page (page.index)}
      {@const { x, y } = stack.places[page.index]!}
      <div class="place" style:left="{x}px" style:top="{y}px">
        <Page page={paintPage(layout.context, page)} access={accessPage(layout, page.index)} media={layout.document.media} fonts={layout.context.fonts} {scale}>
          {#each marks.filter((mark) => mark.page === page.index) as { matrix, rects }}
            <div class="marks" style:transform="scale({scale}) matrix({matrix.join()})">
              {#each rects as { x, y, width, height }}<i style:left="{x}px" style:top="{y}px" style:width="{width}px" style:height="{height}px"></i>{/each}
            </div>
          {/each}
        </Page>
      </div>
    {/each}
    {#if at}{#key at}<div class="caret" style:left="{at.x}px" style:top="{at.y}px" style:height="{at.height}px" style:rotate="{at.angle}deg"></div>{/key}{/if}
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
