// Makes src/ui/kit/icons from Tabler's icons, of which each file has those of one subject: a menu that is opened now and then
// brings its icons along. Of an icon only the lines are kept, as one path.
//
//   node tools/ui/icons.ts ../tensorworks/web/node_modules/@tabler/icons
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const GROUPS: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  base: {
    undo: 'arrow-back-up', redo: 'arrow-forward-up', dots: 'dots', plus: 'plus', minus: 'minus', check: 'check', close: 'x', search: 'search', down: 'chevron-down', up: 'chevron-up', left: 'chevron-left',
    right: 'chevron-right', customize: 'adjustments-horizontal', trash: 'trash', edit: 'pencil', copy: 'copy', cut: 'cut', paste: 'clipboard', print: 'printer', download: 'download', keys: 'keyboard', info: 'info-circle',
    grip: 'grip-vertical', reset: 'restore', zoomIn: 'zoom-in', zoomOut: 'zoom-out', fitWidth: 'arrows-horizontal', fitPage: 'maximize', actualSize: '=M5 9l3-2v10M12 10l0 .01M12 14l0 .01M16 9l3-2v10', eye: 'eye', eyeOff: 'eye-off', lock: 'lock', settings: 'settings', replace: 'replace', file: 'file', selectAll: 'select-all',
  },
  text: {
    bold: 'bold', italic: 'italic', underline: 'underline', strike: 'strikethrough', superscript: 'superscript', subscript: 'subscript', clear: 'clear-formatting', letterCase: 'letter-case', highlight: 'highlight',
    letter: 'letter-a', text: 'typography', size: 'text-size', larger: 'text-increase', smaller: 'text-decrease', alignLeft: 'align-left', alignCenter: 'align-center', alignRight: 'align-right', alignJustify: 'align-justified',
    bullets: 'list', numbers: 'list-numbers', outline: 'list-tree', indent: 'indent-increase', outdent: 'indent-decrease', lineSpacing: 'line-height', painter: 'paint', paragraph: 'pilcrow', link: 'link', unlink: 'unlink',
    styles: 'text-recognition', quote: 'quote', omega: 'omega', formula: 'math-function', dropCap: 'text-size', spacing: 'letter-spacing', capitals: 'letter-case-upper', eraser: 'eraser', language: 'language',
    pageColor: 'color-swatch', rtl: 'text-direction-rtl', ltr: 'text-direction-ltr',
  },
  insert: {
    picture: 'photo', pictureAdd: 'photo-plus', table: 'table', tableAdd: 'table-plus', shapes: 'triangle-square-circle', textBox: 'text-resize', chart: 'chart-bar', diagram: 'sitemap', comment: 'message', commentAdd: 'message-plus',
    symbol: 'omega', calendar: 'calendar', hash: 'hash', bookmark: 'bookmark', pageBreak: 'page-break', rule: 'separator-horizontal', header: 'layout-navbar', footer: 'layout-bottombar', note: 'superscript', fieldCode: 'braces',
    video: 'video', sound: 'volume', checkbox: 'checkbox', list: 'list-details', caption: 'tag', signature: 'signature', cover: 'book', smile: 'mood-smile', pen: 'pencil', marker: 'highlight', books: 'books',
  },
  mail: { merge: 'mail', field: 'braces', finish: 'mail-forward', letter: 'file-text', letters: 'files' },
  page: {
    page: 'file-text', margins: 'box-margin', landscape: 'rectangle', portrait: 'rectangle-vertical', columns: 'columns-2', section: 'section', watermark: 'droplet-half-2', borders: 'border-outer', lineNumbers: 'list-numbers',
    hyphens: 'separator', contents: 'list-search', index: 'abc', ruler: 'ruler-2', pageNumber: 'number', theme: 'palette', navigation: 'list-tree', wordCount: 'abacus', paper: 'dimensions', verticalAlign: 'layout-align-middle',
  },
  review: {
    track: 'pencil-check', accept: 'check', reject: 'x', acceptAll: 'checks', next: 'arrow-down', previous: 'arrow-up', resolve: 'circle-check', reply: 'arrow-back', protect: 'shield-lock', compare: 'git-compare', markup: 'versions',
  },
  table: {
    rowAbove: 'row-insert-top', rowBelow: 'row-insert-bottom', columnBefore: 'column-insert-left', columnAfter: 'column-insert-right', deleteRow: 'row-remove', deleteColumn: 'column-remove', deleteTable: 'table-off', merge: 'arrows-join',
    split: 'arrows-split', fill: 'bucket-droplet', borderAll: 'border-all', borderOuter: 'border-outer', borderInner: 'border-inner', borderTop: 'border-top', borderBottom: 'border-bottom', borderLeft: 'border-left',
    borderRight: 'border-right', borderNone: 'border-none', borderHorizontal: 'border-horizontal', borderVertical: 'border-vertical', top: 'align-box-center-top', middle: 'align-box-center-middle', bottom: 'align-box-center-bottom',
    header: 'table-row', fit: 'arrows-horizontal', evenColumns: 'layout-distribute-vertical', evenRows: 'layout-distribute-horizontal', sortUp: 'sort-ascending-letters', sortDown: 'sort-descending-letters', sum: 'sum',
    style: 'table-options', select: 'select', direction: 'text-orientation', shiftLeft: 'arrow-bar-to-left', shiftUp: 'arrow-bar-to-up', diagonal: 'line',
  },
  draw: {
    front: 'stack-front', back: 'stack-back', forward: 'stack-pop', backward: 'stack-push', alignLeft: 'layout-align-left', alignCenter: 'layout-align-center', alignRight: 'layout-align-right', alignTop: 'layout-align-top',
    alignMiddle: 'layout-align-middle', alignBottom: 'layout-align-bottom', spreadAcross: 'layout-distribute-vertical', spreadDown: 'layout-distribute-horizontal', group: 'box-multiple', ungroup: 'copy-minus', rotateLeft: 'rotate-2',
    rotateRight: 'rotate-clockwise-2', flipAcross: 'flip-vertical', flipDown: 'flip-horizontal', crop: 'crop', fill: 'bucket-droplet', line: 'border-style-2', width: 'line-dashed', effects: 'shadow', wrap: 'float-left', wrapInline: 'float-none',
    opacity: 'droplet-half-2', points: 'vector-bezier-2', alt: 'accessible', replace: 'photo-edit', rectangle: 'square', ellipse: 'circle', triangle: 'triangle', arrow: 'arrow-narrow-right', straight: 'line', diamond: 'square-rotated',
    star: 'star', hexagon: 'hexagon', callout: 'message-2', freehand: 'scribble', curve: 'vector-spline', connector: 'route', corrections: 'brightness', merge: 'layers-union', eraser: 'eraser', arrows: 'arrows-diagonal', dash: 'line-dashed',
    roundRectangle: 'square-rounded', duplicate: 'copy-plus', size: 'ruler-measure',
  },
  sheet: {
    currency: 'currency-dollar', percent: 'percentage', comma: '=M14 11a2 2 0 1 0 -2 2c1 0 2 -.4 2 .6c0 1.8 -1 3.2 -2.6 3.9', moreDecimals: 'decimal', fewerDecimals: '=M13.5 8a2 2 0 0 1 2 2v4a2 2 0 1 1 -4 0v-4a2 2 0 0 1 2 -2M5 16h.01', number: 'number-123', wrap: 'text-wrap', merge: 'arrows-join', filter: 'filter', filterOff: 'filter-off', sortUp: 'sort-ascending', sortDown: 'sort-descending',
    sum: 'sum', average: 'math-avg', count: 'tallymarks', functions: 'math-function', chart: 'chart-bar', chartLine: 'chart-line', chartPie: 'chart-pie', chartArea: 'chart-area', chartScatter: 'chart-dots', pivot: 'table-shortcut', freeze: 'snowflake',
    conditions: 'color-filter', validation: 'checklist', names: 'tag', sheetAdd: 'table-plus', hide: 'eye-off', show: 'eye', rowHeight: 'arrow-autofit-height', columnWidth: 'arrow-autofit-width', groupRows: 'list-tree', top: 'align-box-center-top',
    middle: 'align-box-center-middle', bottom: 'align-box-center-bottom', rotate: 'text-orientation', duplicates: 'copy-x', textToColumns: 'columns', table: 'table-options', slicer: 'filter-cog', sparkline: 'chart-sankey', goalSeek: 'target',
    recalculate: 'refresh', gridlines: 'grid-4x4', insertRow: 'row-insert-top', insertColumn: 'column-insert-left', deleteRow: 'row-remove', deleteColumn: 'column-remove', fillDown: 'arrow-bar-to-down', fillRight: 'arrow-bar-to-right',
    palette: 'palette', protect: 'shield-lock', precedents: 'arrow-ramp-right', dependents: 'arrow-ramp-left', traced: 'route', wrong: 'alert-triangle', calendar: 'calendar', clock: 'clock', fraction: 'math-1-divide-2', scientific: 'superscript', general: 'abc', accounting: 'coin', eraser: 'eraser', subtotal: 'list-tree',
  },
  visio: {
    pointer: 'pointer', hand: 'hand-stop', pencil: 'pencil', eraser: 'eraser', laser: 'focus-2', rectangle: 'square', ellipse: 'circle', diamond: 'square-rotated', line: 'line', arrow: 'arrow-narrow-right', text: 'letter-t',
    shapes: 'triangle-square-circle', stencil: 'layout-grid', grid: 'grid-dots', ruler: 'ruler-2', template: 'template', bring: 'file-import', send: 'file-export', stroke: 'circle', dashes: 'line-dashed', sharp: 'border-corner-square',
    round: 'border-corner-rounded', heads: 'arrows-diagonal', layers: 'stack-2', data: 'list-details', cells: 'math-function', container: 'layout-navbar', callout: 'bubble-text', arrange: 'sitemap', theme: 'palette', comment: 'message', edit: 'copy',
    order: 'stack-front', align: 'layout-align-left', pages: 'files', scale: 'dimensions', field: 'variable', straight: 'line', corners: 'corner-down-right', curved: 'vector-spline', connector: 'route', canvas: 'background', diagram: 'schema',
    scribble: 'scribble', lock: 'lock', find: 'search', web: 'world', pageAdd: 'file-plus', fitPage: 'box-margin', guides: 'border-inner', union: 'layers-union', intersect: 'layers-intersect', subtract: 'layers-subtract', combine: 'layers-difference',
    replace: 'replace', keys: 'keyboard', landscape: 'rectangle', portrait: 'rectangle-vertical', master: 'cube-plus', space: 'arrows-horizontal', list: 'layout-list',
  },
  slide: {
    slideAdd: 'layout-grid-add', layout: 'layout', present: 'player-play', presentHere: 'player-track-next', theme: 'palette', background: 'background', transition: 'transition-right', animate: 'sparkles', notes: 'notes', slides: 'presentation',
    size: 'dimensions', master: 'template', section: 'section', hide: 'eye-off', duplicate: 'copy-plus', footer: 'layout-bottombar', overview: 'layout-grid', next: 'arrow-right', previous: 'arrow-left', pointer: 'pointer', timer: 'clock',
    exit: 'door-exit', entrance: 'login', emphasis: 'star', path: 'route', trigger: 'click', order: 'arrows-sort', full: 'maximize',
  },
};

const from = process.argv[2];
if (!from) throw new Error('Say where @tabler/icons is');
const missing: string[] = [];

// What begins with = is a path of ours, where Tabler has nothing.
const pathOf = (name: string): string => {
  if (name.startsWith('=')) return name.slice(1);
  let svg = '';
  try { svg = readFileSync(join(from, 'icons/outline', `${name}.svg`), 'utf8'); } catch { missing.push(name); return ''; }
  if (/<(circle|rect|line|poly|ellipse|g)\b/.test(svg)) throw new Error(`${name} has more than paths`);
  return [...svg.matchAll(/<path d="([^"]+)" \/>/g)].map(([, d]) => d!.replace(/\s+/g, ' ').replace(/ ?([a-zA-Z]) ?/g, '$1').replace(/ -/g, '-')).join('');
};

for (const [group, icons] of Object.entries(GROUPS)) {
  const lines = Object.entries(icons).map(([name, tabler]) => `export const ${name} = '${pathOf(tabler)}';`);
  const text = `// Made by tools/ui/icons.ts from Tabler Icons (https://tabler.io/icons), MIT license, Copyright (c) 2020-2026 Paweł Kuna.\n// Lines of width 2 in a square of 24.\n${lines.join('\n')}\n`;
  if (!missing.length) writeFileSync(resolve(import.meta.dirname, '../../src/ui/kit/icons', `${group}.ts`), text);
}
if (missing.length) throw new Error(`Not among Tabler's: ${missing.join(', ')}`);
