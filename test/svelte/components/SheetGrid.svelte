<script lang="ts">
  // A sheet that is scrolled and written in. The browser scrolls an element as large as the sheet, and the canvas stays in sight.
  import { untrack } from 'svelte';
  import type { WebFonts } from '@tensorworks-net/tenoffice/core/fonts/web';
  import { PIXELS_PER_POINT } from '@tensorworks-net/tenoffice/core/paint';
  import { parseCell, parseRanges, type Workbook } from '@tensorworks-net/tenoffice/sheets';
  import { editWorkbook, select, type SheetSelection } from '@tensorworks-net/tenoffice/sheets/edit';
  import type { Calculation } from '@tensorworks-net/tenoffice/sheets/formula';
  import { sheetInput } from '@tensorworks-net/tenoffice/sheets/input';
  import { cellRect, extentOf, geometryOf, paintWindow, scrollAt, SheetTiles, visibleParts, windowOf, type SheetEnvironment } from '@tensorworks-net/tenoffice/sheets/layout';
  import { accessSheet, cellPath } from '@tensorworks-net/tenoffice/sheets/layout/access';
  import Page from './Page.svelte';

  interface Props { document: Workbook; web: WebFonts; environment: SheetEnvironment & { cells: Calculation }; index?: number; scale?: number }
  const { document, web, environment, index = 0, scale = PIXELS_PER_POINT }: Props = $props();

  const editor = untrack(() => editWorkbook<SheetSelection>(document)), { cells } = untrack(() => environment), tiles = new SheetTiles();
  editor.selection = untrack(() => select(index, 'A1'));
  let workbook = $state.raw(editor.document), selection = $state.raw(editor.selection), fonts = $state.raw(untrack(() => web.fonts)), calculated = $state(0);
  let width = $state(0), height = $state(0), x = $state(0), y = $state(0), seen: HTMLElement, field = $state.raw<HTMLElement>();

  const sheet = $derived(workbook.sheets[index]!), now = $derived({ ...environment, fonts });
  const window = $derived(windowOf(workbook, index, scrollAt(geometryOf(workbook, sheet, fonts), sheet, x / scale, y / scale), { width: width / scale, height: height / scale }, now));
  const active = $derived(parseCell(selection.active)!), cell = $derived({ top: active.row, bottom: active.row, left: active.column, right: active.column });

  const input = sheetInput({
    editor,
    label: 'Cell',
    view: () => ({ window, environment: now }),
    pointAt({ clientX, clientY }) {
      const { left, top } = seen.getBoundingClientRect();
      return [(clientX - left) / scale, (clientY - top) / scale];
    },
    context: { calculation: cells },
    changed() {
      workbook = editor.document;
      selection = { ...editor.selection! };
    },
  });
  editor.on(({ document, ops }) => {
    cells.update(document, ops);
    void cells.finish().then(() => { tiles.refresh(); calculated++; });
  });

  const editing = $derived((selection, input.editing)), place = $derived(visibleParts(window, cell)[0]?.rect);
  const ranges = $derived(parseRanges(selection.ranges)), follow = $derived(field && { field, place: editing ? undefined : { path: cellPath(index, active.row, active.column) } });
  const page = $derived((calculated, paintWindow(workbook, index, window, now, { tiles, selection: ranges, active, ...(editing && { editing: active }) })));
  const extent = $derived(extentOf(sheet, window));

  $effect(() => {
    void page;
    void web.load().then(() => { ({ fonts } = web); });
  });
  // The field is where the cell is on the sheet, not in the window: so the browser scrolls there when the cell is out of sight.
  $effect(() => {
    const at = cellRect(window.geometry, active.row, active.column), { cells: { x: left, y: top }, panes } = window, main = panes.at(-1)!.rect;
    input.place((left + at.x) * scale, (top + at.y) * scale, at.height * scale, { left: main.x * scale, top: main.y * scale, right: at.width * scale + 20, bottom: 20 });
  });
</script>

<div class="window" bind:clientWidth={width} bind:clientHeight={height} onscroll={({ currentTarget }) => { ({ scrollLeft: x, scrollTop: y } = currentTarget); }}>
  <div class="all" style:width="{extent.width * scale}px" style:height="{extent.height * scale}px" {@attach (all) => { const stop = input.listen(all); field = input.field; return stop; }}>
    <div class="seen" bind:this={seen}>
      <Page {page} access={accessSheet(workbook, index, window, now, { selection: ranges })} {follow} media={workbook.media} {fonts} {scale}>
        {#if editing && place}
          <div class="cell" style:left="{place.x * scale}px" style:top="{place.y * scale}px" style:min-width="{place.width * scale}px" style:min-height="{place.height * scale}px">{editing.text.slice(0, editing.to)}<i></i>{editing.text.slice(editing.to)}</div>
        {/if}
      </Page>
    </div>
  </div>
</div>

<style>
  .window { overflow: auto; }
  .all { position: relative; cursor: cell; }
  .seen { position: sticky; top: 0; left: 0; width: fit-content; }
  .cell { position: absolute; box-sizing: border-box; padding: 0 2px; white-space: pre; font: 14.7px Calibri, Carlito, sans-serif; background: white; box-shadow: 0 0 0 2px #107c41; }
  .cell i { border-left: 1px solid black; margin-right: -1px; }
</style>
