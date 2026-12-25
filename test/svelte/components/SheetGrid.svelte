<script lang="ts">
  // A sheet that is scrolled, cell by cell however far. The canvas stays in the window, and the element that is as large as the
  // sheet is only there for the browser to scroll.
  import type { WebFonts } from '@tensorworks-net/tenoffice/core/fonts/web';
  import { PIXELS_PER_POINT } from '@tensorworks-net/tenoffice/core/paint';
  import type { Workbook } from '@tensorworks-net/tenoffice/sheets';
  import { paintWindow, scrollBy, sheetHit, SheetTiles, windowOf, type SheetEnvironment } from '@tensorworks-net/tenoffice/sheets/layout';
  import { accessSheet } from '@tensorworks-net/tenoffice/sheets/layout/access';
  import Page from './Page.svelte';

  interface Props { document: Workbook; web: WebFonts; environment: SheetEnvironment; index?: number; scale?: number }
  const { document, web, environment, index = 0, scale = PIXELS_PER_POINT }: Props = $props();
  const START = { row: 0, column: 0 }, MORE = 50, tiles = new SheetTiles();

  let width = $state(0), height = $state(0), x = $state(0), y = $state(0), active = $state.raw(START);
  let fonts = $state.raw(web.fonts);

  const sheet = $derived(document.sheets[index]!), size = $derived({ width: width / scale, height: height / scale });
  const now = $derived({ ...environment, fonts });
  const start = $derived(windowOf(document, index, START, size, now));
  const window = $derived(windowOf(document, index, scrollBy(start, START, sheet, x / scale, y / scale), size, now));
  // A million rows are more than an element can be high, so there are always some more than have been seen.
  const extent = $derived.by(() => {
    const { geometry: { rows, columns }, panes } = window, { bottom, right } = panes.at(-1)!.cells, { used } = sheet.grid;
    const row = Math.min(rows.count - 1, Math.max(used?.bottom ?? 0, bottom) + MORE), column = Math.min(columns.count - 1, Math.max(used?.right ?? 0, right) + 5);
    return { width: columns.end(column) * scale, height: rows.end(row) * scale };
  });
  const selection = $derived([{ top: active.row, bottom: active.row, left: active.column, right: active.column }]);
  const page = $derived(paintWindow(document, index, window, now, { tiles, selection, active }));

  $effect(() => {
    void page;
    void web.load().then((isMore) => { if (isMore) ({ fonts } = web); });
  });

  function choose(event: MouseEvent & { currentTarget: HTMLElement }): void {
    const { left, top } = event.currentTarget.getBoundingClientRect();
    const hit = sheetHit(document, index, window, (event.clientX - left) / scale, (event.clientY - top) / scale, now);
    if (hit?.type === 'cell') active = { row: hit.row, column: hit.column };
  }
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div class="window" bind:clientWidth={width} bind:clientHeight={height} onscroll={({ currentTarget }) => { ({ scrollLeft: x, scrollTop: y } = currentTarget); }}>
  <div style:width="{extent.width}px" style:height="{extent.height}px">
    <div class="seen" onmousedown={choose}>
      <Page {page} access={accessSheet(document, index, window, now)} media={document.media} {fonts} {scale} />
    </div>
  </div>
</div>

<style>
  .window { overflow: auto; }
  .seen { position: sticky; top: 0; left: 0; width: fit-content; }
</style>
