<script lang="ts">
  // A sheet that is scrolled and written in. The browser scrolls an element as large as the sheet, and the canvas stays in sight.
  import { untrack } from 'svelte';
  import type { Editing } from '@tensorworks-net/tenoffice/core/edit';
  import type { WebFonts } from '@tensorworks-net/tenoffice/core/fonts/web';
  import { PIXELS_PER_POINT, type Scene } from '@tensorworks-net/tenoffice/core/paint';
  import { parseCell, parseRanges, type Workbook } from '@tensorworks-net/tenoffice/sheets';
  import { select, type SheetSelection } from '@tensorworks-net/tenoffice/sheets/edit';
  import type { Calculation } from '@tensorworks-net/tenoffice/sheets/formula';
  import { areCells, isDrawn, sheetInput, sheetOf, type SheetInput, type WorkbookSelection } from '@tensorworks-net/tenoffice/sheets/input';
  import { cellRect, extentOf, geometryOf, loadPainters, needsPainters, paintWindow, scrollAt, SheetTiles, visibleParts, windowOf, type Painters, type SheetEnvironment } from '@tensorworks-net/tenoffice/sheets/layout';
  import Page from './Page.svelte';
  import Tabs from './Tabs.svelte';

  interface Props { editor: Editing<Workbook, WorkbookSelection>; web: WebFonts; environment: SheetEnvironment & { cells: Calculation }; scale?: number }
  const { editor: given, web, environment, scale = PIXELS_PER_POINT }: Props = $props();

  const editor = untrack(() => given), { cells } = untrack(() => environment), first = select(0, 'A1'); // for another document there is another component
  editor.selection ??= first;
  let workbook = $state.raw(editor.document), selection = $state.raw<WorkbookSelection>(first), marks = $state.raw<Scene>([]), editing = $state.raw<SheetInput['editing']>();
  let index = $state(0), inSight = $state.raw<SheetInput['cell']>(), caret = $state.raw<SheetInput['caret']>(), cursor = $state<string>();
  let fonts = $state.raw(untrack(() => web.fonts)), painters = $state.raw<Painters>({}), painted = $state.raw({ tiles: new SheetTiles() });
  let width = $state(0), height = $state(0), x = $state(0), y = $state(0), scroller: HTMLElement, seen: HTMLElement, field = $state.raw<HTMLElement>();

  const sheet = $derived(workbook.sheets[index]!), now = $derived({ ...environment, ...painters, fonts });
  const window = $derived(windowOf(workbook, index, scrollAt(geometryOf(workbook, sheet, fonts), sheet, x / scale, y / scale), { width: width / scale, height: height / scale }, now));
  let chosen = $state.raw<SheetSelection>(first); // cells, which are kept in sight while drawings are selected
  const active = $derived(parseCell(chosen.active)!), cell = $derived({ top: active.row, bottom: active.row, left: active.column, right: active.column });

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
      ({ document: workbook, selection } = input.shown); // with what is being dragged where the pointer has it
      ({ editing } = input);
      marks = input.marks();
      if (areCells(selection)) chosen = selection;
      index = input.sheet;
      inSight = input.cell;
      ({ caret } = input);
    },
  });
  cells.sight = () => window.panes.map(({ cells }) => ({ sheet: index, ...cells })); // these are calculated first, and shown before the rest is
  const show = () => { painted.tiles.refresh(); painted = { ...painted }; };
  editor.on(({ document, ops }) => {
    cells.update(document, ops);
    void cells.finish(undefined, show).then(show);
  });

  const place = $derived(visibleParts(window, cell)[0]?.rect);
  const isHere = $derived(sheetOf(selection) === index); // or it is a formula that takes references from this sheet for another
  const ranges = $derived(areCells(selection) && isHere ? parseRanges(selection.ranges) : []);
  const spoken = $derived(isDrawn(selection) ? selection.drawings[0] : areCells(selection) && !editing ? { path: ['sheets', index, 'grid', active.row, active.column] } : undefined), follow = $derived(field && { field, place: spoken });
  const page = $derived(paintWindow(workbook, index, window, now, { ...painted, selection: ranges, over: marks, ...(areCells(selection) && isHere && { active }), ...(editing && isHere && { editing: active }) }));
  const access = $derived.by(() => { const shown = [workbook, index, window, now, { selection: ranges }] as const; return async () => (await import('@tensorworks-net/tenoffice/sheets/layout/access')).accessSheet(...shown); });
  const extent = $derived(extentOf(sheet, window));

  $effect(() => { // a picture may have been pasted into a workbook without any
    if (needsPainters(workbook, now)) void loadPainters(workbook).then((all) => { painters = all; });
  });
  $effect(() => {
    void page;
    void web.load().then(() => { ({ fonts } = web); });
  });
  // The field is where the cell or the caret is on the sheet, not in the window: so the browser scrolls there when that is out of sight.
  $effect(() => {
    if (caret) return input.place(x + caret.from[0] * scale, y + caret.from[1] * scale, (caret.to[1] - caret.from[1]) * scale);
    const { row, column } = inSight ?? active, at = cellRect(window.geometry, row, column), { cells: { x: left, y: top }, panes } = window, main = panes.at(-1)!.rect;
    input.place((left + at.x) * scale, (top + at.y) * scale, at.height * scale, { left: main.x * scale, top: main.y * scale, right: at.width * scale + 20, bottom: 20 });
  });
</script>

<div class="sheet">
<div class="window" bind:this={scroller} bind:clientWidth={width} bind:clientHeight={height} onscroll={({ currentTarget }) => { ({ scrollLeft: x, scrollTop: y } = currentTarget); }}>
  <div class="all" style:cursor onmousemove={(event) => { cursor = input.cursor(event); }} role="presentation" style:width="{extent.width * scale}px" style:height="{extent.height * scale}px" {@attach (all) => { const stop = input.listen(all); field = input.field; return stop; }}>
    <div class="seen" bind:this={seen}>
      <Page {page} {access} {follow} media={workbook.media} {fonts} {scale}>
        {#if caret}{#key caret}<svg class="caret"><line x1={caret.from[0] * scale} y1={caret.from[1] * scale} x2={caret.to[0] * scale} y2={caret.to[1] * scale} /></svg>{/key}{/if}
        {#if editing && place && isHere}
          <div class="cell" style:left="{place.x * scale}px" style:top="{place.y * scale}px" style:min-width="{place.width * scale}px" style:min-height="{place.height * scale}px">{editing.text.slice(0, editing.to)}<i></i>{editing.text.slice(editing.to)}</div>
        {/if}
      </Page>
    </div>
  </div>
</div>
<Tabs names={workbook.sheets.map(({ name }) => name)} {index} choose={(index) => { input.show(index); scroller.scrollTo(0, 0); }} />
</div>

<style>
  .sheet { display: grid; grid-template-rows: minmax(0, 1fr) auto; }
  .window { overflow: auto; }
  .all { position: relative; }
  .seen { position: sticky; top: 0; left: 0; width: fit-content; }
  .cell { position: absolute; box-sizing: border-box; padding: 0 2px; white-space: pre; font: 14.7px Calibri, Carlito, sans-serif; background: white; box-shadow: 0 0 0 2px #107c41; }
  .cell i { border-left: 1px solid black; margin-right: -1px; }
  .caret { position: absolute; inset: 0; width: 100%; height: 100%; overflow: visible; pointer-events: none; animation: blink 1s steps(1) 0.5s infinite; }
  .caret line { stroke: black; stroke-width: 1.5; }
  @keyframes blink { 50% { opacity: 0; } }
</style>
