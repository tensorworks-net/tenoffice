// Generated PowerPoint edge cases for slides.ps1. No input files, links to other documents or active content.
import './steady.ts';
import { applyAll } from '../../src/core/document/op.ts';
import { insertDiagram } from '../../src/core/drawing/edit/diagram/index.ts';
import type { GeometryCommand, Placeholder, TextField, TextMath } from '../../src/core/drawing/model.ts';
import { encodePng } from '../../src/core/image/png.ts';
import { Package } from '../../src/core/package/opc.ts';
import { child, elements } from '../../src/core/package/xml.ts';
import { embedded, paragraph, richText, run } from '../../src/core/text/text.ts';
import { emu } from '../../src/core/units.ts';
import { createWorkbook, write as writeWorkbook } from '../../src/sheets/index.ts';
import { cell, table } from '../../src/slides/content.ts';
import { createPresentation, read, write, type Frame, type Presentation, type Shape } from '../../src/slides/index.ts';

const files: string[] = [];
async function sample(name: string, deck: Presentation, format: 'ppt' | 'pptx' = 'pptx') {
  const data = Buffer.from(await write(deck, format)).toString('base64');
  files.push(JSON.stringify({ name, format, slides: deck.slides.length, data }));
}

const blank = createPresentation(), first = blank.slides[0]!, masterId = blank.masterOrder[0]!;
const master = blank.masters[masterId]!, layout = blank.layouts[first.layout]!;
const box: Frame = { x: 60, y: 60, width: 100, height: 50 };
const rect = (id: string): Shape => ({ type: 'shape', id, name: 'Box ' + id, frame: box, geometry: { preset: 'rect' }, fill: { type: 'solid', color: { rgb: '008080' } } });
const throughOdp = async (deck: Presentation) => read(await write(deck, 'odp'));
await sample('blank-via-odp', await throughOdp(blank));
// The third axis of an ODF scatter chart has no counterpart in ChartML.
const scatter: Presentation = { ...blank, slides: [{ ...first, shapes: [{
  type: 'chart', id: '2', name: 'Points', frame: { x: 35, y: 35, width: 560, height: 360 },
  chart: {
    plots: [{ id: 'p', type: 'scatter', scatterStyle: 'lineMarker', threeD: true, axes: ['x', 'y', 'z'] }],
    axes: [
      { id: 'x', type: 'value', position: 'bottom', crosses: 'y' },
      { id: 'y', type: 'value', position: 'left', crosses: 'x' },
      { id: 'z', type: 'series', crosses: 'x' },
    ],
    view: { rotationX: 20, rotationY: 10 },
    series: [{ plot: 'p', index: 0, categories: { values: [1, 2, 3, 4] }, values: { values: [2.1, 4, 2.7, 6] } }],
  },
}] }] };
await sample('scatter-direct', scatter);
await sample('scatter-odp', await throughOdp(scatter));
// Two nested boxes with unused room. PowerPoint fits the PPT groups to their contents.
const corner = (id: string): Shape => ({ ...rect(id), frame: { x: 0, y: 0, width: 30, height: 12 } });
const nested: Presentation = { ...blank, slides: [{ ...first, shapes: [{
  type: 'group', id: '2', frame: { x: 140, y: 190, width: 600, height: 125 },
  inner: { x: 0, y: 0, width: 280, height: 180 }, children: [corner('3'), {
    type: 'group', id: '4', frame: { x: 40, y: 20, width: 170, height: 140, rotation: 60, flipH: true },
    inner: { x: 0, y: 0, width: 250, height: 175 }, children: [corner('5'), {
      ...rect('6'), textBox: true, frame: { x: 120, y: 80, width: 57, height: 32 },
      body: { insetLeft: 8, insetTop: 4, insetRight: 2, insetBottom: 2, anchor: 'top', fit: { type: 'none' }, wrap: false },
      text: richText([paragraph([run('Office', { font: { latin: 'Arial' }, size: 18 })])]),
    }],
  }],
}] }] };
for (const format of ['ppt', 'pptx'] as const) await sample('nested-' + format, nested, format);
// At a shared edge a cell that starts partway along a merge takes over the line.
const border = (rgb: string) => ({ width: 6, fill: { type: 'solid', color: { rgb } } } as const);
const cells = { style: 'No Style, No Grid', rowHeight: 60 };
const transparent = cell('', { fill: { type: 'none' } });
await sample('table-background', await throughOdp({ ...blank, slides: [{ ...first, shapes: [{
  id: '2', ...table([
    [transparent, ''], ['', cell('', { fill: { type: 'solid', color: { rgb: 'FF0000' } } })],
  ], { ...cells, frame: { x: 100, y: 100, width: 200 }, fill: { type: 'solid', color: { rgb: '0070C0' } } }),
}] }] }));
await sample('merged-borders', { ...blank, slides: [{ ...first, shapes: [
  { id: '2', ...table([
    [cell('', { span: 3, borders: { bottom: border('FF0000') } })],
    ['', cell('', { borders: { top: border('0000FF') } }), ''],
  ], { ...cells, frame: { x: 100, y: 100, width: 300 } }) },
  { id: '3', ...table([
    [cell('', { rowSpan: 3, borders: { right: border('FF0000') } }), ''],
    [null, cell('', { borders: { left: border('0000FF') } })], [null, ''],
  ], { ...cells, frame: { x: 500, y: 100, width: 200 } }) },
] }] });
// The legacy ruler stores the first-line position relative to the frame. Both here are negative.
await sample('hanging-ppt', { ...blank, slides: [27, 0].map((indentStart, i) => ({
  ...first, id: String(256 + i), shapes: [{
    type: 'shape', id: '2', textBox: true, geometry: { preset: 'rect' },
    frame: { x: 100, y: 100, width: 220, height: 300 }, body: { insetLeft: 0 },
    text: richText([paragraph([run('A long line that wraps in a bulleted paragraph', { size: 16, font: { latin: 'Arial' } })],
      { indentStart, indentFirst: -42.5, bullet: { type: 'character', text: '•' } })]),
  }],
})) }, 'ppt');
// An embedded workbook with no picture needs an empty preview to open in PowerPoint.
const workbook = createWorkbook({ sheets: [{ name: 'Probe', rows: [['Test', 17]] }] });
await sample('embedded-sheet', {
  ...blank,
  slides: [{ ...first, shapes: [{ type: 'object', id: '2', name: 'Embed', frame: box, data: 'sheet.xlsx', program: 'Excel.Sheet.12' }] }],
  media: { 'sheet.xlsx': { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', data: await writeWorkbook(workbook, 'xlsx') } },
});
for (const format of ['ppt', 'pptx'] as const) {
  const transitions = [
    { type: 'cut', speed: 'fast' }, { type: 'cut', speed: 'slow', options: { thruBlk: '1' } }, { type: 'none', after: 2.5, speed: 'medium' },
  ] as const;
  await sample('cuts-' + format, { ...blank, slides: transitions.map((transition, i) => ({ ...first, id: String(256 + i), transition })) }, format);
}

// PowerPoint rejects a connector with custom geometry, even for a straight line.
const routes: readonly (readonly GeometryCommand[])[] = [
  [['moveTo', 0, 0], ['lineTo', 200, 100]],
  [['moveTo', 0, 0], ['lineTo', 0, -30], ['lineTo', 80, -30], ['lineTo', 80, 130], ['lineTo', 200, 130], ['lineTo', 200, 100]],
  [['moveTo', 0, 0], ['cubicTo', 120, 0, 200, 40, 200, 100]],
];
await sample('connectors', { ...blank, slides: routes.map((commands, i) => ({
  ...first, id: String(256 + i), shapes: [
    rect('2'), { ...rect('3'), frame: { ...box, x: 360, y: 160 } },
    { type: 'shape', id: '4', frame: { x: 160, y: 85, width: 200, height: 100 },
      geometry: { custom: { paths: [{ width: 200, height: 100, fill: 'none', commands }] } },
      connector: { start: { shape: '2', site: 3 }, end: { shape: '3', site: 1 } }, line: { fill: { type: 'solid', color: { rgb: '002020' } }, width: 2 } },
  ],
})) });

// In a picture placeholder one path can contain overlapping contours. PowerPoint
// leaves their overlap transparent and also skips paths marked with no fill.
const pixel = { type: 'image/png', data: encodePng({ width: 1, height: 1, data: new Uint8Array([221, 0, 0, 255]) }) };
const patch = (x: number, width: number): GeometryCommand[] => [
  ['moveTo', x, 0], ['lineTo', x + width, 0], ['lineTo', x + width, 200], ['lineTo', x, 200], ['close'],
];
const frame = { x: 45, y: 45, width: 350, height: 230 };
const holder = { id: '3', frame, placeholder: { type: 'picture', index: 100 }, geometry: {
  custom: { paths: [{ ...frame, commands: [...patch(0, 200), ...patch(130, 170)] }] },
} } as const;
const image = { type: 'image', media: 'pixel' } as const;
const clipped = await throughOdp({ ...blank, media: { pixel }, slides: [
  { ...first, shapes: [{ ...holder, type: 'shape', fill: { type: 'solid', color: { rgb: 'DD0000' } } }] },
  { ...first, id: '257', shapes: [{ ...holder, type: 'shape', fill: image, text: richText('A caption') }] },
] });
const separate = { custom: { paths: [{ ...frame, commands: patch(0, 100) }, { ...frame, commands: patch(120, 180), fill: 'none' }] } } as const;
await sample('picture-clips', { ...clipped, media: { ...clipped.media, pixel }, slides: [
  ...clipped.slides, { ...clipped.slides[0]!, id: '258', shapes: [{ ...holder, type: 'picture', image, geometry: separate }] },
] });

// The PresentationML schema accepts the whole list in all six locations. PowerPoint has a different list for each.
const types: readonly Placeholder['type'][] = ['title', 'centeredTitle', 'subtitle', 'body', 'object', 'chart', 'table', 'clipArt',
  'diagram', 'media', 'picture', 'slideImage', 'date', 'footer', 'header', 'slideNumber'];
for (const type of types) {
  const shapes: Shape[] = [{ ...rect('7'), placeholder: { type, index: 1 }, body: {}, text: richText('Example') }];
  const notes = { theme: master.theme, colorMap: master.colorMap, shapes };
  await sample('slide-' + type, { ...blank, slides: [{ ...first, shapes }] });
  await sample('layout-' + type, { ...blank, layouts: { ...blank.layouts, [first.layout]: { ...layout, shapes } } });
  await sample('master-' + type, { ...blank, masters: { [masterId]: { ...master, shapes } } });
  await sample('notes-' + type, { ...blank, slides: [{ ...first, notes: { shapes } }] });
  await sample('notes-master-' + type, { ...blank, notesMaster: notes });
  await sample('handout-' + type, { ...blank, handoutMaster: notes });
}

// A single off-slide shape can make a deck unreadable. Groups have a second coordinate system.
const values = [1270000, 2147482688, 2147483647, 2147483648, 2147484275, 3000000000, -2147482688, -2147483648, -2147484275, -3000000000];
for (const inner of [false, true]) for (const size of [false, true]) {
  const shapes = values.map((value, i) => {
    const n = emu(value), id = String(i + 2);
    const frame = size ? { ...box, width: n, height: n } : { ...box, x: n, y: n };
    return inner ? { type: 'group' as const, id, frame: box, inner: frame, children: [rect(String(i + 20))] } : { ...rect(id), frame };
  });
  await sample('bounds-' + (inner ? 'inner-' : '') + (size ? 'size' : 'position'), { ...blank, slides: [{ ...first, shapes }] });
}

// A link to a named drawing in Impress must lead to its slide in PowerPoint.
const text = richText([paragraph([{ text: 'Back', props: { link: { anchor: 'Box 2' } } }])]);
const linked = await throughOdp({ ...blank, slides: [
  { ...first, shapes: [rect('2'), { ...rect('3'), frame: { ...box, x: 200 } }] },
  { ...first, id: '300', shapes: [{ ...rect('2'), name: 'Click', link: { anchor: 'Box 3' } }, { ...rect('3'), name: 'Text', frame: { ...box, x: 200 }, text, body: {} }] },
] });
for (const format of ['ppt', 'pptx'] as const) await sample('links-' + format, linked, format);

// PowerPoint displays the saved values for fields specific to Impress.
const field = (field: string, text: string) => embedded({ type: 'field', field, text } as TextField);
const label = richText([paragraph([field('slidename', 'Old'), run('/'), field('slidecount', '0'), run('/'), field('author', 'Editor'), run('/'), field('file3', 'Deck.odp')])]);
const deck = await throughOdp({ ...blank, slides: [{ ...first, shapes: [{ ...rect('7'), text: label, body: {}, frame: { ...box, width: 600 } }] }] });
await sample('fields', { ...deck, slides: [{ ...deck.slides[0]!, name: 'Overview' }, { ...deck.slides[0]!, id: '300', shapes: [] }] });

// PowerPoint reads editable SmartArt labels from the data, even when only the preview has the words.
const start = { ...blank, slides: [{ ...first, shapes: [] }] };
const points = ['Top', 'East', 'West'].map((name, i) => ({ id: '{' + crypto.randomUUID().toUpperCase() + '}', level: i ? 1 : 0, text: richText(name) }));
const inserted = insertDiagram(start, ['slides', 0, 'shapes'], { ...box, width: 400, height: 300 }, { layout: 'hierarchy1' }, points);
const diagram = applyAll(start, inserted.ops), file = Package.read(await write(diagram, 'pptx'));
const data = file.names.find((name) => name.includes('/diagrams/data'))!, root = file.xml(data)!, list = child(root, 'dgm:ptLst')!;
const missing = elements(list, 'dgm:pt').map((point) => point.attributes['type'] ? point : {
  ...point, children: elements(point).filter((one) => one.name !== 'dgm:t'),
});
file.set(data, file.type(data), { ...root, children: root.children.map((node) => node === list ? { ...list, children: missing } : node) });
await sample('diagram-labels', await read(file.write()));

// A formula in one of those points should survive PowerPoint's own save, too.
const math: TextMath = { type: 'math', omml: '<m:oMath><m:r><m:t>x=5</m:t></m:r></m:oMath>' };
const path = [...inserted.selection.diagram.path, 'content', 'points', 1, 'text'];
await sample('diagram-formula', applyAll(diagram, [{ path, set: richText([paragraph([run('Area '), embedded(math)])]) }]));

process.stdout.write(files.join('\n') + '\n');
