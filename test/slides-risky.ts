// What a stranger could think of: whole by the model, and likely to go wrong. Each is put into a slide of its own by
// test/risky.corpus.ts. Loops that go by a step too small, counts too large, shares of nothing, names that are none.
import { createChart } from '../src/core/chart/create.ts';
import type { ChartSource } from '../src/core/chart/cells.ts';
import type { Chart, DataValue } from '../src/core/chart/model.ts';
import { chart, shape, table } from '../src/core/drawing/edit/index.ts';
import type { Drawing } from '../src/core/drawing/model.ts';
import type { RichText } from '../src/core/text/text.ts';
import type { Presentation, Slide, TimeNode } from '../src/slides/model.ts';

const FRAME = { x: 50, y: 50, width: 300, height: 200 }, RED = { rgb: 'FF0000' }, HUGE = 1e10, TINY = 1e-9, EXTRAS = ['', ' ', '<a/><b/>', '<a:effectDag/><b/>', '<a:defPPr/>'], NUMBERS = [0, -1, TINY, HUGE, -HUGE, 0.5];
type Case = readonly [name: string, slide: Partial<Slide>, rest?: Partial<Presentation>];
const said = (value: unknown): string => JSON.stringify(value)?.slice(0, 160) ?? 'nothing';
const on = (drawing: unknown): Partial<Slide> => ({ shapes: [{ id: '2', frame: FRAME, ...drawing as object } as Drawing] });
const each = <T>(values: readonly T[], make: (value: T) => object): object[] => values.map(make);

function* shapes(): Generator<Case> {
  const box = shape('rect', FRAME), text = (props: object, paragraph: object = {}, letters = 'Some words, and\ta few more of them'): RichText =>
    ({ blocks: [{ type: 'paragraph', props: paragraph, content: [{ text: letters, props }] }, { type: 'paragraph', props: paragraph, content: [{ text: 'more', props }] }] }) as RichText;
  const looks: object[] = [
    ...each(NUMBERS, (scaleX) => ({ fill: { type: 'image', media: 'p.png', tile: { scaleX, scaleY: scaleX } } })), ...each(NUMBERS, (x) => ({ fill: { type: 'image', media: 'p.png', tile: { x, y: x, align: 'x', flip: 'x' } } })),
    ...each(NUMBERS, (left) => ({ fill: { type: 'image', media: 'p.png', crop: { left, top: left, right: left, bottom: left } } })), { fill: { type: 'image', media: 'gone' } }, { fill: { type: 'image', media: '__proto__' } },
    { fill: { type: 'gradient', stops: [] } }, { fill: { type: 'gradient', stops: [{ at: 5, color: RED }, { at: -5, color: { theme: 'x' } }], path: 'x', focus: { left: HUGE, top: -HUGE, right: 0, bottom: 0 } } },
    ...each(NUMBERS, (angle) => ({ fill: { type: 'gradient', angle, stops: [{ at: 0, color: RED }, { at: 0, color: RED }], tile: { left: angle, top: angle, right: angle, bottom: angle } } })),
    { fill: { type: 'pattern', preset: '__proto__', foreground: { rgb: 'x' }, background: { indexed: HUGE } } }, { fill: { type: 'solid', color: { preset: 'constructor', changes: [['x', 5], ['lumMod', HUGE], ['hueOff', -HUGE]] } } },
    ...each(NUMBERS, (width) => ({ line: { fill: { type: 'solid', color: RED }, width, dash: 'dash', head: { type: 'arrow', width: 'x' }, tail: { type: 'oval' } } })),
    ...each([[], [0, 0], [TINY, TINY], [-1, 1], [1], [HUGE, TINY]], (dash) => ({ line: { fill: { type: 'solid', color: RED }, width: 1, dash } })), { line: { fill: { type: 'solid', color: RED }, width: 1, dash: '__proto__', compound: 'x', cap: 'x' } },
    ...each(NUMBERS, (blur) => ({ effects: { outerShadow: { color: RED, blur, distance: blur, direction: blur, scaleX: blur, skewX: 90 }, innerShadow: { color: RED, blur, distance: blur, direction: blur }, glow: { radius: blur, color: RED }, softEdge: { radius: blur }, blur: { radius: blur } } })),
    ...each(NUMBERS, (by) => ({ effects: { reflection: { blur: by, distance: by, direction: by, startOpacity: by, endOpacity: by, startAt: by, endAt: by, fadeDirection: by, scaleY: by } } })),
    { scene3d: '<a:scene3d xmlns:a="u"/><b/>' }, ...each(NUMBERS, (index) => ({ style: { fill: { index: Math.max(0, Math.min(index, 1e4)), color: RED }, line: { index: 9999 }, effect: { index: 9999 }, font: { role: 'x' } } })),
    ...each(['x', '__proto__', ''], (preset) => ({ geometry: { preset, adjust: { x: HUGE } } })), ...each(NUMBERS, (adj) => ({ geometry: { preset: 'star5', adjust: { adj, hf: adj, vf: adj } } })), ...each(NUMBERS, (adj) => ({ geometry: { preset: 'gear9', adjust: { adj1: adj, adj2: adj } } })),
    ...each([
      { paths: [] }, { paths: [{ commands: [] }] }, { paths: [{ width: 0, height: 0, commands: [['lineTo', 5, 5], ['close'], ['close']] }] }, { paths: [{ width: -5, height: TINY, commands: [['moveTo', 'a', 'b'], ['arcTo', HUGE, -5, HUGE, HUGE], ['arcTo', 0, 0, 5, HUGE]] }] },
      { guides: [['a', '*/ b 1 0'], ['b', '+- a 1 c'], ['c', 'x'], ['', ''], ['d', '?: a'], ['e', 'sqrt -1'], ['w', 'val 5']], paths: [{ commands: [['moveTo', 'a', 'c'], ['cubicTo', 'e', 'd', 'w', 'h', 'x', '__proto__']] }], textRect: { left: 'a', top: 'x', right: HUGE, bottom: -HUGE }, sites: [{ angle: 'x', x: 'a', y: 'b' }] },
    ], (custom) => ({ geometry: { custom } })),
    ...each(NUMBERS, (columns) => ({ body: { columns: Math.max(0, Math.min(columns, 1e4)), columnGap: columns, insetLeft: columns, insetTop: columns, rotation: columns }, text: text({}) })), { body: { anchor: 'x', direction: '__proto__', horizontalOverflow: 'x', warp: { preset: '__proto__' } }, text: text({}) },
    ...each(NUMBERS, (adj) => ({ body: { warp: { preset: 'textWave1', adjust: { adj1: adj, adj2: adj } } }, text: text({}) })), ...each(NUMBERS, (scale) => ({ body: { fit: { type: 'text', scale, spacing: scale } }, text: text({}) })), ...each(['vertical', 'rotated90', 'stacked'], (direction) => ({ body: { direction, columns: 3 }, text: text({}) })),
    ...each(NUMBERS, (size) => ({ text: text({ size }) })), ...each(NUMBERS, (by) => ({ text: text({ spacing: by, scale: by, raise: by, baseline: by, kerning: by }) })), { text: text({ underline: 'x', strike: 'x', caps: 'x', script: 'x', highlight: { theme: 'x' }, language: '__proto__', font: { latin: '' } }) },
    ...each(NUMBERS, (by) => ({ text: text({}, { defaultTabSize: by }) })), ...each(NUMBERS, (at) => ({ text: text({}, { tabs: [{ at }, { at, align: 'x', leader: 'x' }], indentStart: at, indentFirst: at, indentEnd: at }) })),
    ...each(NUMBERS, (by) => ({ text: text({}, { lineSpacing: { multiple: by }, spaceBefore: { lines: by } }) })), ...each(NUMBERS, (exactly) => ({ text: text({}, { lineSpacing: { exactly }, spaceBefore: exactly, spaceAfter: exactly }) })),
    ...each(['romanUpperPeriod', 'alphaLowerParen', 'arabicPeriod', 'chineseCountingPeriod', 'hebrewMinus', 'thaiAlphaPeriod', 'x', '__proto__'].flatMap((scheme) => [HUGE, -1, 0].map((start) => ({ scheme, start }))), (bullet) => ({ text: text({}, { bullet: { type: 'number', ...bullet } }) })),
    { text: text({}, { level: 1e4, bullet: { type: 'picture', picture: 'gone', size: { relative: HUGE } }, align: 'x' }) }, { text: text({}, {}, '\ud800 \u0000 \ufffe \u202e\u2067 ﷽') }, { text: { blocks: [] } }, { listStyle: { levels: [] }, text: text({}, { level: 3 }) },
    ...each(EXTRAS, (extra) => ({ extra, fill: { type: 'image', media: 'p.png', extra }, line: { width: 1, extra }, effects: { extra }, body: { extra }, listStyle: { levels: [], extra }, text: text({ extra, size: 9 }, { extra, level: 1 }) })),
    ...each(EXTRAS, (extra) => ({ type: 'picture', image: { type: 'image', media: 'p.png', extra }, media: { kind: 'video', media: 'p.png', extra }, extra })), ...each(EXTRAS, (extra) => ({ type: 'object', extra, image: { type: 'image', media: 'p.png' } })),
    ...each(NUMBERS, (width) => ({ frame: { ...FRAME, width, height: width }, text: text({}) })), ...each(NUMBERS, (rotation) => ({ frame: { x: rotation, y: rotation, width: 5, height: 5, rotation } })),
  ];
  for (const look of looks) yield [said(look), on({ ...box, ...look })];
}

function* tables(): Generator<Case> {
  const made = table(3, 3, FRAME) as Extract<Drawing, { type: 'table' }>, { rows, columns } = made.table, cell = rows[0]!.cells[0]!;
  const others: object[] = [
    { rows: [] }, { columns: [] }, { rows: [], columns: [] }, { rows: rows.map((row) => ({ ...row, cells: [] })) }, { rows: rows.map((row, i) => (i ? row : { ...row, cells: [{ ...cell, rowSpan: 1e4, columnSpan: 1e4 }] })) }, { rows: rows.map((row) => ({ ...row, cells: row.cells.map((one) => ({ ...one, merged: 'x' })) })) },
    ...each(NUMBERS, (width) => ({ columns: columns.map((one) => ({ ...one, width })), rows: rows.map((one) => ({ ...one, height: width })) })), { style: '__proto__' }, { ownStyle: { id: 'x', name: 'x', parts: { x: {}, whole: { fillStyle: { index: 9999 }, borderStyles: { left: { index: 9999 } } } } } },
  ];
  for (const other of others) yield [`table ${said(other)}`, on({ ...made, id: '2', frame: FRAME, table: { ...made.table, ...other } })];
}

function* charts(): Generator<Case> {
  const of4 = (...values: DataValue[]) => ({ values }), data: ChartSource = { categories: of4('a', 'b', 'c', 'd'), series: [{ name: of4('One'), values: of4(1, 2, 3, 4) }, { name: of4('Two'), values: of4(4, 3, 2, 5) }] }, of = (one: Chart): Partial<Slide> => on({ ...chart(one, FRAME), id: '2' });
  const axes: object[] = [
    ...each(NUMBERS, (majorUnit) => ({ majorUnit, minorUnit: majorUnit, minorGridlines: {}, minorTicks: 'cross' })), ...each(NUMBERS, (min) => ({ min, max: min })), { min: 5, max: 1 }, { min: -HUGE, max: HUGE, majorUnit: TINY }, ...each([...NUMBERS, 1, 1.000001], (logBase) => ({ logBase })), { logBase: 10, min: -5, max: 0 },
    ...each(NUMBERS, (by) => ({ labelEvery: Math.max(0, Math.min(by, 1e4)), tickEvery: Math.max(0, Math.min(by, 1e4)), labelOffset: by, gapWidth: by })), ...each(NUMBERS, (unit) => ({ displayUnits: { unit } })), { displayUnits: { unit: 'x' }, format: '[x', crossesAt: 'x', position: 'x', labels: 'x', majorTicks: 'x' },
    ...each(['days', 'months', 'x'], (unit) => ({ type: 'date', baseTimeUnit: unit, majorTimeUnit: unit, majorUnit: TINY, min: -HUGE, max: HUGE })), { type: 'x' }, { type: 'series' },
  ];
  const plots: object[] = [
    ...each(NUMBERS, (by) => ({ gapWidth: by, overlap: by, gapDepth: by, firstAngle: by, holeSize: by, secondSize: by, bubbleScale: by })), { type: 'x' }, { type: '__proto__' }, { grouping: 'x', shape: 'x' }, { splitBy: 'position', splitAt: HUGE }, { splitBy: 'custom', splitPoints: [0.5, -1, HUGE] }, { axes: [] }, { axes: ['x', 'x', 'x', 'x'] },
  ];
  const series: object[] = [
    ...each(['linear', 'exponential', 'logarithmic', 'polynomial', 'power', 'movingAverage', 'x'].flatMap((type) => [[0, 0], [1e4, 1e4], [2.5, 0.5]].map(([order, period]) => ({ type, order, period, forward: HUGE, backward: HUGE, showEquation: true }))), (line) => ({ trendlines: [line] })),
    ...each(['fixed', 'percentage', 'deviation', 'error', 'custom', 'x'], (amount) => ({ errorBars: [{ type: 'both', amount, value: -HUGE }, { type: 'x', direction: 'x', amount }] })), { values: { values: [] }, categories: { values: [] } }, { values: { values: ['x', null, 1e10, -1e10] } }, { values: { values: [1], formats: { 0: '[x' }, levels: [[]] } },
    { points: { x: {}, '-1': { explosion: HUGE }, 99999999: { explosion: -HUGE } }, labels: { showValue: true, position: 'x', points: { 5: { layout: { x: HUGE } } } } }, ...each(NUMBERS, (size) => ({ bins: { size } })), { bins: { count: 1e4 } }, { bins: { count: 0 } }, { bins: { underflow: HUGE, overflow: -HUGE } }, { subtotals: [HUGE, 0.5, -1], owner: HUGE },
    ...each(NUMBERS, (size) => ({ marker: { symbol: 'star', size }, smooth: true, explosion: size })), { marker: { symbol: 'x' } }, { plot: 'x' }, { index: 1e4 },
  ];
  const all: object[] = [
    ...each(NUMBERS, (by) => ({ view: { rotationX: by, rotationY: by, perspective: by, height: by, depth: by } })), { hiddenCategories: [0.5, -1, HUGE] }, { hiddenCategories: [0, 1, 2, 3] }, { language: 'x', style: HUGE, blanks: 'x' }, { series: [] }, { plots: [] }, { axes: [] }, { plots: [], series: [], axes: [] },
    ...each(NUMBERS, (x) => ({ plotArea: { layout: { x, y: x, width: x, height: x } }, legend: { position: 'x', layout: { x, y: x, width: x, height: x }, entries: { x: {}, 99: { hidden: true } } }, title: { layout: { x, y: x } } })), { shapes: [{ from: [HUGE, -HUGE], to: [], drawing: { type: 'shape', id: 'x' } }] }, { workbook: { media: 'gone' }, parts: { style: 'gone' } },
  ];
  for (const kind of ['column', 'line', 'scatter', 'pie', 'histogram', 'column3D', 'barOfPie', 'surface', 'radar', 'stockOpenHighLowClose', 'treemap', 'boxWhisker', 'waterfall'] as const) {
    const made = createChart(kind, data);
    for (const other of axes) if (made.axes.length) yield [`${kind}, axes ${said(other)}`, of({ ...made, axes: made.axes.map((one) => ({ ...one, ...other })) } as Chart)];
    for (const other of plots) yield [`${kind}, plots ${said(other)}`, of({ ...made, plots: made.plots.map((one) => ({ ...one, ...other })) } as Chart)];
    for (const other of series) yield [`${kind}, series ${said(other)}`, of({ ...made, series: made.series.map((one) => ({ ...one, ...other })) } as Chart)];
    for (const other of all) yield [`${kind}, ${said(other)}`, of({ ...made, ...other } as Chart)];
  }
}

function* timings(): Generator<Case> {
  const box = { ...shape('rect', FRAME), text: { blocks: [{ type: 'paragraph', props: {}, content: [{ text: 'Letters', props: {} }] }] } }, at = { shape: '2' };
  const nodes: object[] = [
    ...each(NUMBERS, (duration) => ({ type: 'animate', attribute: ['ppt_x'], from: 0, to: 1, duration, repeat: 'indefinite' })), ...each(NUMBERS, (repeat) => ({ type: 'rotate', by: 90, duration: TINY, repeat, autoReverse: true })), ...each(NUMBERS, (speed) => ({ type: 'scale', by: { x: 2, y: 2 }, duration: 1, speed, accelerate: speed, decelerate: speed })),
    ...each(NUMBERS, (delay) => ({ type: 'effect', effect: 'x(', duration: 1, start: [{ delay }], iterate: { by: 'letter', delay } })), ...each(NUMBERS, (share) => ({ type: 'effect', effect: 'fade', duration: share, iterate: { by: 'x', delay: { share } } })), { type: 'motion', path: 'M 0 0 L x A 5', duration: 1 }, { type: 'motion', path: '', duration: 1 },
    { type: 'animate', attribute: [], keyframes: [], duration: 1 }, { type: 'animate', attribute: ['ppt_x'], duration: 1, keyframes: [{ at: 5, formula: '((((' }, { at: -5, value: 'x', formula: '$/0' }, { at: 'indefinite' }] }, { type: 'color', to: { color: { theme: 'x' } }, by: { channels: [] }, duration: 1 }, { type: 'set', attribute: ['__proto__'], to: 'x' },
    ...each(EXTRAS, (extra) => ({ type: 'set', attribute: ['ppt_x'], to: '1', extra })),
    { type: 'parallel', timeFilter: 'x;0,0;;1e999,5', duration: 1, children: [{ type: 'set', attribute: ['ppt_y'], to: '#ppt_y*0/0' }] }, { type: 'command', command: { type: 'call', text: 'playFrom(' } }, { type: 'audio', media: { volume: HUGE, slides: -1 } },
  ];
  for (const node of nodes) {
    const effect = { target: { ...at, paragraphs: [5, 0], characters: [99, 1] }, ...node } as unknown as TimeNode, whole = { target: at, ...node } as unknown as TimeNode;
    const click: TimeNode = { type: 'parallel', start: [{ delay: 'indefinite' }], children: [{ type: 'parallel', children: [effect, whole] }] };
    yield [`plays ${said(node)}`, { ...on(box), timing: { root: { type: 'parallel', nodeType: 'tmRoot', children: [{ type: 'sequence', nodeType: 'mainSeq', children: [click] }] } } }];
  }
}

function* wholes(document: Presentation): Generator<Case> {
  const box = { ...shape('rect', FRAME), id: '2', text: { blocks: [{ type: 'paragraph', props: {}, content: [{ text: 'Letters', props: {} }] }] } }, WORDS = ['', 'x', '__proto__', '2020-13-45T99:99:99Z', '+275760-09-13T00:00:00.001Z', '../../x', 'a/b?c#d%'];
  const { layouts, masters, themes } = document, [master, theme, layout] = [masters, themes, layouts].map((all) => Object.keys(all)[0]!) as [string, string, string], bytes = new Uint8Array(3);
  const all = <T extends object>(record: Readonly<Record<string, T>>, change: object): Record<string, T> => Object.fromEntries(Object.entries(record).map(([key, one]) => [key, { ...one, ...change }]));
  const rest: object[] = [
    ...each(WORDS, (at) => ({ properties: { created: at, modified: at, printed: at, language: at, title: at, extra: '<x/>' } })), ...each([...NUMBERS, 1e300, '', true], (value) => ({ properties: { revision: typeof value === 'number' ? Math.max(-HUGE, Math.min(value, HUGE)) : 1, custom: { a: value, '': value, 'a"<': value } } })),
    ...each(NUMBERS, (width) => ({ width })), ...each(NUMBERS, (width) => ({ width, height: width })), ...each(NUMBERS, (notesWidth) => ({ notesWidth, notesHeight: notesWidth, firstSlideNumber: notesWidth })),
    { masterOrder: [] }, { masterOrder: ['x', master, master] }, { masters: all(masters, { layouts: [] }) }, { masters: all(masters, { layouts: ['x', '__proto__', layout, layout] }) }, { masters: all(masters, { theme: 'x', colorMap: { x: 'y', text1: '__proto__' } }) }, { layouts: all(layouts, { master: 'x', type: 'x' }) },
    { masters: all(masters, { titleStyle: { levels: [null, undefined, {}] }, bodyStyle: { levels: [] } }) }, { themes: all(themes, { fills: [], lines: [], effects: [], backgroundFills: [] }) }, { themes: all(themes, { colors: {} }) }, { themes: {} }, { masters: {} }, { layouts: {} }, { notesMaster: { theme: 'x', colorMap: {}, shapes: [] }, handoutMaster: { theme, colorMap: {}, shapes: [box] } },
    { sections: [{ id: '', name: '', slides: ['x', '256', '256'] }, { id: '', name: '', slides: ['256'] }] }, { customShows: [{ id: 'x', name: '', slides: ['x', '256'] }, { id: '-1', name: '', slides: [] }] }, { commentAuthors: { x: { name: '', color: HUGE }, '': { name: 'a', color: -0.5 } } },
    ...each([...NUMBERS, 1, 5], (perPage) => ({ print: { what: 'handouts', perPage }, show: { type: 'kiosk', restartAfter: perPage, slides: { from: perPage, to: -perPage }, penColor: { theme: 'x' } } })), ...each(['x', 'constructor'], (what) => ({ print: { what, colors: what }, show: { type: what, slides: { show: what } }, paragraphSpace: what, defaultTableStyle: what })),
    { guides: [{ direction: 'x', at: HUGE, color: { theme: 'x' } }], notesGuides: [{ direction: 'vertical', at: -HUGE }] }, { tableStyles: { x: { id: 'y', name: '', parts: {} } }, defaultTableStyle: 'x' }, ...each(EXTRAS, (extra) => ({ extra, defaultText: { levels: [], extra } })),
    ...each(WORDS, (name) => ({ media: { 'p.png': { type: name, data: bytes, name, relationships: [{ id: name, type: name, target: name }] }, [`${name}1`]: { type: 'image/png', data: bytes, name } } })),
    ...each([...WORDS, '/ppt/presentation.xml', 'ppt/presentation.xml', 'docProps/core.xml', '[Content_Types].xml', '_rels/.rels', '/'], (name) => ({ kept: { format: 'pptx', parts: { [name || 'empty']: { type: name, data: bytes, relationships: [{ id: 'rId1', type: name, target: name }], from: { source: name, id: 'rId1', type: name } } } } })),
    ...each(WORDS, (name) => ({ fonts: { [`${name}1`]: { alternative: name, panose: name, charset: name, family: name, pitch: name, embedded: { regular: name, x: 'p.png' } } } })),
  ];
  const slides: object[] = [
    ...each(['x', '__proto__', 'none', 'morph', 'push', 'wheel', 'random'], (type) => ({ transition: { type, options: { x: 'y', direction: 'x', spokes: 'x' }, speed: 'x' } })), ...each(NUMBERS, (by) => ({ transition: { type: 'fade', duration: by, after: by } })), { transition: { type: 'fade', sound: { media: 'gone' } } }, { transition: { type: 'x', extra: ' ' } },
    { background: { style: { index: 9999 } } }, { background: { style: { index: 1001, color: { theme: 'x' } } } }, { background: { fill: { type: 'image', media: 'gone' }, followsTitle: true, blackWhite: 'x' } }, { colorMap: { x: 'y' }, theme: { colors: {} } }, { layout: 'x' }, { layout: '__proto__' }, { extra: ' ' }, { extra: '<p:extLst/><x/>' },
    { notes: { shapes: [] } }, { notes: { shapes: [box, box], colorMap: {}, timing: {} } }, { shapes: [box, box, { ...box, id: '' }] }, { shapes: [{ ...box, placeholder: { type: 'x', index: HUGE } }, { ...box, placeholder: { type: '__proto__' } }] },
    ...each(WORDS, (date) => ({ comments: [{ id: date, author: date, date, x: HUGE, y: -HUGE, text: { blocks: [] }, parent: date, shape: date, characters: [9, 1] }, { id: '2', author: 'x', parent: '3', text: box.text }, { id: '3', author: 'x', parent: '2', text: box.text, extra: ' ' }] })),
  ];
  for (const one of rest) yield [`whole ${said(one)}`, { shapes: [box as Drawing], notes: { shapes: [box as Drawing] } }, one];
  for (const one of slides) yield [`slide ${said(one)}`, { shapes: [box as Drawing], ...one }];
}

export function* risky(document: Presentation): Generator<Case> { yield* wholes(document); yield* shapes(); yield* tables(); yield* timings(); yield* charts(); }
