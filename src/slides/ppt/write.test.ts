// What a presentation is when it was written and read again. Everything written here is also held against the specification
// (test/strict); what files of PowerPoint itself always have, like-powerpoint.test.ts is for.
import { expect, test } from 'vitest';
import { strictFile } from '../../../test/strict/ppt.ts';
import type { ChartFrame, Drawing, Fill, Group, ObjectFrame, Picture, Shape, TableFrame, TextMath } from '../../core/drawing/model.ts';
import { createChart } from '../../core/chart/create.ts';
import { asListStyle, cascadeCharacter } from '../../core/drawing/paint/paragraphs.ts';
import { shownBy } from '../../core/drawing/object-charts.ts';
import { readZip } from '../../core/package/zip.ts';
import { readCfb, readStream, writeCfb, type CfbStream } from '../../core/package/cfb.ts';
import { readShapes } from '../../core/ole/art/index.ts';
import { findRecord, records } from '../../core/ole/records.ts';
import type { CharacterProps } from '../../core/text/properties.ts';
import { embedded, isParagraph, paragraph, richText, run, type Paragraph, type RichText } from '../../core/text/text.ts';
import { createPresentation } from '../create.ts';
import { pptx } from '../pptx/index.ts';
import { sheetOf, stylesOf } from '../resolve/index.ts';
import type { Background, Guide, LineBreakRules, Master, Presentation, Slide, TimeNode, Timing } from '../model.ts';
import { MAIN, openFile } from './file.ts';
import { read } from './read.ts';
import { mergeText } from './merge.ts';
import { T } from './names.ts';
import { readStorage } from './objects.ts';
import { added, stringAt } from './tags.ts';
import { write } from './write.ts';
import { characterFields, Fonts, type StyleLook } from './write-style.ts';

const blank = createPresentation();
const withSlide = (changes: Partial<Slide>, others: Partial<Presentation> = {}): Presentation => ({ ...blank, ...others, slides: [{ ...blank.slides[0]!, ...changes }] });
async function back(presentation: Presentation): Promise<Presentation> {
  const file = await write(presentation);
  expect(strictFile(file)).toEqual([]);
  return read(file);
}
const PIXEL = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='), (character) => character.charCodeAt(0));
const frame = { x: 72, y: 144, width: 216, height: 108 };
const box = (id: string, changes: Partial<Shape> = {}): Shape => ({ type: 'shape', id, name: `Box ${id}`, frame, geometry: { preset: 'rect' }, ...changes });
const shapes = async (...drawings: Drawing[]): Promise<readonly Drawing[]> => (await back(withSlide({ shapes: drawings }))).slides[0]!.shapes;

// Shapes get numbers of their own; all else of them is as it was.
const nameless = (value: unknown): unknown => (Array.isArray(value) ? value.map(nameless)
  : typeof value === 'object' && value !== null && !(value instanceof Uint8Array) ? Object.fromEntries(Object.entries(value).filter(([key]) => key !== 'id').map(([key, each]) => [key, nameless(each)])) : value);

test('a new presentation has the same masters, layouts, themes and slides when it is read again', async () => {
  const read = await back(blank), [id = ''] = blank.masterOrder, [readId = ''] = read.masterOrder;
  expect(read.slides.map(({ id }) => id)).toEqual(['256']);
  expect(nameless(read.slides[0]!.shapes)).toEqual(nameless(blank.slides[0]!.shapes));
  expect(read.masters[readId]!.layouts.map((layout) => read.layouts[layout]!.name)).toEqual(blank.masters[id]!.layouts.map((layout) => blank.layouts[layout]!.name));
  expect(nameless(Object.values(read.layouts).map(({ shapes }) => shapes))).toEqual(nameless(Object.values(blank.layouts).map(({ shapes }) => shapes)));
  expect(read.layouts[read.slides[0]!.layout]!.name).toBe(blank.layouts[blank.slides[0]!.layout]!.name);
  expect(Object.values(read.themes)).toEqual(Object.values(blank.themes));
  expect(read.masters[readId]!.bodyStyle).toEqual(blank.masters[id]!.bodyStyle);
});

test('what is written a second time is what was read', async () => {
  const first = await back(blank);
  expect(await back(first)).toEqual(first);
});

test('PowerPoint stores Japanese line breaks in the environment and other languages in the version 9 tags', async () => {
  const lists = { notAtStart: '林', notAtEnd: '山' };
  const cases: [LineBreakRules, number, number?][] = [
    [{ strict: true }, 1],
    [{ strict: false }, 0, 0],
    [{ strict: false, custom: { ...lists, language: 'ja-JP' } }, 2, 128],
    [{ strict: false, custom: { ...lists, language: 'zh-CN' } }, 0, 8],
    [{ strict: true, custom: { ...lists, language: 'zh-TW' } }, 1, 96],
    [{ strict: true, custom: { ...lists, language: 'ko-KR' } }, 1, 66],
  ];
  for (const [lineBreakRules, level, levels] of cases) {
    const file = await write(withSlide({}, { lineBreakRules })), doc = records(openFile(file, {}).document);
    expect(strictFile(file)).toEqual([]);
    const old = records(findRecord(records(findRecord(doc, T.Environment)!), T.Kinsoku)!);
    const tag = findRecord(added(records(findRecord(doc, T.List)!), 9), T.Kinsoku), newer = tag ? records(tag) : [];
    expect(findRecord(old, T.KinsokuAtom)?.data[0]).toBe(level);
    expect(findRecord(newer, T.KinsokuAtom)?.data[0]).toBe(levels);
    if (lineBreakRules.custom) {
      const source = level === 2 ? old : newer;
      expect([stringAt(source, 0), stringAt(source, 1)]).toEqual(['山', '林']);
    }
    const opened = read(file);
    expect(opened.lineBreakRules).toEqual(lineBreakRules);
    expect((await pptx.read!(await pptx.write!(opened))).lineBreakRules).toEqual(lineBreakRules);
  }
});

test('a vertical box that the old records would turn the wrong way has its editable text beside a picture', async () => {
  const directions = ['mongolian', 'rotated90', 'rotated270', 'stacked', 'stackedRtl', 'eastAsian', 'horizontal'] as const;
  const text = richText([paragraph([run('First', { size: 12, link: { url: 'https://example.org/' } })]), paragraph('Second')]);
  const boxes = directions.map((direction, i) => box(String(i + 2), { text, body: { direction, insetLeft: 22, insetRight: 4, anchor: 'center' } }));
  const file = await write(withSlide({ shapes: boxes })), [slide] = openFile(file, {}).all(T.Slide);
  expect(strictFile(file)).toEqual([]);
  const { shapes } = readShapes(records(findRecord(records(slide!), T.Drawing)!)[0]!);
  expect(shapes.map(({ props }) => !!props.pib && !!props.metroBlob)).toEqual([true, true, true, true, true, false, false]);
  const opened = read(file).slides[0]!.shapes;
  expect(opened.slice(0, 5)).toMatchObject(boxes.slice(0, 5).map(({ body }) => ({ type: 'shape', body, text })));
});

test('shapes keep what older versions cannot say', async () => {
  const [glowing] = await shapes(box('2', {
    fill: { type: 'gradient', angle: 45, stops: [{ at: 0, color: { theme: 'accent1', changes: [['lumMod', 0.6]] } }, { at: 1, color: { theme: 'accent2' } }] },
    effects: { glow: { radius: 5, color: { theme: 'accent3' } } }, text: richText([paragraph([{ text: 'Glow', props: { size: 20.5, outline: { width: 1 } } }])]), body: { columns: 2 },
  }));
  expect(glowing).toMatchObject({
    fill: { angle: 45, stops: [{ color: { theme: 'accent1', changes: [['lumMod', 0.6]] } }, {}] }, effects: { glow: { radius: 5 } }, body: { columns: 2 },
    text: { blocks: [{ content: [{ text: 'Glow', props: { size: 20.5, outline: { width: 1 } } }] }] },
  });
});

test('a shape that the old records can describe has no DrawingML beside it', async () => {
  const plain = box('2', {
    fill: { type: 'solid', color: { theme: 'accent1' } }, line: { fill: { type: 'solid', color: { rgb: '336699' } }, width: 2, dash: 'dash' }, geometry: { preset: 'roundRect', adjust: { adj: 25000 } },
    text: richText([paragraph([{ text: 'plain', props: { size: 20, bold: true, font: { latin: 'Arial' }, color: { theme: 'tx1' } } }], { align: 'center' })]), body: { anchor: 'center' },
    listStyle: { levels: [{ paragraph: { indentStart: 36, indentFirst: -18 } }, { paragraph: { indentStart: 72, indentFirst: -9 } }] },
  });
  const twins = async (shape: Shape): Promise<boolean[]> => {
    const [slide] = openFile(await write(withSlide({ shapes: [shape] })), {}).all(T.Slide);
    return readShapes(records(findRecord(records(slide!), T.Drawing)!)[0]!).shapes.map(({ props }) => props.metroBlob !== undefined);
  };
  expect(await twins(plain)).toEqual([false]);
  const [found] = await shapes(plain);
  expect(found).toMatchObject({ listStyle: { levels: [...plain.listStyle!.levels, {}, {}, {}] } });
  expect([found]).toMatchObject([{ fill: plain.fill, line: plain.line, geometry: plain.geometry, text: { blocks: [{ props: { align: 'center' }, content: [{ text: 'plain', props: { size: 20, bold: true } }] }] } }]);
  for (const more of [{ effects: { glow: { radius: 5, color: { rgb: 'FF0000' } } } }, { title: 'a title' }, { frame: { ...frame, x: 72.01 } }, { text: richText([paragraph([{ text: 'a', props: { strike: 'single' } }])]) }, { body: { columns: 2 } }, { text: richText([paragraph('a', { indentStart: 36 })]) }] as const) {
    expect(await twins({ ...plain, ...more })).toEqual([true]);
  }
});

// PowerPoint 2021 ends when it opens a .ppt in which the DrawingML beside a picture names a film: it has none in such files itself.
test('films and sounds come back, and PowerPoint sees only their pictures', async () => {
  const media = { a: { type: 'image/png', data: PIXEL }, film: { type: 'video/mp4', data: Uint8Array.of(1, 2) }, wave: { type: 'audio/wav', data: Uint8Array.of(3) } }, url = 'file:///C:/film.mp4';
  const played: Picture['media'][] = [{ kind: 'video', media: 'film' }, { kind: 'video', media: 'film', start: 1.5, fadeOut: 2, bookmarks: [{ name: 'Here', at: 3 }] }, { kind: 'audio', media: 'wave', end: 2 }, { kind: 'video', url }, { kind: 'video', url, start: 1 }];
  const data = await write(withSlide({ shapes: played.map((media, i): Picture => ({ type: 'picture', id: String(i + 2), frame, image: { type: 'image', media: 'a' }, media })) }, { media })), again = read(data);
  expect(strictFile(data)).toEqual([]);
  const found = again.slides[0]!.shapes.map((shape) => (shape.type === 'picture' ? shape.media : undefined));
  expect(found.map((one) => one && { ...one, ...(one.media && { media: again.media[one.media]!.data }) })).toEqual(played.map((one) => ({ ...one, ...(one!.media && { media: media[one!.media as 'film'].data }) })));
});

test('a picture that the old records can describe has no DrawingML beside it', async () => {
  const media = { a: { type: 'image/png', data: PIXEL } };
  const picture: Picture = { type: 'picture', id: '2', name: 'Sky', frame, image: { type: 'image', media: 'a', crop: { left: 0.25, top: 0, right: 0.125, bottom: 0 }, changes: [{ type: 'luminance', brightness: 0.2, contrast: -0.5 }] } };
  const twin = async (drawing: Picture): Promise<boolean> => {
    const [slide] = openFile(await write(withSlide({ shapes: [drawing] }, { media })), {}).all(T.Slide);
    return readShapes(records(findRecord(records(slide!), T.Drawing)!)[0]!).shapes[0]!.props.metroBlob !== undefined;
  };
  expect(await Promise.all([picture, { ...picture, image: { ...picture.image, opacity: 0.5 } }, { ...picture, title: 'a title' }].map(twin))).toEqual([false, true, true]);
  const [found] = (await back(withSlide({ shapes: [picture] }, { media }))).slides[0]!.shapes as [Picture];
  expect(found.image.crop).toEqual(picture.image.crop);
  expect(found.image.changes?.[0]).toMatchObject({ type: 'luminance', contrast: -0.5 });
});

test('the text is only in the old records: in the DrawingML beside them it is blotted out', async () => {
  const [slide] = openFile(await write(withSlide({ shapes: [box('2', { text: richText('Top secret'), body: { columns: 2 } })] })), {}).all(T.Slide);
  const { shapes } = readShapes(records(findRecord(records(slide!), T.Drawing)!)[0]!), seen = [...readZip(shapes[0]!.props.metroBlob!).values()].map((entry) => new TextDecoder().decode(entry.read()));
  expect(seen.some((xml) => xml.includes('___ ______'))).toBe(true);
  expect(seen.some((xml) => xml.includes('secret'))).toBe(false);
});

test('the place of a shape far outside begins with its left side, others with their top', async () => {
  const sides = async (x: number): Promise<number[]> => {
    const [slide] = openFile(await write(withSlide({ shapes: [box('2', { frame: { x, y: 40, width: 80, height: 20 } })] })), {}).all(T.Slide);
    const drawing = findRecord(records(slide!), T.Drawing)!, find = (list: ReturnType<typeof records>): Uint8Array | undefined => {
      for (const record of list) { if (record.type === 0xf010) return record.data; if (record.version === 15) { const found = find(records(record)); if (found) return found; } }
      return undefined;
    };
    const data = find(records(drawing))!, view = new DataView(data.buffer, data.byteOffset);
    return [0, 1, 2, 3].map((i) => (data.length === 16 ? view.getInt32(i * 4, true) : view.getInt16(i * 2, true)) / 8);
  };
  expect(await sides(100)).toEqual([40, 100, 180, 60]);
  expect(await sides(9000)).toEqual([9000, 40, 9080, 60]);
  const [read] = await shapes(box('2', { frame: { x: 9000, y: 40, width: 80, height: 20 } }));
  expect(read!.frame).toEqual({ x: 9000, y: 40, width: 80, height: 20 });
});

test('but not in tables, where PowerPoint shows what is there', async () => {
  const table = { columns: [{ id: 'a', width: 100 }], rows: [{ id: 'b', height: 20, cells: [{ text: richText('Grit') }] }] };
  const [slide] = openFile(await write(withSlide({ shapes: [{ type: 'table', id: '2', frame: { x: 0, y: 0, width: 100, height: 20 }, table }] })), {}).all(T.Slide);
  const { shapes } = readShapes(records(findRecord(records(slide!), T.Drawing)!)[0]!);
  expect([...readZip(shapes[0]!.props.metroBlob!).values()].some((entry) => new TextDecoder().decode(entry.read()).includes('<a:t>Grit</a:t>'))).toBe(true);
});

test('text says that it is bold or italic, or not, only where its style does not: PowerPoint takes it for the opposite', async () => {
  const on = { bold: true, italic: true }, off = { bold: false, italic: false }, strong = { levels: [{ character: on }] }, text = richText([paragraph([run('on', on), run('off', off)])]);
  const masters = Object.fromEntries(Object.entries(blank.masters).map(([id, master]) => [id, { ...master, titleStyle: strong }]));
  const file = await write(withSlide({ shapes: [box('2', { textBox: true, text }), { type: 'shape', id: '3', placeholder: { type: 'title' }, text }] }, { masters }));
  const said = (await read(file)).slides[0]!.shapes.map((shape) => (shape as Shape).text!.blocks.filter(isParagraph).flatMap(({ content }) => content.map(({ props: { bold, italic } }) => [bold, italic])));
  expect(said).toEqual([[[true, true], [undefined, undefined]], [[true, true], [false, false]]]); // the title still says it in the DrawingML beside it
  expect(strictFile(file)).toEqual([]);
});

test('what the document says of deeper levels is said by the text, for PowerPoint takes only their indents', async () => {
  const defaultText = { levels: [{ character: { size: 10 } }, { character: { size: 30, bold: true }, paragraph: { align: 'end', indentStart: 90 } }] } as const;
  const text = richText([paragraph([run('one')]), paragraph([run('deep')], { level: 1 }), paragraph([run('thin', { bold: false })], { level: 1 })]);
  const file = await write(withSlide({ shapes: [box('2', { text })] }, { defaultText })), { defaultText: now, slides } = await read(file), [, second] = now!.levels;
  expect([second!.character!.size, second!.character!.bold, second!.paragraph!.align, second!.paragraph!.indentStart]).toEqual([10, false, 'left', 90]);
  const [, deep, thin] = (slides[0]!.shapes[0] as Shape).text!.blocks as Paragraph[];
  expect([deep!.props.align, deep!.content[0]!.props, thin!.content[0]!.props]).toMatchObject(['right', { size: 30, bold: true }, { size: 30 }]); // which is all that a .ppt has
  expect(strictFile(file)).toEqual([]);
});

test('levels of a list that say nothing stay where they are', async () => {
  const [shape] = await shapes(box('2', { listStyle: { levels: [{}, {}, { character: { bold: true } }, {}] }, text: richText([paragraph('deep', { level: 2 })]) }));
  expect(shape).toMatchObject({ listStyle: { levels: [{}, {}, { character: { bold: true } }] } });
});

test('groups, connectors and what they lead to', async () => {
  const group: Group = {
    type: 'group', id: '2', frame: { x: 0, y: 0, width: 200, height: 100 }, inner: { x: 0, y: 0, width: 400, height: 200 },
    children: [box('3', { frame: { x: 0, y: 0, width: 100, height: 100 } }), box('4', { frame: { x: 300, y: 100, width: 100, height: 100 } })],
  };
  const line = box('5', { geometry: { preset: 'straightConnector1' }, connector: { start: { shape: '3', site: 2 }, end: { shape: '4', site: 0 } } });
  const [read, connector] = await shapes(group, line) as [Group, Shape];
  expect(read.children.map((child) => child.frame)).toEqual([{ x: 0, y: 0, width: 50, height: 50 }, { x: 150, y: 50, width: 50, height: 50 }]);
  expect(connector.connector).toEqual({ start: { shape: read.children[0]!.id, site: 2 }, end: { shape: read.children[1]!.id, site: 0 } });
});

test('a table is a group of cells and lines to older versions', async () => {
  const cell = (text: string) => ({ text: richText(text) });
  const table: TableFrame = {
    type: 'table', id: '2', frame: { x: 72, y: 72, width: 200, height: 60 },
    table: { parts: { firstRow: true }, style: '{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}', columns: [{ id: '1', width: 120 }, { id: '2', width: 80 }], rows: [{ id: '1', height: 30, cells: [cell('A'), cell('B')] }, { id: '2', height: 30, cells: [{ ...cell('C'), columnSpan: 2 }, { ...cell(''), merged: 'across' }] }] },
  };
  const presentation = withSlide({ shapes: [table] }), [read] = (await back(presentation)).slides[0]!.shapes as [TableFrame];
  expect(read.table).toMatchObject({ parts: { firstRow: true }, style: table.table.style, columns: [{ width: 120 }, { width: 80 }] });
  expect(read.table.rows.map(({ cells }) => cells.map(({ text }) => text.blocks.length && JSON.stringify(text).match(/"text":"(\w*)"/)?.[1]))).toEqual([['A', 'B'], ['C', undefined]]);
  expect(read.table.rows[1]!.cells.map(({ columnSpan, merged }) => [columnSpan, merged])).toEqual([[2, undefined], [undefined, 'across']]);
});

test('a chart is drawn with shapes for older versions, and so are formulas in a line', async () => {
  const chart: ChartFrame = {
    type: 'chart', id: '2', frame: { x: 72, y: 72, width: 300, height: 200 },
    chart: { plots: [{ type: 'bar', id: 'p', axes: ['x', 'y'] }], axes: [{ id: 'x', type: 'category', position: 'bottom', crosses: 'y' }, { id: 'y', type: 'value', position: 'left', crosses: 'x' }], series: [{ plot: 'p', index: 0, values: { values: [1, 3, 2] } }] },
  };
  const root = embedded({ type: 'math', omml: `<m:oMath xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math"
    xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><m:rad><m:radPr><m:degHide m:val="1"/></m:radPr><m:deg/><m:e><m:r><a:rPr sz="3200"/><m:t>x+1</m:t></m:r></m:e></m:rad></m:oMath>` } as TextMath);
  const [slide] = openFile(await write(withSlide({ shapes: [chart, box('3', { text: richText([paragraph([root])]), body: {} })] })), {}).all(T.Slide);
  const drawing = findRecord(records(slide!), T.Drawing)!, { shapes } = readShapes(records(drawing)[0]!);
  expect(shapes[0]!.children!.length).toBeGreaterThan(8);
  expect(Buffer.from(slide!.data).includes(Buffer.from('√(x+1)', 'utf16le'))).toBe(true);
});

// PowerPoint 2021 calls the file corrupted otherwise.
test('what a link says when the mouse is over it is with all else that later versions added', async () => {
  const data = await write(withSlide({ shapes: [box('2', { link: { url: 'https://example.org/', tooltip: 'There' } })] })), list = findRecord(records(findRecord(records(openFile(data, {}).document), T.List)!), T.ProgTags);
  expect(strictFile(data)).toEqual([]);
  expect(list && records(list).filter(({ type }) => type === T.ProgBinaryTag)).toHaveLength(2);
});

test('a selected show fits its name field, even with a long name already in use', async () => {
  const name = '123456789012345678901234567890😃', link = { action: 'ppaction://customshow?id=1&return=true' };
  const customShows = ['0', '1'].map((id) => ({ id, name, slides: ['256'] }));
  const read = await back(withSlide({ shapes: [box('2', { link })] }, { customShows, show: { slides: { show: '1' } } }));
  const [a, b] = read.customShows!;
  expect(b!.name.length).toBeLessThanOrEqual(31);
  expect(b!.name).not.toContain('�');
  expect(a!.name).not.toBe(b!.name);
  expect(read.show!.slides).toEqual({ show: b!.id });
  expect(read.slides[0]!.shapes[0]!.link).toMatchObject(link);
});

test('PowerPoint 2021 rejects custom kiosk delays and overflowing slide ranges', async () => {
  const show = { type: 'kiosk', restartAfter: 45, slides: { from: 1, to: 32768 } } as const, warnings: string[] = [];
  const opened = await read(await write({ ...blank, show }, { onWarning: ({ message }) => warnings.push(message) }));
  expect(opened.show).toMatchObject({ type: 'kiosk', restartAfter: 300, slides: { from: 1, to: 32767 } });
  expect(warnings).toContainEqual(expect.stringContaining('kiosk'));
});

test('PowerPoint 2021 accepts only five wheel settings and a four-digit first slide number', async () => {
  const slides = ['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((spokes, i) => ({
    ...blank.slides[0]!, id: String(256 + i), transition: { type: 'wheel', options: { spokes }, after: i ? 3000000 : -1 },
  }));
  const warnings: string[] = [], file = await write({ ...blank, firstSlideNumber: 10000, slides }, { onWarning: ({ message }) => warnings.push(message) });
  expect(strictFile(file)).toEqual([]);
  const opened = await read(file);
  expect(opened.firstSlideNumber).toBe(9999);
  expect(opened.slides.map(({ transition }) => transition!.options?.['spokes'] ?? '4')).toEqual(['1', '2', '3', '4', '4', '4', '4', '8', '4']);
  expect(opened.slides.slice(0, 2).map(({ transition }) => transition!.after)).toEqual([0, 2147483.647]);
  expect(warnings).toContainEqual(expect.stringContaining('spokes'));
  expect((await back({ ...blank, firstSlideNumber: 0 })).firstSlideNumber).toBe(0);
});

test('PowerPoint 2021 distinguishes cuts, cuts through black and slides with only an advance time', async () => {
  const transitions = [
    { type: 'cut', speed: 'fast' }, { type: 'cut', speed: 'slow', options: { thruBlk: '1' } }, { type: 'none', after: 2.5, speed: 'medium' },
  ] as const;
  const slides = transitions.map((transition, i) => ({ ...blank.slides[0]!, id: String(256 + i), transition }));
  const file = await write({ ...blank, slides });
  expect(strictFile(file)).toEqual([]);
  const atoms = openFile(file, {}).all(T.Slide).map((slide) => findRecord(records(slide), T.SlideShowSlideInfoAtom)!.data);
  expect(atoms.map((data) => [data[9], data[8]])).toEqual([[0, 0], [0, 1], [0, 2]]);
  expect((await read(file)).slides.map(({ transition }) => transition)).toEqual(transitions);
});

test('links lead to pages, slides and other places in the show', async () => {
  const link = (action: object, text: string): RichText => richText([paragraph([{ text, props: { link: action } }])]);
  const second: Slide = { ...blank.slides[0]!, id: '300', shapes: [] };
  const one = { ...withSlide({ shapes: [
    box('2', { link: { url: 'https://example.org/a?b=c#d', tooltip: 'There' } }), box('3', { link: { action: 'nextslide' } }), box('4', { text: link({ anchor: '300' }, 'Second'), body: {} }),
  ] }) };
  const [first, next, text] = (await back({ ...one, slides: [...one.slides, second] })).slides[0]!.shapes as [Shape, Shape, Shape];
  expect(first.link).toMatchObject({ url: 'https://example.org/a?b=c#d', tooltip: 'There' });
  expect(next.link?.action).toContain('nextslide');
  expect(text.text!.blocks[0]).toMatchObject({ content: [{ text: 'Second', props: { link: { anchor: '300' } } }] });
});

test('letters with a pattern or only an outline have the color of that in older versions', () => {
  const look: StyleLook = { theme: Object.values(blank.themes)[0]!, colors: {}, fonts: new Fonts(), bullet: () => undefined };
  const colorOf = (props: CharacterProps) => (Number(characterFields({ color: { rgb: '0000FF' }, ...props }, look)['color']) & 0xffffff).toString(16).padStart(6, '0'); // blue, green, red
  expect(colorOf({ fill: { type: 'pattern', preset: 'pct50', foreground: { rgb: 'FF0000' }, background: { rgb: 'FFFFFF' } } })).toBe('0000ff');
  expect(colorOf({ fill: { type: 'none' }, outline: { fill: { type: 'solid', color: { rgb: '00FF00' } } } })).toBe('00ff00');
  expect(colorOf({ outline: { fill: { type: 'solid', color: { rgb: '00FF00' } } } })).toBe('ff0000');
});

test('a link in the color of its text stays so', async () => {
  const props = { color: { rgb: 'FFFFFF' }, link: { url: 'https://example.org/', color: 'text' } } as const;
  const [found] = await shapes(box('2', { text: richText([paragraph([{ text: 'there', props }, { text: ' or not', props: {} }])]) }));
  expect(found).toMatchObject({ text: { blocks: [{ content: [{ text: 'there', props }, { text: ' or not' }] }] } });
});

test('notes, comments, transitions and what slides say about themselves', async () => {
  const slide: Partial<Slide> = {
    name: 'First', hidden: true, transition: { type: 'push', options: { dir: 'u' }, speed: 'slow', after: 2.5, onClick: false },
    notes: { shapes: [box('2', { placeholder: { type: 'body', index: 1 }, text: richText('Say hello'), body: {} })] },
    comments: [{ id: '0.1', author: '0', date: '2024-02-29T13:14:15.160', x: 10, y: 20, text: richText('Why?') }],
  };
  const read = await back(withSlide(slide, { commentAuthors: { '0': { name: 'Ada', initials: 'A' } }, firstSlideNumber: 3, customShows: [{ id: '0', name: 'Short', slides: ['256'] }] }));
  expect(read.slides[0]).toMatchObject({ name: 'First', hidden: true, transition: slide.transition, comments: slide.comments });
  expect(read.slides[0]!.notes!.shapes[0]).toMatchObject({ placeholder: { type: 'body', index: 1 }, text: richText('Say hello') });
  expect(read.notesMaster?.shapes.length).toBeGreaterThan(2);
  expect(read).toMatchObject({ commentAuthors: { '0': { name: 'Ada', initials: 'A' } }, firstSlideNumber: 3, customShows: [{ name: 'Short', slides: ['256'] }] });
});

test('a picture of a kind that the format does not have is in the DrawingML, and the writer says so', async () => {
  const media = { 'a.webp': { type: 'image/webp', data: Uint8Array.from([82, 73, 70, 70]) } }, picture: Picture = { type: 'picture', id: 'p', image: { type: 'image', media: 'a.webp' }, frame: { x: 10, y: 20, width: 30, height: 40 } };
  const messages: string[] = [], found = read(await write(withSlide({ shapes: [picture, { ...picture, id: 'q' }] }, { media }), { onWarning: ({ message }) => messages.push(message) }));
  const [shape] = found.slides[0]!.shapes;
  expect(shape).toMatchObject({ type: 'picture', frame: picture.frame });
  expect(shape?.type === 'picture' && found.media[shape.image!.media!]).toMatchObject(media['a.webp']);
  expect(messages).toEqual(['Pictures of the type image/webp are left out for programs older than PowerPoint 2007']);
});

test('what StarOffice drew of an embedded object becomes a metafile that Office knows', async () => {
  // A red box, 100 by 100 points.
  const u8 = (...values: number[]): number[] => values, u16 = (value: number): number[] => [value & 255, value >> 8], u32 = (...values: number[]): number[] => values.flatMap((value) => [value & 255, (value >> 8) & 255, (value >> 16) & 255, value >>> 24]);
  const block = (...parts: number[][]): number[] => [...u16(1), ...u32(parts.flat().length), ...parts.flat()], mapping = block(u16(8), u32(0, 0, 1, 1, 1, 1), u8(1));
  const data = Uint8Array.from([...new TextEncoder().encode('VCLMTF'), ...block(u32(0), mapping, u32(100, 100, 2)), ...u16(133), ...block(u32(0xff0000), u8(1)), ...u16(103), ...block(u32(10, 20, 30, 40))]);
  const object: ObjectFrame = { type: 'object', id: '2', frame, program: 'opendocument.text', data: 'inside', image: { type: 'image', media: 'drawn' } };
  const inside = { type: 'application/vnd.oasis.opendocument.text', data: writeCfb({ entries: [['Contents', new Uint8Array(9)]] }) };
  const { slides, media } = await back(withSlide({ shapes: [object] }, { media: { inside, drawn: { type: 'image/x-svm', data } } })), [found] = slides[0]!.shapes, id = found?.type === 'object' ? found.image?.media : undefined;
  expect(media[id!]).toMatchObject({ type: 'image/x-emf' });
});

test('embedded documents keep their data, their program and what it calls them', async () => {
  const workbook = Uint8Array.from([0x50, 0x4b, 3, 4, 9, 8, 7]), equation = writeCfb({ entries: [['Equation Native', Uint8Array.from([1, 2, 3])]] });
  const media = {
    'sheet.xlsx': { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', data: workbook }, 'formula.bin': { type: 'application/vnd.openxmlformats-officedocument.oleObject', data: equation },
    'shown.png': { type: 'image/png', data: Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10, 1]) },
  };
  const object = (id: string, more: Partial<ObjectFrame>): ObjectFrame => ({ type: 'object', id, name: `Object ${id}`, frame, image: { type: 'image', media: 'shown.png' }, ...more });
  const again = await back(withSlide({ shapes: [
    object('2', { program: 'Excel.Sheet.12', label: 'Arkusz', data: 'sheet.xlsx', icon: true, follows: 'scheme' }), object('3', { program: 'Equation.3', data: 'formula.bin' }), object('4', { program: 'Some.Thing', label: 'Thing', data: 'formula.bin' }),
  ] }, { media }));
  const found = again.slides[0]!.shapes.flatMap((shape) => (shape.type === 'object' ? [[shape.program, shape.label, shape.icon, shape.follows, again.media[shape.data!]?.data]] : []));
  expect(found).toEqual([['Excel.Sheet.12', 'Arkusz', true, 'scheme', workbook], ['Equation.3', 'Equation', undefined, undefined, equation], ['Some.Thing', 'Thing', undefined, undefined, equation]]);
});

test('an embedded document whose checksum is wrong is packed anew', async () => {
  const data = writeCfb({ entries: [['Equation Native', new Uint8Array(100).fill(7)]] }), media = { ...blank.media, object: { type: 'application/vnd.openxmlformats-officedocument.oleObject', data } };
  const file = readCfb(await write(withSlide({ shapes: [{ type: 'object', id: '2', frame, program: 'Equation.3', data: 'object' }] }, { media }))), main = readStream(file, MAIN)!.slice();
  const packed = records(main).find(({ type }) => type === T.ExOleObjStg)!.data;
  main.fill(0, packed.byteOffset + packed.length - 4, packed.byteOffset + packed.length);
  const broken = writeCfb({ ...file, entries: [...file.entries].map(([name, entry]) => [name, name === MAIN ? main : (entry as CfbStream).read()] as const) }), again = await read(broken);
  expect(strictFile(broken).map(({ rule }) => rule)).toEqual(['An embedded object cannot be unpacked']);
  expect(again.media[(again.slides[0]!.shapes[0] as ObjectFrame).data!]!.data).toEqual(data);
  expect(strictFile(await write(again))).toEqual([]);
});

test('an embedded chart keeps its data until somebody edits it, and is a chart of its own then', async () => {
  const chart = createChart('column', { series: [{ name: { values: ['Sold'] }, values: { values: [1, 2, 3] } }], categories: { values: ['a', 'b', 'c'] } }), told: string[] = [];
  const data = writeCfb({ entries: [['Workbook', new Uint8Array(100).fill(1)]] }), media = { ...blank.media, object: { type: 'application/vnd.openxmlformats-officedocument.oleObject', data } };
  const object: ObjectFrame = { type: 'object', id: '2', frame, program: 'MSGraph.Chart.8', data: 'object', ...shownBy(chart) };
  const saved = async (changes: Partial<ObjectFrame>): Promise<Presentation> => read(await write(withSlide({ shapes: [{ ...object, ...changes }] }, { media }), { onWarning: ({ message }) => told.push(message) }));
  const same = await saved({}), [kept] = same.slides[0]!.shapes;
  expect(kept).toMatchObject({ type: 'object', program: 'MSGraph.Chart.8' });
  expect(same.media[(kept as ObjectFrame).data!]!.data).toEqual(data);
  expect(told).toEqual([]);
  const [made] = (await saved({ chart: { ...chart, title: { text: richText('By month') } } })).slides[0]!.shapes;
  expect(made).toMatchObject({ type: 'chart', chart: { title: { text: { blocks: [{ content: [{ text: 'By month' }] }] } }, series: [{ values: { values: [1, 2, 3] } }], workbook: { media: expect.any(String) } } });
  expect(told).toEqual(['A chart of Microsoft Graph or Excel that was edited becomes one of PowerPoint itself']);
});

test('macros stay, whichever format they come from', async () => {
  const project = { type: 'application/vnd.ms-office.vbaProject', data: writeCfb({ entries: [['PROJECT', new Uint8Array([7])]] }) };
  const kept = read(await write(withSlide({}, { kept: { format: 'pptx', parts: { '/ppt/macros.bin': project, '/a.xml': { type: 'text/xml', data: new Uint8Array() } } } }))).kept;
  expect(kept).toEqual({ format: 'ppt', parts: { '/ppt/vbaProject.bin': { ...project, from: expect.objectContaining({ source: '/ppt/presentation.xml', type: 'vbaProject' }) } } });
});
test('a custom XML item remains attached to the presentation across PPT and PPTX saves', async () => {
  const data = new TextEncoder().encode('<sample xmlns="urn:example">東京</sample>');
  const parts = { '/items/a.xml': { type: 'application/xml', data, from: { source: '/ppt/presentation.xml', type: 'customXml', id: 'rData' } },
    '/private.xml': { type: 'application/xml', data } };
  const first = await back(withSlide({}, { kept: { format: 'pptx', parts } }));
  const modern = await pptx.read!(await pptx.write!(first)), saved = await back(modern);
  for (const { kept } of [first, modern, saved]) {
    expect(kept?.parts['/customXml/item1.xml']).toMatchObject({ data, from: { source: '/ppt/presentation.xml', type: 'customXml' },
      relationships: [{ type: 'customXmlProps', target: '/customXml/itemProps1.xml' }] });
    expect(kept?.parts['/customXml/itemProps1.xml']?.data).toEqual(first.kept?.parts['/customXml/itemProps1.xml']?.data);
    expect(kept?.parts['/private.xml']).toBeUndefined();
  }
  const warnings: string[] = [];
  await write(modern, { password: 'test', onWarning: ({ message }) => warnings.push(message) });
  expect(warnings).toContainEqual(expect.stringMatching(/^Custom XML/));
});

test('guides, and fonts that are in the file', async () => {
  const guides: Guide[] = [{ direction: 'horizontal', at: 270 }, { direction: 'vertical', at: 100.5 }], notesGuides: Guide[] = [{ direction: 'vertical', at: 270 }];
  const media = { 'a.fntdata': { type: 'application/x-fontdata', data: Uint8Array.from([1, 2, 3, 4]) }, 'b.ttf': { type: 'font/ttf', data: Uint8Array.from([5, 6]) } };
  const messages: string[] = [], file = await write(withSlide({}, {
    guides, notesGuides, media, fonts: { Handwritten: { charset: '00', family: 'script', pitch: 'variable', embedded: { bold: 'a.fntdata', italic: 'b.ttf' } }, Unused: { charset: '02', family: 'roman' } },
  }), { onWarning: ({ message }) => messages.push(message) });
  const found = read(file), font = found.fonts?.['Handwritten'];
  expect(found).toMatchObject({ guides, notesGuides });
  expect(font).toMatchObject({ family: 'script', embedded: { bold: expect.any(String) } });
  expect(found.fonts?.['Unused']).toEqual({ charset: '02', family: 'roman' });
  expect(found.media[font!.embedded!.bold!]).toEqual(media['a.fntdata']);
  expect(messages).toEqual(['The font Handwritten could not be put into the file']); // the damaged one
});

test('a bullet that is not shown stays as it is', async () => {
  const { slides } = await back(withSlide({ shapes: [box('2', { text: richText([paragraph('one', { bullet: { text: '-' } })]) })] })), [shape] = slides[0]!.shapes;
  expect(shape).toMatchObject({ text: { blocks: [{ props: { bullet: { text: '-' } } }] } });
});

test('a password is needed to read what was written with one', async () => {
  const data = await write(blank, { password: 'Fnord' });
  expect(() => read(data)).toThrow('password');
  expect(nameless(read(data, { password: 'Fnord' }).slides)).toEqual(nameless((await back(blank)).slides));
});

test('says what the format has no place for', async () => {
  const messages: string[] = [];
  await write(withSlide({ transition: { type: 'morph' } }, { sections: [{ id: '1', name: 'One', slides: ['256'] }] }), { onWarning: ({ message }) => messages.push(message) });
  expect(messages).toEqual(['The sections of the presentation are left out', 'Transitions that are newer than the format become fades']);
  const [id = ''] = blank.masterOrder, animated = { ...blank.masters[id]!, timing: { root: { type: 'parallel', children: [] } } } satisfies Master, more: string[] = [];
  await write(withSlide({ showMasterAnimations: false }, { masters: { ...blank.masters, [id]: animated } }), { onWarning: ({ message }) => more.push(message) });
  expect(more).toEqual(['Slides that do not show the animations of their master will show them']);
});

test('formatting comes from DrawingML, words from the records, if there are as many characters', async () => {
  const formula = embedded({ type: 'math', omml: '<m:oMath><m:r><m:t>x+1</m:t></m:r></m:oMath>' } as TextMath);
  const under = richText([paragraph([{ text: '__ ', props: { size: 30 } }, formula, { text: '_', props: { bold: true } }])]);
  expect(mergeText(under, richText('is x+1?'))).toEqual(richText([paragraph([{ text: 'is ', props: { size: 30 } }, formula, { text: '?', props: { bold: true } }])]));
  expect(mergeText(under, richText('is x+1'))).toBeUndefined();
  expect(mergeText(under, richText('is x+1??'))).toBeUndefined();
});

test('the records of a slide are in the order that PowerPoint has', async () => {
  const [slide] = openFile(await write(withSlide({ transition: { type: 'fade' }, comments: [{ id: '0.1', author: '0', text: richText('?') }] })), {}).all(T.Slide);
  expect(records(slide!).map(({ type }) => type)).toEqual([T.SlideAtom, T.SlideShowSlideInfoAtom, T.Drawing, T.ColorScheme, T.ProgTags, T.RoundTripLayoutId]);
});

test('a background around the middle is of the kind that all programs know, and keeps its own', async () => {
  const fill: Fill = { type: 'gradient', stops: [{ at: 0, color: { rgb: 'FFFF00' } }, { at: 1, color: { rgb: '0000FF' } }], path: 'circle', focus: { left: 0.5, top: 0.5, right: 0.5, bottom: 0.5 } };
  const presentation = withSlide({ background: { fill } }), [slide] = openFile(await write(presentation), {}).all(T.Slide);
  expect(readShapes(records(findRecord(records(slide!), T.Drawing)!)[0]!).background?.props.fillType).toBe(6);
  expect((await back(presentation)).slides[0]!.background).toMatchObject({ fill });
});

test('a title gradient and a centered background stay distinct in the records and after reading', async () => {
  const fill: Fill = { type: 'gradient', path: 'shape', rotateWithShape: false, focus: { left: 0.5, top: 0.5, right: 0.5, bottom: 0.5 },
    stops: [{ at: 0, color: { rgb: 'FFFFFF' } }, { at: 1, color: { rgb: '006600' } }] };
  for (const followsTitle of [true, false]) {
    const background = { fill, ...(followsTitle && { followsTitle }) }, presentation = withSlide({ background });
    const [slide] = openFile(await write(presentation), {}).all(T.Slide);
    const props = readShapes(records(findRecord(records(slide!), T.Drawing)!)[0]!).background!.props;
    expect(props.fillType).toBe(6);
    expect(props.fillToLeft).toBe(followsTitle ? 0.5 : 0.5 - 1 / 65536);
    expect(!!props.metroBlob).toBe(!followsTitle);
    expect((await back(presentation)).slides[0]!.background).toEqual(background);
  }
});

test('a layout keeps shapes and a background of its own, before the master\'s and with them hidden', async () => {
  const { layout } = blank.slides[0]!, { master: masterId } = blank.layouts[layout]!, master = blank.masters[masterId]!;
  const fill = { type: 'solid', color: { rgb: '336699' } } as const;
  for (const showMasterShapes of [true, false]) {
    const own = { ...blank.layouts[layout]!, shapes: [box('90'), ...blank.layouts[layout]!.shapes], background: { fill }, showMasterShapes };
    const read = await back({ ...blank, masters: { ...blank.masters, [masterId]: { ...master, shapes: [box('91'), ...master.shapes] } }, layouts: { ...blank.layouts, [layout]: own } });
    const found = read.layouts[read.slides[0]!.layout]!;
    expect(found.shapes.filter(({ placeholder }) => !placeholder).map(({ name }) => name)).toEqual(['Box 90']);
    expect([found.background, found.showMasterShapes ?? true]).toEqual([{ fill }, showMasterShapes]);
    expect(Object.values(read.layouts).filter(({ background }) => background)).toHaveLength(1);
  }
});

test('animations: what happens on a click, by paragraph, along a path, with a color, a formula and a sound', async () => {
  const on = (shape: string, more: object = {}) => ({ target: { shape, ...more } });
  const effect = (type: 'clickEffect' | 'withEffect', id: number, children: readonly TimeNode[], more: Partial<TimeNode> = {}): TimeNode => ({
    type: 'parallel', nodeType: type, preset: { class: 'entr', id, subtype: 0 }, group: 0, fill: 'hold', start: [{ delay: 0 }], children, ...more,
  });
  const effects = [
    effect('clickEffect', 10, [
      { type: 'set', duration: 0.001, fill: 'hold', start: [{ delay: 0 }], attribute: ['style.visibility'], to: 'visible', ...on('2', { paragraphs: [1, 1] }) },
      { type: 'effect', duration: 0.5, transition: 'in', effect: 'fade', ...on('2', { paragraphs: [1, 1] }) },
    ], { followers: [{ type: 'audio', follows: 'sameClick', start: [{ event: 'onBegin', delay: 0 }], target: { sound: { media: 'bell.wav', name: 'bell.wav' } } }] }),
    effect('withEffect', 2, [
      { type: 'animate', duration: 1, steps: 'linear', valueType: 'number', attribute: ['ppt_x'], keyframes: [{ at: 0, value: '#ppt_x-.2' }, { at: 1, value: '#ppt_x' }], ...on('3') },
      { type: 'motion', duration: 2, path: 'M 0 0 L 0.25 0.5 E', origin: 'layout', attribute: ['ppt_x', 'ppt_y'], ...on('3') },
      { type: 'color', duration: 2, colorSpace: 'rgb', attribute: ['fillcolor'], to: { color: { theme: 'accent2' } }, ...on('3') },
      { type: 'rotate', duration: 2, by: 360, attribute: ['r'], ...on('3') },
    ]),
  ];
  const root: TimeNode = { type: 'parallel', nodeType: 'tmRoot', duration: 'indefinite', restart: 'never', children: [{
    type: 'sequence', nodeType: 'mainSeq', duration: 'indefinite', concurrent: true, next: [{ event: 'onNext', delay: 0, target: { slide: true } }], previous: [{ event: 'onPrev', delay: 0, target: { slide: true } }],
    children: [{ type: 'parallel', fill: 'hold', start: [{ delay: 'indefinite' }], children: effects }],
  }] };
  const timing: Timing = { root, builds: [{ type: 'text', shape: '2', group: 0, by: 'p', expanded: true }] };
  const text = box('2', { text: richText([paragraph('one'), paragraph('two')]) }), media = { 'bell.wav': { type: 'audio/wav', data: new TextEncoder().encode('RIFF....WAVE') } };
  const read = await back(withSlide({ shapes: [text, box('3')], timing }, { media })), [slide] = read.slides, [first, second] = slide!.shapes.map(({ id }) => id);
  const named = JSON.parse(JSON.stringify(timing).replaceAll('"shape":"2"', `"shape":"${first}"`).replaceAll('"shape":"3"', `"shape":"${second}"`)) as Timing;
  const [sound] = Object.keys(read.media);
  expect(slide!.timing).toMatchObject(JSON.parse(JSON.stringify(named).replaceAll('"media":"bell.wav"', `"media":"${sound}"`)) as object);
});

test('text without a font of its own has that of the theme of its slide, on every master', async () => {
  const [id = ''] = blank.masterOrder, master = blank.masters[id]!, theme = blank.themes[master.theme]!, layout = blank.slides[0]!.layout, plain = [box('2', { text: richText('plain') })];
  const deck: Presentation = {
    ...blank, themes: { ...blank.themes, other: { ...theme, name: 'Other', minor: { ...theme.minor, latin: 'Georgia' } } }, masterOrder: [id, 'second'],
    masters: { ...blank.masters, second: { ...master, theme: 'other', layouts: ['there'] } }, layouts: { ...blank.layouts, there: { ...blank.layouts[layout]!, master: 'second' } },
    slides: [{ ...blank.slides[0]!, shapes: plain }, { ...blank.slides[0]!, id: '300', layout: 'there', shapes: plain }],
  };
  const read = await back(deck);
  expect(read.defaultText?.levels[0]?.character?.font?.latin).toBe('+mn-lt');
  expect(read.slides.map(({ shapes: [shape] }) => shape?.type === 'shape' && shape.text?.blocks.map((block) => 'content' in block && block.content.map(({ props }) => props.font)))).toEqual([[[undefined]], [[undefined]]]);
  expect(read.slides.map((slide) => read.themes[read.masters[read.layouts[slide.layout]!.master]!.theme]!.minor.latin)).toEqual([theme.minor.latin, 'Georgia']);
});

test('a font that all text is said to have is stated where the slide\'s theme has another', async () => {
  const [id = ''] = blank.masterOrder, master = blank.masters[id]!, theme = blank.themes[master.theme]!, layout = blank.slides[0]!.layout, plain = [box('2', { text: richText('plain') })];
  const levels = Array.from({ length: 9 }, () => ({ character: { font: { latin: theme.minor.latin } } }));
  const deck: Presentation = {
    ...blank, defaultText: { levels }, themes: { ...blank.themes, other: { ...theme, name: 'Other', minor: { ...theme.minor, latin: 'Georgia' } } }, masterOrder: [id, 'second'],
    masters: { ...blank.masters, second: { ...master, theme: 'other', layouts: ['there'] } }, layouts: { ...blank.layouts, there: { ...blank.layouts[layout]!, master: 'second' } },
    slides: [{ ...blank.slides[0]!, shapes: plain }, { ...blank.slides[0]!, id: '300', layout: 'there', shapes: plain }],
  };
  const read = await back(deck), fonts = read.slides.map((slide) => {
    const [shape] = slide.shapes, sheet = sheetOf(read, slide), own = shape?.type === 'shape' && shape.text?.blocks[0], props = own && 'content' in own ? own.content[0]!.props : {};
    const { font } = cascadeCharacter([...stylesOf(shape!, sheet, {}), asListStyle(props)], 0);
    return font?.latin === '+mn-lt' ? sheet.theme.minor.latin : font?.latin;
  });
  expect(fonts).toEqual([theme.minor.latin, theme.minor.latin]);
});

test('a master may have two bodies, which have places of their own', async () => {
  const [id, master] = Object.entries(blank.masters)[0]!, body = master.shapes.find((shape) => shape.type === 'shape' && shape.placeholder?.type === 'body')!;
  const again = await back({ ...blank, masters: { ...blank.masters, [id]: { ...master, shapes: [...master.shapes, { ...body, id: '99' }] } } });
  expect(Object.values(again.masters)[0]!.shapes.filter((shape) => 'placeholder' in shape && shape.placeholder?.type === 'body')).toHaveLength(2);
});

test('WordArt keeps its text in a placeholder too', async () => {
  const [title] = await shapes({ ...box('2', { text: richText('Arched'), body: { warp: { preset: 'textArchUp' } } }), placeholder: { type: 'centeredTitle' } });
  expect(title).toMatchObject({ placeholder: { type: 'centeredTitle' }, body: { warp: { preset: 'textArchUp' } }, text: { blocks: [{ content: [{ text: 'Arched' }] }] } });
  // Others find it where titles are.
  const file = await write(withSlide({ shapes: [{ ...box('2', { text: richText('Arched'), body: { warp: { preset: 'textArchUp' } } }), placeholder: { type: 'title' } }] }));
  expect(new TextDecoder('latin1').decode(file)).toContain('Arched');
});

test('a picture keeps what only DrawingML can say, and of a group and of comments it is said that it is lost', async () => {
  const messages: string[] = [], media = { 'p.png': { type: 'image/png', data: PIXEL } }, image = { type: 'image', media: 'p.png' } as const;
  const picture: Picture = { type: 'picture', id: '2', frame, image, title: 'A title', decorative: true, locks: ['aspect', 'resize'] };
  const group: Group = { type: 'group', id: '3', title: 'Lost', frame, inner: frame, children: [box('4')] };
  const deck = withSlide({ shapes: [picture, group], comments: [{ id: '1.1', author: '1', text: richText('done'), resolved: true }] }, { media, commentAuthors: { 1: { name: 'Ann' } } });
  const [read] = (await back(deck)).slides[0]!.shapes;
  expect(read).toMatchObject({ title: 'A title', decorative: true, locks: ['aspect', 'resize'] });
  await write(deck, { onWarning: ({ message }) => messages.push(message) });
  expect(messages).toEqual(['Comments do not say any more that they are resolved', expect.stringContaining('Titles of groups')]);
});

test('a sound that is somewhere else has no place in an animation, and that is said', async () => {
  const messages: string[] = [], play: TimeNode = { type: 'audio', target: { sound: { url: 'http://example.com/bell.wav' } } };
  await write(withSlide({ timing: { root: { type: 'parallel', children: [play] } } }), { onWarning: ({ message }) => messages.push(message) });
  expect(messages).toEqual([expect.stringContaining('A sound of an animation was left out')]);
});

test('deeper levels of the master say only what differs from the level above, as PowerPoint has it', async () => {
  const [id, master] = Object.entries(blank.masters)[0]!, level = (indentStart: number, size: number) => ({ paragraph: { indentStart, indentFirst: 0 }, character: { size } });
  const levels = [level(0, 32), level(36, 28), level(72, 28), level(108, 20), level(144, 20)];
  const file = await write({ ...blank, masters: { ...blank.masters, [id]: { ...master, bodyStyle: { levels } } } });
  const found = read(file).masters, style = Object.values(found)[0]!.bodyStyle!;
  expect(style.levels.slice(0, 5)).toMatchObject(levels);
  const [part] = openFile(file, {}).all(T.MainMaster), body = records(part!).find(({ type, instance }) => type === T.TextMasterStyle && instance === 1)!;
  const third = new DataView(body.data.buffer, body.data.byteOffset); // how much there is for all five: whole levels take more than 60 bytes each
  expect([third.getUint16(0, true), body.data.length < 5 * 60]).toEqual([5, true]);
});

// What a program sees that knows the old records alone: they are read as if the DrawingML beside them were unknown.
async function oldRecords(presentation: Presentation): Promise<Presentation> {
  const file = (await write(presentation)).slice();
  for (let i = 0; i + 1 < file.length; i++) if (file[i] === 0xa9 && (file[i + 1] === 0xc3 || file[i + 1] === 0x83)) file[i] = 0xb9; // the property that holds it
  return read(file);
}

const wordsOf = ({ table }: TableFrame): string[][] => table.rows.map(({ cells }) => cells.map(({ text }) => JSON.stringify(text).match(/"text":"(\w+)"/)?.[1] ?? ''));

test('the first column of a table from right to left is the one on the right, with and without its DrawingML', async () => {
  const table: TableFrame = {
    type: 'table', id: '2', frame: { x: 72, y: 72, width: 200, height: 30 },
    table: { rtl: true, columns: [{ id: '1', width: 120 }, { id: '2', width: 80 }], rows: [{ id: '1', height: 30, cells: [{ text: richText('First') }, { text: richText('Second') }] }] },
  };
  const given = withSlide({ shapes: [table] });
  for (const presentation of [await back(given), await oldRecords(given)]) {
    const [read] = presentation.slides[0]!.shapes as [TableFrame];
    expect([read.table.rtl, read.table.columns.map(({ width }) => width), wordsOf(read)]).toEqual([true, [120, 80], [['First', 'Second']]]);
  }
});

test('columns and rows that no cell begins at are kept: the cells of older versions do not show them', async () => {
  const cell = (text: string, more: object = {}) => ({ text: richText(text), ...more });
  const [across, down, both] = (['across', 'down', 'both'] as const).map((merged) => cell('', { merged }));
  const style = '{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}', columns = [80, 80, 40].map((width, i) => ({ id: String(i), width }));
  const table: TableFrame = {
    type: 'table', id: '2', frame: { x: 72, y: 72, width: 200, height: 90 },
    table: {
      style, columns, rows: [
        { id: '1', height: 30, cells: [cell('Wide', { columnSpan: 2, rowSpan: 2 }), across!, cell('Tall', { rowSpan: 2 })] },
        { id: '2', height: 30, cells: [down!, both!, down!] },
        { id: '3', height: 30, cells: [cell('Below', { columnSpan: 2 }), across!, cell('Last')] },
      ],
    },
  };
  const [read] = (await back(withSlide({ shapes: [table] }))).slides[0]!.shapes as [TableFrame];
  expect([read.table.style, read.table.columns.map(({ width }) => width), wordsOf(read)]).toEqual([style, [80, 80, 40], [['Wide', '', 'Tall'], ['', '', ''], ['Below', '', 'Last']]]);
});

test('pictures, sounds and documents are in the file once: what the old records say all of has no DrawingML with a copy of them', async () => {
  const noise = (seed: number): Uint8Array => { let x = seed; return Uint8Array.from({ length: 40_000 }, () => (x = (x * 1103515245 + 12345) & 0x7fffffff) >>> 16 & 255); }; // which does not become smaller
  const png = new Uint8Array(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'));
  const media = { a: { type: 'image/png', data: new Uint8Array([...png, ...noise(1)]) }, b: { type: 'image/png', data: new Uint8Array([...png, ...noise(2)]) }, s: { type: 'audio/wav', data: noise(3) } };
  const frame = { x: 72, y: 72, width: 100, height: 100 }, bare = { fill: { type: 'none' }, line: { fill: { type: 'none' } } } as const, image = { type: 'image', media: 'a' } as const;
  const shapes: Drawing[] = [
    { type: 'picture', id: '2', frame, image }, { type: 'picture', id: '3', frame, image, placeholder: { type: 'object', index: 1 } }, { type: 'picture', id: '4', frame, image, ...bare, placeholder: { type: 'object', index: 2 } },
    { type: 'picture', id: '5', frame, image, media: { kind: 'audio', media: 's' }, link: { action: 'ppaction://media' } }, box('6', { frame, fill: { type: 'image', media: 'b', rotateWithShape: false } }),
  ];
  const background: Background = { fill: { type: 'image', media: 'b', rotateWithShape: false } }, given = withSlide({ shapes }, { media });
  const [master] = Object.keys(given.masters) as [string], slides = [...given.slides, { ...given.slides[0]!, id: 'own', shapes: [], background }, { ...given.slides[0]!, id: 'other', shapes: [] }];
  const presentation = { ...given, slides, masters: { ...given.masters, [master]: { ...given.masters[master]!, background } } }, file = await write(presentation), read = await back(presentation);
  expect(file.length).toBeLessThan(3 * 40_000 + 60_000);
  const names = Object.keys(read.media), idOf = (id: keyof typeof media): string => names.find((name) => Buffer.compare(Buffer.from(read.media[name]!.data), Buffer.from(media[id].data)) === 0)!;
  expect(read.slides[0]!.shapes).toMatchObject([
    { image: { media: idOf('a') } }, { image: { media: idOf('a') }, placeholder: { type: 'object' } }, { ...bare, image: { media: idOf('a') } }, { media: { kind: 'audio', media: idOf('s') } }, { fill: { media: idOf('b') } },
  ]);
  expect(read.slides[0]!.shapes[1]).not.toHaveProperty('effects');
  expect(read.slides.map((slide) => slide.background)).toEqual([undefined, { fill: { ...background.fill, media: idOf('b') } }, undefined]);
  expect(Object.values(read.masters)[0]!.background).toEqual({ fill: { ...background.fill, media: idOf('b') } });
});

test('what Office notes in a picture for itself is not worth a copy of it, but what can be seen is', async () => {
  const media = { a: { type: 'image/png', data: new Uint8Array(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')) } };
  const uri = (id: string, content: string): string => `<a:extLst><a:ext uri="{${id}}">${content}</a:ext></a:extLst>`;
  const picture: Picture = { type: 'picture', id: '2', frame: { x: 72.01, y: 72, width: 100.03, height: 100 }, image: { type: 'image', media: 'a' } };
  const copies = async (shape: Picture): Promise<number> => Buffer.from(await write(withSlide({ shapes: [shape] }, { media }))).toString('latin1').split('drs/media/image').length - 1;
  const noted: Picture = {
    ...picture, blackWhite: 'auto', locks: ['aspect', 'arrowheads'], extra: `<p:pic><p:nvPicPr><p:cNvPr>${uri('FF2B5EF4-FFF2-40B4-BE49-F238E27FC236', '<a16:creationId id="{1}"/>')}</p:cNvPr></p:nvPicPr></p:pic>`,
    image: { ...picture.image, rotateWithShape: true, extra: `<a:blip cstate="print">${uri('28A0092B-C50C-407E-A947-70E740481C1C', '<a14:useLocalDpi val="0"/>')}</a:blip>` },
  };
  expect(await copies(noted)).toBe(0);
  expect(await copies({ ...noted, image: { ...picture.image, extra: `<a:blip>${uri('BEBA8EAE-BF5A-486C-A8C5-ECC9F3942E4B', '<a14:imgProps/>')}</a:blip>` } })).toBeGreaterThan(0);
  expect(await copies({ ...noted, effects: { softEdge: { radius: 5 } } })).toBeGreaterThan(0);
});

test('a title whose DrawingML says that it belongs nowhere is the one of the layout, and a second one stands where its anchor says', async () => {
  const nowhere = { type: 'title', index: 4294967295 } as const, title = (id: string, text: string): Shape => ({ type: 'shape', id, placeholder: nowhere, text: richText(text) });
  const given = withSlide({ shapes: [title('2', 'First'), title('3', 'Second')] }), read = await back(given), [first, second] = read.slides[0]!.shapes, layout = read.layouts[read.slides[0]!.layout]!;
  expect(layout.shapes.filter(({ placeholder }) => placeholder?.type === 'title' || placeholder?.type === 'centeredTitle')).toHaveLength(1);
  expect([first!.placeholder?.index, first!.frame]).toEqual([undefined, undefined]);
  expect([second!.placeholder?.index, second!.frame === undefined]).toEqual([4294967295, false]);
});

test('text that is shrunk to fit has the sizes that come of it in the old records, and its own beside them', async () => {
  const given = box('2', {
    body: { fit: { type: 'text', scale: 0.85, spacing: 0.8 } },
    text: richText([paragraph([{ text: 'Small', props: { size: 32 } }], { spaceBefore: 10 }), paragraph([{ text: 'er', props: { size: 28 } }], { lineSpacing: { multiple: 1.2 } })]),
  });
  const old = (await oldRecords(withSlide({ shapes: [given] }))).slides[0]!.shapes[0] as Shape, [kept] = await shapes(given);
  expect(old.text!.blocks).toMatchObject([
    { props: { lineSpacing: { multiple: 0.8 }, spaceBefore: 8.5 }, content: [{ props: { size: 27 } }] }, { props: { lineSpacing: { multiple: 1 } }, content: [{ props: { size: 24 } }] },
  ]);
  expect(kept).toMatchObject({ body: { fit: { type: 'text', scale: 0.85, spacing: 0.8 } }, text: { blocks: [{ props: { spaceBefore: 10 }, content: [{ props: { size: 32 } }] }, { content: [{ props: { size: 28 } }] }] } });
});

test('a box far larger than the text it is to fit is not said to fit it in the old records', async () => {
  const text = richText([paragraph([{ text: 'One line', props: { size: 18 } }])]), body = { fit: { type: 'shape' } } as const, low = { ...frame, height: 30 };
  const fits = async (shape: Shape): Promise<unknown> => ((await oldRecords(withSlide({ shapes: [shape] }))).slides[0]!.shapes[0] as Shape).body?.fit;
  expect(await fits(box('2', { text, body }))).toEqual({ type: 'none' });
  expect(await fits(box('2', { text, body, frame: low }))).toEqual({ type: 'shape' });
  expect(await shapes(box('2', { text, body }))).toMatchObject([{ body, frame }]);
});

test('a picture one can see through is a shape filled with it in the old records', async () => {
  const media = { 'image1.png': { type: 'image/png', data: PIXEL } }, picture: Picture = { type: 'picture', id: '2', frame, image: { type: 'image', media: 'image1.png', opacity: 0.6 } };
  const given = withSlide({ shapes: [picture] }, { media }), [old] = (await oldRecords(given)).slides[0]!.shapes, [kept] = (await back(given)).slides[0]!.shapes;
  expect(old).toMatchObject({ type: 'shape', frame, fill: { type: 'image', opacity: expect.closeTo(0.6, 3) } });
  expect(kept).toMatchObject({ type: 'picture', frame, image: { opacity: 0.6 } });
});

test('notes may have a second text, which is in no place of its own', async () => {
  const notes = ['One', 'Two'].map((text, i): Shape => box(String(i + 2), { placeholder: { type: 'body', index: 1 }, text: richText(text) }));
  const { slides: [slide] } = await back(withSlide({ notes: { shapes: notes } })); // which also checks the file
  expect(slide!.notes!.shapes.map((shape) => shape.type === 'shape' && shape.placeholder?.type)).toEqual(['body', 'body']);
});

test('an embedded document that nobody changed keeps all that was around it, and another one in its place is written', async () => {
  const [one, two] = [1, 2].map((last) => Uint8Array.from([0x50, 0x4b, 3, 4, last])) as [Uint8Array, Uint8Array], storage = writeCfb({ entries: [['Package', one], ['\x01CompObj', Uint8Array.from([7, 7, 7, 7, 7, 7, 7, 7])]] });
  const shape: ObjectFrame = { type: 'object', id: '2', frame, program: 'Excel.Sheet.12', data: 'sheet.xlsx', image: { type: 'image', media: 'shown.png' } };
  const first = await back(withSlide({ shapes: [shape] }, { media: { 'sheet.xlsx': { type: 'application/x-ole-storage', data: storage }, 'shown.png': { type: 'image/png', data: PIXEL } } }));
  const embedded = (file: Uint8Array): readonly string[] => // the streams of what is in it
    [...readCfb(readStorage(findRecord(records(openFile(file, {}).stream(MAIN)!), T.ExOleObjStg))!).entries.keys()];
  const found = first.slides[0]!.shapes[0] as ObjectFrame;
  expect(first.media[found.data!]!.data).toEqual(one);
  expect(embedded(await write(first))).toContain('\x01CompObj');
  const changed = { ...first, media: { ...first.media, [found.data!]: { ...first.media[found.data!]!, data: two } } };
  expect(embedded(await write(changed))).not.toContain('\x01CompObj');
  expect(((await back(changed)).media)[found.data!]!.data).toEqual(two);
});

test('a link to a place that is no slide, and what the document says of the language of all text, stay', async () => {
  const text = richText([paragraph([{ text: 'There', props: { link: { url: '#Appendix' } } }, { text: ' and ', props: {} }, { text: 'there', props: { link: { url: 'http://example.com/a#b' } } }])]);
  const defaultText = { base: { character: { language: 'de-DE', languageEastAsian: 'ja-JP' } }, levels: [] };
  const found = await back(withSlide({ shapes: [box('2', { text })] }, { defaultText })), shape = found.slides[0]!.shapes[0] as Shape, [block] = shape.text!.blocks;
  expect(block?.type === 'paragraph' && (block as Paragraph).content.flatMap(({ props }) => props.link?.url ?? [])).toEqual(['#Appendix', 'http://example.com/a#b']);
  expect(cascadeCharacter([found.defaultText], 0)).toMatchObject({ language: 'de-DE', languageEastAsian: 'ja-JP' });
});

test('the old records of a formula look like the formula: bold, and of its size', async () => {
  const formula = embedded({ type: 'math', omml: '<m:oMath xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><m:r><a:rPr sz="3000" b="1"/><m:t>x+1</m:t></m:r></m:oMath>' } as TextMath);
  const old = (await oldRecords(withSlide({ shapes: [box('2', { text: richText([paragraph([formula])]) })] }))).slides[0]!.shapes[0] as Shape;
  expect(old.text!.blocks).toMatchObject([{ content: [{ text: 'x+1', props: { bold: true, size: 30 } }] }]);
});

test('the binary ruler retains a hanging indent wider than the left margin', async () => {
  const text = richText([paragraph('Hanging bullet', {
    bullet: { type: 'character', text: '•' }, indentStart: 27, indentFirst: -42.5,
  })]);
  const doc = withSlide({ shapes: [box('2', { text })] });
  const old = (await oldRecords(doc)).slides[0]!.shapes[0] as Shape;
  expect(old.listStyle?.levels[0]?.paragraph).toMatchObject({ indentStart: 27, indentFirst: -42.5 });
  await back(doc);
});

test('of paragraphs with indents and tabs of their own, older versions get those of most of them, and the tabs that are used', async () => {
  const text = richText([
    paragraph('Heading', { tabs: [{ at: 300 }] }), paragraph('one', { indentStart: 27, indentFirst: -27 }), paragraph('two\t2', { indentStart: 27, indentFirst: -27, tabs: [{ at: 100 }] }),
  ]);
  const old = (await oldRecords(withSlide({ shapes: [box('2', { text })] }))).slides[0]!.shapes[0] as Shape, [kept] = await shapes(box('2', { text }));
  expect(old.listStyle?.levels[0]?.paragraph).toMatchObject({ indentStart: 27, indentFirst: -27, tabs: [{ at: 100 }] });
  const [heading, one, two] = (kept as Shape).text!.blocks as Paragraph[];
  expect([heading!.props.tabs, one!.props.indentStart, two!.props.tabs]).toEqual([[{ at: 300 }], 27, [{ at: 100 }]]);
});

test('the picture of an embedded document names it', async () => {
  const media = { 'formula.bin': { type: 'application/vnd.openxmlformats-officedocument.oleObject', data: writeCfb({ entries: [['Equation Native', Uint8Array.from([1, 2, 3])]] }) }, 'shown.png': { type: 'image/png', data: PIXEL } };
  const object = (id: string): ObjectFrame => ({ type: 'object', id, frame, program: 'Equation.3', data: 'formula.bin', image: { type: 'image', media: 'shown.png' } });
  const file = await write(withSlide({ shapes: [object('2'), object('3')] }, { media })), slide = records(openFile(file, {}).stream(MAIN)!).find(({ type }) => type === T.Slide)!;
  const shapes = readShapes(records(findRecord(records(slide), T.Drawing)!)[0]!).shapes;
  const named = shapes.map(({ host }) => findRecord(host.flatMap((record) => records(record)), T.ExObjRef)?.data[0]);
  expect(named).toEqual([1, 2]);
  expect(shapes.map(({ props }) => props.pictureId)).toEqual(named);
});
