// Shapes as OpenDocument has them: what they look like, written and read again. Documents and sheets share all of it.
import { describe, expect, test } from 'vitest';
import type { Drawing, Fill, Shape, ShapeLook } from '../../core/drawing/model.ts';
import { encodePng } from '../../core/image/png.ts';
import { readZip } from '../../core/package/zip.ts';
import { paragraph, plainText, richText, run, type Paragraph } from '../../core/text/text.ts';
import { createPresentation } from '../create.ts';
import type { Presentation } from '../model.ts';
import { pptx } from '../pptx/index.ts';
import { fodp, odp } from './index.ts';

const FRAME = { x: 50, y: 40, width: 200, height: 100 }, PIXEL = { type: 'image/png', data: encodePng({ width: 10, height: 10, data: new Uint8Array(400).fill(99) }) };
const red = { rgb: 'FF0000' }, blue = { rgb: '0000FF' }, green = { rgb: '00FF00' };
const again = async (...shapes: Drawing[]): Promise<readonly Drawing[]> => {
  const start = createPresentation(), presentation: Presentation = { ...start, media: { ...start.media, pixel: PIXEL }, slides: [{ ...start.slides[0]!, shapes }] };
  return (await odp.read!(await odp.write!(presentation))).slides[0]!.shapes;
};
const shape = (look: Partial<Shape> = {}, id = '2'): Shape => ({ type: 'shape', id, frame: FRAME, geometry: { preset: 'rect' }, ...look });
const lookOf = async (look: Partial<Shape>): Promise<ShapeLook & Pick<Shape, 'frame' | 'body'>> => (await again(shape(look)))[0] as Shape;

describe('fills', () => {
  const same = (name: string, fill: Fill): void => test(name, async () => expect((await lookOf({ fill })).fill).toMatchObject(fill));
  same('one color, half transparent', { type: 'solid', color: { ...red, changes: [['alpha', 0.5]] } });
  same('a linear gradient of three colors', { type: 'gradient', angle: 90, stops: [{ at: 0, color: red }, { at: 0.3, color: green }, { at: 1, color: blue }] });
  const faint = { ...red, changes: [['alpha', 0.2]] } as const;
  same('a sharp transition in color and opacity', { type: 'gradient', angle: 0, stops: [{ at: 0, color: faint }, { at: 0.5, color: faint }, { at: 0.5, color: blue }, { at: 1, color: blue }] });
  same('a sharp transition in a radial gradient', { type: 'gradient', path: 'circle', stops: [{ at: 0, color: blue }, { at: 0.5, color: blue }, { at: 0.5, color: faint }, { at: 1, color: faint }] });
  same('a round gradient', { type: 'gradient', path: 'circle', focus: { left: 0.5, top: 0.5, right: 0.5, bottom: 0.5 }, stops: [{ at: 0, color: red }, { at: 1, color: blue }] });
  same('none', { type: 'none' });
  test('a color of the theme with its changes', async () => {
    const { fill } = await lookOf({ fill: { type: 'solid', color: { theme: 'accent1', changes: [['lumMod', 0.75]] } } });
    expect(fill).toMatchObject({ type: 'solid', color: { theme: 'accent1', changes: [['lumMod', 0.75]] } });
  });
  test('a picture, stretched or in tiles', async () => {
    const [stretched, tiled] = await again(shape({ fill: { type: 'image', media: 'pixel' } }), shape({ fill: { type: 'image', media: 'pixel', tile: { align: 'tl' } } }, '3')) as Shape[];
    expect(stretched!.fill).toMatchObject({ type: 'image' });
    expect(stretched!.fill).not.toHaveProperty('tile');
    expect(tiled!.fill).toHaveProperty('tile');
  });
  test('a picture cut to size, and tiles that begin elsewhere', async () => {
    const crop = { left: 0.2, top: 0, right: 0.1, bottom: 0.5 }, tile = { align: 'tl', x: 3, y: -1.5, scaleX: 2 };
    expect((await lookOf({ fill: { type: 'image', media: 'pixel', crop } })).fill).toMatchObject({ type: 'image', crop });
    expect((await lookOf({ fill: { type: 'image', media: 'pixel', tile } })).fill).toMatchObject({ type: 'image', tile });
  });
  test('a picture in a part of the shape is at the side or in the middle, whichever is nearest', async () => {
    const inset = async (left: number, right: number) => (await lookOf({ fill: { type: 'image', media: 'pixel', stretch: { left, top: 0.25, right, bottom: 0.25 } } })).fill;
    const found = (left: number, right: number) => ({ type: 'image', stretch: { left, top: 0.25, right, bottom: 0.25 } });
    expect(await Promise.all([inset(0, 0.4), inset(0.2, 0.2), inset(0.4, 0), inset(0.18, 0.22)])).toMatchObject([found(0, 0.4), found(0.2, 0.2), found(0.4, 0), found(0.2, 0.2)]);
  });
  test('a cropped picture in another outline than a rectangle', async () => {
    const crop = { left: 0.25, top: 0.1, right: 0.25, bottom: 0.1 }, [found] = await again({ type: 'picture', id: '2', frame: FRAME, geometry: { preset: 'ellipse' }, image: { type: 'image', media: 'pixel', crop } });
    expect(found).toMatchObject({ geometry: { preset: 'ellipse' }, fill: { type: 'image', crop } });
  });
  same('a pattern of lines', { type: 'pattern', preset: 'wdUpDiag', foreground: red, background: blue });
  same('a pattern of dots', { type: 'pattern', preset: 'pct20', foreground: red, background: { ...blue, changes: [['alpha', 0.4]] } });
});

test('whoever saves is told what the file will not have', async () => {
  const warnings: string[] = [], start = createPresentation(), link = { url: 'https://example.com', tooltip: 'There' }, gradient = { type: 'gradient', stops: [{ at: 0, color: red }, { at: 1, color: blue }] } as const;
  const write = async (...shapes: Drawing[]): Promise<readonly string[]> => {
    warnings.length = 0;
    await odp.write!({ ...start, slides: [{ ...start.slides[0]!, shapes }] }, { onWarning: ({ message }) => { warnings.push(message); } });
    return [...warnings];
  };
  expect(await write(shape({ fill: gradient, line: { fill: { type: 'solid', color: red } }, effects: { glow: { radius: 3, color: red } }, link: { url: 'https://example.com' } }))).toEqual([]);
  expect(await write(shape({ line: { fill: gradient } }), shape({ line: { fill: gradient } }, '3'))).toEqual(['Gradients, patterns and pictures of lines are written as one color']);
  const text = richText([paragraph([run('One')])]), filled = { type: 'solid', color: red } as const;
  expect(await write(shape({ text, fill: filled, body: { warp: { preset: 'textWave1' } } }))).toEqual(['The fill and the outline of shapes with WordArt are left out']);
  expect(await write(shape({ text, body: { direction: 'stacked' } }))).toEqual(['Letters that stand on top of each other are turned, as in other text that runs down']);
  expect(await write(shape({ link }))).toEqual(['What the links of shapes show when they are pointed at is left out']);
  expect(await write({ type: 'group', id: '5', frame: FRAME, inner: FRAME, children: [shape({ text: richText([paragraph([run('One', { fill: gradient })])]) })] })).toEqual(['Gradients, patterns, glows and reflections of letters are left out']);
});

test('what is mirrored stays so, and a text upside down is one in LibreOffice too', async () => {
  const flips = async (drawing: Partial<Shape>) => { const [found] = await again(shape({ textBox: true, text: richText('One'), ...drawing })); return found; }, turned = { ...FRAME, flipV: true };
  expect(await flips({ frame: { ...FRAME, flipH: true } })).toMatchObject({ textBox: true, frame: { flipH: true } });
  expect(await flips({ frame: turned })).toMatchObject({ geometry: { preset: 'rect' }, frame: { flipV: true } });
  const [picture] = await again({ type: 'picture', id: '2', frame: turned, image: { type: 'image', media: 'pixel' } });
  expect(picture).toMatchObject({ type: 'picture', frame: { flipV: true } });
});

test('lines with dashes, ends and corners', async () => {
  const line = { fill: { type: 'solid', color: blue }, width: 3, cap: 'round', join: 'bevel', head: { type: 'oval' }, tail: { type: 'triangle' } } as const;
  const back = (await lookOf({ geometry: { preset: 'line' }, line: { ...line, dash: [4, 3] } })).line;
  expect(back).toMatchObject(line);
  expect(back!.dash).toEqual([4, 3]);
});

test('letters that cast a shadow', async () => {
  const text = { blocks: [paragraph([{ text: 'a', props: { effects: { outerShadow: { color: { rgb: '000000' }, blur: 3, distance: 3, direction: 45 } } } }, { text: 'b', props: {} }])] };
  const [back] = await again(shape({ text }));
  expect(((back as Shape).text!.blocks[0] as Paragraph).content).toMatchObject([{ text: 'a', props: { shadow: true } }, { text: 'b', props: {} }]);
});

test('shadows, glow and soft edges', async () => {
  const effects = { outerShadow: { color: { rgb: '000000', changes: [['alpha', 0.4]] }, blur: 4, distance: 5, direction: 45 } } as const;
  const { outerShadow } = (await lookOf({ fill: { type: 'solid', color: red }, effects })).effects!;
  expect(outerShadow).toMatchObject({ blur: 4, color: { rgb: '000000', changes: [['alpha', 0.4]] } });
  expect([outerShadow!.distance, outerShadow!.direction].map((value) => Math.round(value))).toEqual([5, 45]);
  expect((await lookOf({ effects: { glow: { radius: 6, color: green } } })).effects).toMatchObject({ glow: { radius: 6 } });
  expect((await lookOf({ effects: { softEdge: { radius: 7 } } })).effects).toMatchObject({ softEdge: { radius: 7 } });
});

test('boxes that are turned and mirrored', async () => {
  const frame = { ...FRAME, rotation: 30, flipH: true }, back = (await lookOf({ frame, geometry: { preset: 'rightArrow' } })).frame!;
  expect([back.x, back.y, back.width, back.height, back.rotation].map((value) => Math.round(value! * 10) / 10)).toEqual([50, 40, 200, 100, 30]);
  expect(back.flipH).toBe(true);
});

test('presets with their adjustments, and shapes of their own', async () => {
  expect((await lookOf({ geometry: { preset: 'roundRect', adjust: { adj: 30000 } } })).geometry).toMatchObject({ preset: 'roundRect', adjust: { adj: 30000 } });
  const custom = { paths: [{ width: 100, height: 100, commands: [['moveTo', 0, 0], ['lineTo', 100, 50], ['cubicTo', 80, 60, 60, 80, 0, 100], ['close']] }] } as const;
  const { geometry } = await lookOf({ geometry: { custom } });
  expect(geometry && 'custom' in geometry && geometry.custom.paths[0]!.commands.map(([name]) => name)).toEqual(['moveTo', 'lineTo', 'cubicTo', 'close']);
});

test('where text stands in its shape', async () => {
  const body = { insetLeft: 1, insetTop: 2, insetRight: 3, insetBottom: 4, anchor: 'bottom', fit: { type: 'shape' } } as const;
  expect((await lookOf({ body, text: richText('a') })).body).toMatchObject(body);
});

test('groups keep their parts in place', async () => {
  const group: Drawing = { type: 'group', id: '5', name: 'Both', frame: { x: 100, y: 100, width: 200, height: 100 }, inner: { x: 0, y: 0, width: 400, height: 200 }, children: [shape({ frame: { x: 0, y: 0, width: 100, height: 100 } }), shape({ frame: { x: 300, y: 100, width: 100, height: 100 } }, '3')] };
  const [back] = await again(group);
  expect(back).toMatchObject({ type: 'group', name: 'Both', children: [{ type: 'shape' }, { type: 'shape' }] });
  const { frame, inner, children } = back as Extract<Drawing, { type: 'group' }>, scale = frame!.width / inner.width;
  expect(children.map((child) => [Math.round(frame!.x + (child.frame!.x - inner.x) * scale), Math.round(child.frame!.width * scale)])).toEqual([[100, 50], [250, 50]]);
});

test('connectors stay joined to their shapes', async () => {
  const line = shape({ geometry: { preset: 'bentConnector3' }, connector: { start: { shape: '2', site: 3 }, end: { shape: '3', site: 1 } }, line: { fill: { type: 'solid', color: red }, width: 1 } }, '4');
  const [first, second, joint] = await again(shape(), shape({ frame: { ...FRAME, x: 400 } }, '3'), line);
  expect(joint).toMatchObject({ connector: { start: { shape: first!.id, site: 3 }, end: { shape: second!.id, site: 1 } } });
});

test('automatic glue uses the endpoint even when the target comes later, and explicit sites win', async () => {
  const line = shape({ frame: { x: 250, y: 90.01, width: 150, height: 50 }, geometry: { preset: 'bentConnector3' },
    connector: { start: { shape: '2', site: 0 }, end: { shape: '3', site: 0 } } }, '4');
  const start = createPresentation(), shapes = [line, shape(), shape({ frame: { ...FRAME, x: 400, y: 90 } }, '3')];
  const file = new TextDecoder().decode(await fodp.write!({ ...start, slides: [{ ...start.slides[0]!, shapes }] }));
  for (const explicit of [true, false]) {
    const xml = file.replace(/ draw:start-glue-point="\d+"/, '').replace(/ draw:end-glue-point="\d+"/, explicit ? '$&' : '');
    const opened = await fodp.read!(new TextEncoder().encode(xml));
    for (const doc of [opened, await odp.read!(await odp.write!(opened)), await pptx.read!(await pptx.write!(opened))]) {
      const [connector, a, b] = doc.slides[0]!.shapes;
      expect(connector).toMatchObject({ connector: { start: { shape: a!.id, site: 3 }, end: { shape: b!.id, site: explicit ? 0 : 1 } } });
    }
  }
});

test('vertical clipping keeps text beyond the edge available for editing', async () => {
  const text = richText([paragraph('Visible'), paragraph('Beyond')]);
  const clipped = shape({ text, frame: { ...FRAME, height: 30 }, body: { verticalOverflow: 'clip' } });
  const [back, normal] = await again(clipped, shape({ text }, '3')) as Shape[];
  expect(back!.body?.verticalOverflow).toBe('clip');
  expect(plainText(back!.text!)).toContain('Beyond');
  expect(normal!.body?.verticalOverflow).toBeUndefined();
});

test('a labelled connector that doubles back keeps its path endpoints and both attachments', async () => {
  const paths = [{ width: 200, height: 100, fill: 'none', commands: [
    ['moveTo', 0, 20], ['lineTo', 0, 0], ['lineTo', 80, 0], ['lineTo', 80, 100], ['lineTo', 200, 100], ['lineTo', 200, 80],
  ] }] as const;
  const line = shape({ geometry: { custom: { paths } }, connector: { start: { shape: '2', site: 0 }, end: { shape: '3', site: 2 } }, text: richText('Next') }, '4');
  const blank = createPresentation(), slides = [{ ...blank.slides[0]!, shapes: [line, shape(), shape({}, '3')] }];
  const saved = await odp.write!({ ...blank, slides });
  const content = new TextDecoder().decode(readZip(saved).get('content.xml')!.read());
  expect(content).toContain('svg:x1="50pt" svg:y1="60pt" svg:x2="250pt" svg:y2="120pt"');
  const [back, first, second] = (await odp.read!(saved)).slides[0]!.shapes;
  expect(back).toMatchObject({ connector: { start: { shape: first!.id, site: 0 }, end: { shape: second!.id, site: 2 } } });
  expect(back?.type === 'shape' && plainText(back.text!)).toBe('Next');
});

test('a connector of a single curve stays one, and a line has the width that it has if nothing says so', async () => {
  const joint = await lookOf({ geometry: { preset: 'curvedConnector2' }, connector: {}, line: { fill: { type: 'solid', color: red } } });
  expect(joint.geometry && 'custom' in joint.geometry && joint.geometry.custom.paths[0]!.commands.map(([name]) => name)).toEqual(['moveTo', 'cubicTo']);
  expect(joint.line!.width).toBeCloseTo(0.75, 1);
  const [saved] = await again(joint as Shape);
  expect(saved).toMatchObject({ connector: {} });
  const curve = saved?.type === 'shape' && saved.geometry;
  expect(curve && 'custom' in curve && curve.custom.paths[0]!.commands.map(([name]) => name)).toEqual(['moveTo', 'cubicTo']);
});

test('an empty picture placeholder keeps both contours of a clip in frame coordinates', async () => {
  const start = createPresentation(), item = shape({ frame: { ...FRAME, width: 144, height: 72 }, placeholder: { type: 'picture', index: 100 } });
  const doc = { ...start, slides: [{ ...start.slides[0]!, shapes: [item] }] };
  const file = new TextDecoder().decode(await fodp.write!(doc)).replace(/(<draw:frame [^>]*presentation:class="graphic"[^>]*>)[^]*?<\/draw:frame>/,
    '$1<loext:graphic-clip-poly svg:d="M508 254h4064v2032h-4064M1016 508v1524h3048v-1524"/></draw:frame>');
  const opened = await fodp.read!(new TextEncoder().encode(file));
  for (const deck of [opened, await odp.read!(await odp.write!(opened)), await pptx.read!(await pptx.write!(opened))]) {
    const [saved] = deck.slides[0]!.shapes;
    expect(saved).toMatchObject({ type: 'shape', placeholder: { type: 'picture' } });
    const geometry = saved?.type === 'shape' && saved.geometry;
    const path = geometry && 'custom' in geometry && geometry.custom.paths[0];
    expect(path).toMatchObject({ width: 10160, height: 5080, commands: [
      ['moveTo', 1016, 508], ['lineTo', 9144, 508], ['lineTo', 9144, 4572], ['lineTo', 1016, 4572], ['close'],
      ['moveTo', 2032, 1016], ['lineTo', 2032, 4064], ['lineTo', 8128, 4064], ['lineTo', 8128, 1016], ['close'],
    ] });
  }
});

test('a picture with a caption stays in its picture placeholder even after clearing the caption', async () => {
  const item = shape({ placeholder: { type: 'picture', index: 100 }, fill: { type: 'image', media: 'pixel' }, text: richText('Caption') });
  const [back] = await again(item);
  expect(back).toMatchObject({ type: 'shape', placeholder: { type: 'picture' }, fill: { type: 'image', media: expect.any(String) } });
  expect(back?.type === 'shape' && plainText(back.text!)).toBe('Caption');
  const [cleared] = await again({ ...item, text: richText('') });
  expect(cleared).toMatchObject({ placeholder: { type: 'picture' }, fill: { type: 'image', media: expect.any(String) } });
  expect(cleared?.type === 'shape' && plainText(cleared.text!)).toBe('');
});

test('pictures with what is cut off of them, their words and a link', async () => {
  const [back] = await again({ type: 'picture', id: '2', name: 'Pic', description: 'A dot', frame: FRAME, image: { type: 'image', media: 'pixel', crop: { left: 0.1, top: 0.2, right: 0.3, bottom: 0 } }, link: { url: 'https://example.com/' } });
  expect(back).toMatchObject({ type: 'picture', name: 'Pic', description: 'A dot', link: { url: 'https://example.com/' } });
  const { left, top, right, bottom } = (back as Extract<Drawing, { type: 'picture' }>).image.crop!;
  expect([left, top, right, bottom].map((value) => Math.round(value * 100) / 100)).toEqual([0.1, 0.2, 0.3, 0]);
});

test('a washed out picture is said in numbers that PowerPoint knows, and that LibreOffice draws as its own', async () => {
  const image = { type: 'image', media: 'pixel', changes: [{ type: 'luminance', brightness: 0.7, contrast: -0.7 }] } as const, [back] = await again({ type: 'picture', id: '2', frame: FRAME, image });
  expect((back as Extract<Drawing, { type: 'picture' }>).image.changes).toEqual(image.changes);
});

test('tables with cells that span others, fills and borders', async () => {
  const cell = (text: string, more: object = {}): object => ({ text: richText(text), ...more }), line = { fill: { type: 'solid', color: red }, width: 2 };
  const table = { columns: [{ id: 'a', width: 100 }, { id: 'b', width: 60 }], rows: [{ id: 'r', height: 40, cells: [cell('wide', { columns: 2, fill: { type: 'solid', color: green } }), cell('')] }, { id: 's', height: 50, cells: [cell('a', { borders: { bottom: line } }), cell('b')] }] };
  const [back] = await again({ type: 'table', id: '2', frame: { ...FRAME, width: 160, height: 90 }, table } as unknown as Drawing), { columns, rows } = (back as Extract<Drawing, { type: 'table' }>).table;
  expect([columns.map(({ width }) => Math.round(width)), rows.map(({ height }) => Math.round(height))]).toEqual([[100, 60], [40, 50]]);
  expect(rows.map(({ cells }) => cells.map(({ text }) => plainText(text)))).toEqual([['wide', ''], ['a', 'b']]);
  expect(rows[0]!.cells[0]).toMatchObject({ fill: { type: 'solid', color: green } });
});

test('the wider border wins on each segment of a merged cell', async () => {
  const line = (width: number) => ({ fill: { type: 'solid', color: red }, width }) as const, cell = (borders?: object) => ({ text: richText(''), ...(borders && { borders }) });
  const rows = [{ id: 'r', height: 40, cells: [{ ...cell(), rowSpan: 2 }, cell({ right: line(1) }), cell({ left: line(3) })] }, { id: 's', height: 40, cells: [{ ...cell(), merged: 'down' as const }, cell({ left: line(2), top: line(1) }), cell()] }];
  const [back] = await again({ type: 'table', id: '2', frame: FRAME, table: { columns: ['a', 'b', 'c'].map((id) => ({ id, width: 60 })), rows } });
  const [first, second] = (back as Extract<Drawing, { type: 'table' }>).table.rows;
  // Impress and PowerPoint 2021 both show the two-point line only below the first row.
  expect(first!.cells.map(({ borders }) => [borders?.right?.width, borders?.bottom?.width])).toEqual([[undefined, undefined], [3, 1], [undefined, undefined]]);
  expect(second!.cells[1]!.borders?.left?.width).toBe(2);
});

test('a video with its picture', async () => {
  const [back] = await again({ type: 'picture', id: '2', frame: FRAME, image: { type: 'image', media: 'pixel' }, media: { kind: 'video', url: 'https://example.com/a.mp4' } });
  expect(back).toMatchObject({ type: 'picture', media: { url: 'https://example.com/a.mp4' } });
});
