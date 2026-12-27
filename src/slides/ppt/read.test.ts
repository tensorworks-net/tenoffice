// Presentations as PowerPoint 97 to 2003 left them. They are made by the writer, and then what it adds for PowerPoint 2007
// and later is taken away: its records get a number that nobody knows.
import { expect, test } from 'vitest';
import { DOCUMENT_SUMMARY, writeOleProperties } from '../../core/document/ole-properties.ts';
import type { Drawing, Placeholder, Shape, TableFrame } from '../../core/drawing/model.ts';
import { PATTERN, PICTURE } from '../../core/ole/art/index.ts';
import { bytes, concat, findRecord, isContainer, records, utf16, writeContainer, writeRecord, type OleRecord } from '../../core/ole/records.ts';
import { Reader } from '../../core/image/reader.ts';
import { readCfb, readStream, writeCfb } from '../../core/package/cfb.ts';
import type { CharacterProps } from '../../core/text/properties.ts';
import { isParagraph, paragraph, richText, run } from '../../core/text/text.ts';
import { createPresentation } from '../create.ts';
import type { Presentation, TimeNode } from '../model.ts';
import { markText, readFooters } from './footers.ts';
import { T } from './names.ts';
import type { Objects } from './objects.ts';
import { readOldAnimations } from './old-animation.ts';
import { read } from './read.ts';
import { DEFAULT_SCHEME, schemeOn } from './scheme.ts';
import type { PageShapes } from './shapes.ts';
import { readBody } from './text.ts';
import { readCharacter, settle } from './text-style.ts';
import { write } from './write.ts';

const MAIN = 'PowerPoint Document', HEADER = 8, UNKNOWN = 2999, METRO = 0x3a9, UNKNOWN_PROPERTY = 0x3b5, TABLES = new Set([0xf00b, 0xf121, 0xf122]);
const LATER = new Set<number>(Object.entries(T).filter(([name]) => name.startsWith('RoundTrip')).map(([, type]) => type));

// `arrangements` are those of the slides, with the kinds of their placeholders.
type Arranged = readonly [geometry: number, ...kinds: number[]];
function asOld(file: Uint8Array, arrangements: readonly Arranged[] = [], hidden: ReadonlySet<number> = LATER): Uint8Array {
  const storage = readCfb(file), main = readStream(storage, MAIN)!, view = new DataView(main.buffer, main.byteOffset, main.length);
  let slide = 0;
  const hide = (list: readonly OleRecord[]): void => {
    for (const record of list) {
      const start = record.data.byteOffset - main.byteOffset, arranged = record.type === T.Slide && arrangements[slide++];
      if (arranged) main.set([arranged[0], 0, 0, 0, ...arranged.slice(1)], start + HEADER); // its first record is the SlideAtom
      if (hidden.has(record.type)) view.setUint16(start - HEADER + 2, UNKNOWN, true);
      else if (TABLES.has(record.type)) {
        for (let i = 0; i < record.instance; i++) {
          const number = view.getUint16(start + i * 6, true);
          if ((number & 0x3fff) === METRO) view.setUint16(start + i * 6, (number & 0xc000) | UNKNOWN_PROPERTY, true);
        }
      } else if (isContainer(record)) hide(records(record));
    }
  };
  hide(records(main));
  return writeCfb({ entries: [...storage.entries].map(([name, content]) => [name, name === MAIN ? main : content] as const) });
}

const blank = createPresentation();
const back = async (presentation: Presentation, arrangements?: readonly Arranged[]): Promise<Presentation> => read(asOld(await write(presentation), arrangements));
const withShapes = (shapes: readonly Drawing[], changes: Partial<Presentation> = {}): Presentation => ({ ...blank, ...changes, slides: [{ ...blank.slides[0]!, shapes }] });

test('a theme is made of the colors of the scheme and the fonts of the styles', async () => {
  const [name = ''] = Object.keys(blank.themes), theme = blank.themes[name]!;
  const colors = { ...theme.colors, dk1: { rgb: '101010' }, lt2: { rgb: 'EEEEDD' }, accent1: { rgb: '123456' }, hlink: { rgb: 'AA0000' } };
  const found = await back({ ...blank, themes: { [name]: { ...theme, colors, major: { ...theme.major, latin: 'Georgia' }, minor: { ...theme.minor, latin: 'Verdana' } } } });
  const [read] = Object.values(found.themes);
  expect(read).toMatchObject({ colors: { dk1: { rgb: '101010' }, lt2: { rgb: 'EEEEDD' }, accent1: { rgb: '123456' }, hlink: { rgb: 'AA0000' } }, major: { latin: 'Georgia' }, minor: { latin: 'Verdana' } });
});

test('slides have one of the arrangements that there were before layouts', async () => {
  const TITLE = 13, BODY = 14, CENTERED = 15, SUBTITLE = 16, OBJECT = 19, one = blank.slides[0]!;
  const wanted: readonly (readonly [type: string, ...Arranged])[] = [['title', 0, CENTERED, SUBTITLE], ['tx', 1, TITLE, BODY], ['obj', 1, TITLE, OBJECT], ['txAndObj', 8, TITLE, BODY, OBJECT], ['blank', 16]];
  const found = await back({ ...blank, slides: wanted.map(([type]) => ({ ...one, id: type })) }, wanted.map(([, ...arranged]) => arranged));
  const layouts = found.slides.map(({ layout }) => found.layouts[layout]!);
  expect(layouts.map(({ type }) => type)).toEqual(wanted.map(([type]) => type));
  expect(layouts.map(({ shapes }) => shapes.flatMap(({ placeholder }) => (placeholder && !/date|footer|slideNumber/.test(placeholder.type) ? [placeholder.type] : [])))).toEqual([
    ['centeredTitle', 'subtitle'], ['title', 'body'], ['title', 'object'], ['title', 'body', 'object'], [],
  ]);
});

test('slides that name no layout get one of the master\'s with places for the same things', async () => {
  const TITLE = 13, BODY = 14, one = blank.slides[0]!, at = { x: 0, y: 0, width: 100, height: 50 };
  const holding = (...types: readonly Placeholder['type'][]): Drawing[] => types.map((type, i) => ({ type: 'shape', id: String(i + 2), frame: at, placeholder: { type, ...(i && { index: i }) }, text: richText('x') }));
  const slides = [holding('centeredTitle', 'subtitle'), holding('title', 'object'), holding('title'), holding('title', 'body', 'body'), []].map((shapes, i) => ({ ...one, id: String(i + 1), shapes }));
  const written = await write({ ...blank, slides }), unnamed = new Set<number>([T.RoundTripLayoutId]);
  const layoutsOf = ({ slides: list, layouts }: Presentation) => list.map(({ layout }) => layouts[layout]!.type);
  expect(layoutsOf(read(asOld(written, [], unnamed)))).toEqual(['title', 'obj', 'titleOnly', 'twoObj', 'blank']);
  const told = read(asOld(written, [[1, TITLE, BODY], [1, TITLE, BODY]], unnamed)); // by the arrangement, whatever is there now
  expect(layoutsOf(told).slice(0, 2)).toEqual(['obj', 'obj']);
  expect(Object.keys(told.layouts)).toHaveLength(Object.keys(blank.layouts).length);
});

test('cells and lines that are marked as a table are one, with cells that are merged', async () => {
  const cell = (text: string, more: object = {}) => ({ text: richText([paragraph([{ text, props: {} }])]), ...more });
  const line = { fill: { type: 'solid', color: { rgb: 'FF0000' } }, width: 3 } as const;
  const table: TableFrame = {
    type: 'table', id: '5', frame: { x: 50, y: 60, width: 300, height: 80 }, table: {
      columns: [{ id: '1', width: 100 }, { id: '2', width: 200 }], rows: [
        { id: '1', height: 40, cells: [cell('wide', { columnSpan: 2, fill: { type: 'solid', color: { rgb: '00FF00' } } }), cell('', { mergedAcross: true })] },
        { id: '2', height: 40, cells: [cell('a', { borders: { right: line } }), cell('b', { borders: { left: line } })] },
      ],
    },
  };
  const [found] = (await back(withShapes([table]))).slides[0]!.shapes;
  expect(found).toMatchObject({ type: 'table', frame: table.frame, table: { columns: [{ width: 100 }, { width: 200 }], rows: [{ height: 40 }, { height: 40 }] } });
  const rows = found?.type === 'table' ? found.table.rows : [];
  expect(rows[0]!.cells[0]).toMatchObject({ columnSpan: 2, fill: { type: 'solid', color: { rgb: '00FF00' } } });
  expect(rows[1]!.cells.map(({ text }) => text?.blocks.length)).toEqual([1, 1]);
  expect(rows[1]!.cells[0]!.borders?.right).toMatchObject(line);
});

test('bullets that PowerPoint 2000 added: numbers and pictures', async () => {
  const media = { 'dot.png': { type: 'image/png', data: Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10, 1, 2, 3]) } };
  const numbered = { type: 'number', scheme: 'romanUcPeriod', start: 3 } as const, pictured = { type: 'picture', picture: 'dot.png' } as const;
  const shape: Shape = {
    type: 'shape', id: '2', geometry: { preset: 'rect' }, frame: { x: 10, y: 20, width: 200, height: 100 },
    text: richText([paragraph([{ text: 'third', props: {} }], { bullet: numbered }), paragraph([{ text: 'dot', props: {} }], { bullet: pictured })]),
  };
  const found = await back(withShapes([shape], { media })), [read] = found.slides[0]!.shapes, blocks = read?.type === 'shape' ? read.text?.blocks ?? [] : [];
  const [first, second] = blocks.map((block) => ('content' in block ? block.props.bullet : undefined));
  expect(first).toMatchObject(numbered);
  expect(second).toMatchObject({ type: 'picture' });
  expect(found.media[second!.picture!]?.data).toEqual(media['dot.png'].data);
});

// ---- animations ----

interface Old { readonly flags?: number; readonly order: number; readonly delay?: number; readonly build?: number; readonly effect: number; readonly direction?: number; readonly after?: number }
const animated = ({ flags = 0, order, delay = 0, build = 1, effect, direction = 0, after = 0 }: Old): OleRecord => records(writeContainer(T.AnimationInfo, [
  writeRecord(T.AnimationInfoAtom, concat([bytes('u4 u2 u2 u4 i4 i2 u2', 0xfe0000ff, flags, 0, 0, delay, order, 1), bytes('u1', build, effect, direction, after, 0, 0, 0, 0)]), { version: 1 }),
]))[0]!;
const AUTOMATIC = 4, FLY = 12, WIPE = 10, LEVELS = [0, 1, 0];
const lines: Shape = { type: 'shape', id: 'lines', text: richText(LEVELS.map((level, i) => paragraph([{ text: `line ${i}`, props: {} }], { level }))) };
const box: Shape = { type: 'shape', id: 'box' };

function timingBy(found: ReadonlyMap<string, OleRecord>, ...shapes: readonly Shape[]) {
  const nothing = new Map<never, never>(), clients = new Map([...found].map(([id, animation]) => [id, { text: [], animation }]));
  const page: PageShapes = { shapes, ids: nothing, clients, props: nothing, texts: nothing }, objects: Objects = { links: nothing, embedded: nothing, media: nothing, sounds: nothing };
  return readOldAnimations(page, objects);
}
const timingOf = (...all: readonly (readonly [Shape, Old])[]) => timingBy(new Map(all.map(([{ id }, old]) => [id, animated(old)])), ...all.map(([shape]) => shape));
const clicksOf = (root: TimeNode | undefined): string[] => (root?.children?.[0]?.children ?? []).map(({ children = [] }) => children.flatMap(({ children: effects = [] }) => effects).map(
  ({ nodeType, preset, children: [first] = [] }) => `${nodeType} ${preset?.id}/${preset?.subtype} ${first?.target?.shape}${first?.target?.paragraphs ? ` ${first.target.paragraphs.join('-')}` : ''}`).join(', '));

test('shapes that come in as PowerPoint 97 says it: in their order, on clicks or by themselves', () => {
  const timing = timingOf([box, { order: 2, effect: WIPE, direction: 1, flags: AUTOMATIC, delay: 1500 }], [{ ...box, id: 'first' }, { order: 1, effect: FLY, direction: 2 }]);
  expect(clicksOf(timing?.root)).toEqual(['clickEffect 2/2 first, afterEffect 22/4 box']);
  expect(timing?.root?.children?.[0]?.children?.[0]?.children?.[1]?.children?.[0]?.start).toEqual([{ delay: 1.5 }]);
});

test('text that comes in by paragraphs of a level, with those below them', () => {
  expect(clicksOf(timingOf([lines, { order: 1, effect: FLY, build: 2 }])?.root)).toEqual(['clickEffect 2/8 lines 0-0, withEffect 2/8 lines 1-1', 'clickEffect 2/8 lines 2-2']);
  expect(clicksOf(timingOf([lines, { order: 1, effect: FLY, build: 3 }])?.root)).toHaveLength(LEVELS.length);
  expect(timingOf([lines, { order: 1, effect: FLY, build: 3 }])?.builds).toEqual([{ type: 'text', shape: 'lines', group: 0, by: 'p', level: 2 }]);
});

test('text of one paragraph that comes in by paragraphs follows its shape, which waits for its click', () => {
  const BACKGROUND = 0x4000, one = { ...lines, text: richText('one line') };
  const root = timingOf([box, { order: 1, effect: FLY }], [one, { order: 2, effect: FLY, build: 2, flags: BACKGROUND }])?.root;
  expect(clicksOf(root)).toEqual(['clickEffect 2/8 box', 'clickEffect 2/8 lines, afterEffect 2/8 lines 0-0']);
});

test('what is left out of an animation: none, and records that are cut off, but not those of the oldest versions', () => {
  expect(timingOf([box, { order: 1, effect: FLY, build: 0 }])).toBeUndefined();
  const whole = findRecord(records(animated({ order: 1, effect: FLY })), T.AnimationInfoAtom)!.data;
  const cut = (length: number): OleRecord => records(writeContainer(T.AnimationInfo, [writeRecord(T.AnimationInfoAtom, whole.subarray(0, length))]))[0]!;
  expect([9, 24].map((length) => clicksOf(timingBy(new Map([['box', cut(length)]]), box)?.root))).toEqual([[], ['clickEffect 2/8 box']]);
});

test('the shadow of text stands out against the background and the text', async () => {
  const [name = ''] = Object.keys(blank.themes), theme = blank.themes[name]!, on = (back: string): Partial<Presentation> => ({
    themes: { [name]: { ...theme, colors: { ...theme.colors, lt1: { rgb: back }, dk1: { rgb: 'FFFFFF' }, lt2: { rgb: '6871B2' } } } },
  });
  const effects = { outerShadow: { color: { rgb: '000000' }, blur: 3, distance: 3, direction: 45, align: 'tl' } };
  const runs = ['CC0000', '000000', 'FFFFFF'].map((rgb) => run(rgb, { effects, color: { rgb } }));
  const shadows = async (changes: Partial<Presentation>, background?: string): Promise<unknown> => {
    const made = withShapes([{ type: 'shape', id: '2', frame: { x: 0, y: 0, width: 100, height: 50 }, text: richText([paragraph(runs)]) }], changes);
    const slides = made.slides.map((slide) => ({ ...slide, ...(background && { background: { fill: { type: 'solid', color: { rgb: background } } } as const }) }));
    const [shape] = (await back({ ...made, slides })).slides[0]!.shapes;
    const paragraphs = shape?.type === 'shape' ? shape.text?.blocks.filter(isParagraph) ?? [] : [];
    return paragraphs.flatMap(({ content }) => content.map(({ props }) => props.effects?.outerShadow?.color));
  };
  const colors = (...of: string[]): unknown => of.map((rgb) => ({ rgb }));
  expect(await shadows({})).toEqual(colors('C0C0C0', 'C0C0C0', 'C0C0C0'));
  expect(await shadows(on('000066'))).toEqual(colors('000000', 'FFFFFF', '000000'));
  expect(await shadows(on('000000'))).toEqual(colors('FFFFFF', 'FFFFFF', '6871B2')); // that of the scheme's shadows
  expect(await shadows(on('000066'), '000000')).toEqual(colors('FFFFFF', 'FFFFFF', '6871B2')); // the background that is there counts, not the scheme's
});

test('behind text is the first color of a fill, the back color of a pattern, and that of the scheme for a picture', () => {
  const scheme = ['000099', ...DEFAULT_SCHEME.slice(1)], [SOLID, TEXTURE] = [0, 2], red = 0x0000ff, green = 0x00ff00; // BBGGRR
  const behind = (fillType: number): unknown => schemeOn({ fillType, fillColor: red, fillBackColor: green }, scheme)[0];
  expect([SOLID, PATTERN, TEXTURE, PICTURE].map(behind)).toEqual(['FF0000', '00FF00', 'FF0000', '000099']);
  expect(schemeOn({ fillType: TEXTURE }, scheme)[0]).toBe('FFFFFF'); // white where it says nothing
});

test('a bullet has a color of its own only if its flag says so, there or on the level above', () => {
  const red = { rgb: 'FF0000' }, under = { props: {}, marked: true, own: { color: false } };
  expect(settle({ props: {}, look: { color: red } }, under).bullet).toBeUndefined();
  expect(settle({ props: {}, look: { color: red } }, { ...under, own: { color: true } }).bullet).toEqual({ color: red });
  expect(settle({ props: {}, own: { color: true } }, { ...under, look: { color: red } }).bullet).toEqual({ color: red });
  expect(settle({ props: {}, own: { color: false }, look: { color: red } }, under).bullet).toEqual({ color: 'text' });
});

test('a mark for the date is that of today although the slides show none', () => {
  const footers = (flags: number, ...own: Uint8Array[]) => readFooters(records(writeContainer(T.HeadersFooters, [writeRecord(T.HeadersFootersAtom, bytes('u2', 4, flags)), ...own]))[0]);
  const typed = writeRecord(T.String, bytes('u2', 0x31, 0x32));
  expect(markText({ type: 'date' }, footers(2, typed), 1)).toMatchObject({ type: 'field', field: 'datetime5' });
  expect(markText({ type: 'date' }, footers(4, typed), 1)).toBe('12');
  expect(markText({ type: 'date' }, footers(4), 1)).toBe('');  // of one's own, but none was typed
});

// Every layout that adds something to its master has a master of its own in the old records.
const line: Drawing = { type: 'shape', id: '90', frame: { x: 0, y: 0, width: 100, height: 10 }, geometry: { preset: 'rect' } };

test('a slide link with only a display name gets its destination from the Office hyperlink table', async () => {
  const first = withShapes([{ ...line, link: { anchor: '310', tooltip: 'Return' } }]).slides[0]!;
  const storage = readCfb(await write({ ...blank, slides: [first, { ...blank.slides[0]!, id: '310' }] }));
  const main = readStream(storage, MAIN)!, document = findRecord(records(main), T.Document)!;
  const links = findRecord(records(document), T.ExObjList)!, link = findRecord(records(links), T.ExHyperlink)!;
  const location = findRecord(records(link), T.String, 3)!;
  main.set(bytes('u2', UNKNOWN), location.at + 2); // leave only the display name 'Slide 2'

  const wide = (s: string) => concat([bytes('u4', 31, s.length + 1), utf16(s, true), new Uint8Array(s.length % 2 ? 0 : 2)]);
  const entry = (where: string, target = '', info = 7) => concat([bytes('u4', 3, 7, 3, 6, 3, 0, 3, info), wide(target), wide(where)]);
  const readLink = (...entries: Uint8Array[]) => {
    const data = concat([bytes('u4', entries.length * 6), ...entries]);
    const more = writeOleProperties({ custom: { _PID_HLINKS: 'x'.repeat(data.length - 1) } })[1]![1];
    more.set(bytes('u4', 65), more.length - data.length - 8); // VT_BLOB of the same size as the string
    more.set(data, more.length - data.length);
    const streams = [...storage.entries].map(([name, value]) => [name, name === MAIN ? main : name === DOCUMENT_SUMMARY ? more : value] as const);
    return read(writeCfb({ entries: streams })).slides[0]!.shapes[0]!.link;
  };
  expect(readLink(entry('310,2,Slide 2'))).toEqual({ anchor: '310', tooltip: 'Return' });
  expect(readLink(entry('310,2,Slide 2'), entry('310,2,Slide 2'))?.anchor).toBe('310');
  expect(readLink(entry('310,2,Slide 2', '', 0x20007))).toBeUndefined(); // marked for removal
  expect(readLink(entry('999,2,Slide 2'))).toBeUndefined(); // removed slide
  expect(readLink(entry('310,2,Slide 2', 'another.ppt'))).toBeUndefined();
  expect(readLink(entry('310,2,Slide 2'), entry('256,1,Slide 2'))).toBeUndefined();
  expect(readLink(bytes('u4', 3, 7))).toBeUndefined();
});

test('a layout with colors of its own keeps them, for its slides too', async () => {
  const [id = ''] = Object.keys(blank.layouts), layout = blank.layouts[id]!, theme = Object.values(blank.themes)[0]!, dark = { rgb: '003768' };
  const found = read(await write({ ...blank, layouts: { ...blank.layouts, [id]: { ...layout, shapes: [...layout.shapes, line], theme: { colors: { ...theme.colors, lt1: dark } } } } }));
  expect(Object.values(found.layouts).flatMap((one) => one.theme?.colors?.lt1 ?? [])).toEqual([dark]);
});

test('where the old style and the layout beside it differ to the eye, text that leaves it open has the old one', async () => {
  const [id = ''] = Object.keys(blank.layouts), layout = blank.layouts[id]!, title = { type: 'centeredTitle' } as const, usual = 44; // the size of titles on the master
  const styled = async (character: CharacterProps, old = usual, own: CharacterProps = {}) => {
    const there: Drawing = { type: 'shape', id: '91', frame: { x: 0, y: 20, width: 100, height: 10 }, placeholder: title, listStyle: { levels: [{ character }] }, text: richText('Title') };
    const slide = { id: '1', layout: id, shapes: [{ type: 'shape', id: '2', placeholder: title, text: richText([paragraph([run('One', own)])]) } as const] };
    const storage = readCfb(await write({ ...blank, slides: [slide], layouts: { ...blank.layouts, [id]: { ...layout, shapes: [line, there] } } })), main = readStream(storage, MAIN)!;
    for (const { type, data } of records(main)) {
      // Without the DrawingML of the shape, which says what is meant
      if (type === T.Slide) data.forEach((byte, i) => { if (byte === 0x50 && data[i + 1] === 0x4b) data[i] = 0; });
      const list = type === T.MainMaster ? records(data) : [], style = findRecord(list, T.RoundTripCompositeMasterId) && findRecord(list, T.TextMasterStyle)?.data;
      if (style) style[style.indexOf(usual)] = old;
    }
    const [shape] = read(writeCfb({ entries: [...storage.entries].map(([name, content]) => [name, name === MAIN ? main : content] as const) })).slides[0]!.shapes;
    return shape?.type === 'shape' ? { style: shape.listStyle?.levels[0]?.character, text: shape.text?.blocks.filter(isParagraph)[0]?.content[0]?.props.size } : undefined;
  };
  expect(await styled({}, 20)).toEqual({ style: { size: 20 }, text: undefined });
  expect(await styled({ font: { latin: 'Georgia' } }, usual, { font: { latin: 'Georgia', eastAsian: 'Batang' } })).toMatchObject({ style: undefined });
  expect(await styled({ size: usual + 0.5, language: 'de-DE' })).toMatchObject({ style: undefined });
  expect(await styled({ size: 60 })).toEqual({ style: undefined, text: 60 });
});

test('dates and footers with words of their own on the master say them on the slides too', async () => {
  const [id = ''] = Object.keys(blank.masters), master = blank.masters[id]!;
  const place = (type: 'date' | 'footer', shape: string, text: string): Drawing =>
    ({ type: 'shape', id: shape, frame: { x: 200, y: 500, width: 200, height: 30 }, placeholder: { type, index: 3 }, text: richText([paragraph([run(text, { bold: true })])]) });
  const shapes = [...master.shapes.filter(({ placeholder }) => placeholder?.type !== 'footer' && placeholder?.type !== 'date'), place('footer', '77', 'Spring meeting'), place('date', '78', '')];
  const storage = readCfb(asOld(await write({ ...blank, masters: { ...blank.masters, [id]: { ...master, shapes } } }))), main = readStream(storage, MAIN)!;
  const show = (list: readonly OleRecord[]): void => list.forEach((record) => { if (record.type === T.HeadersFootersAtom) record.data[2] = 0x25; else if (isContainer(record)) show(records(record)); });
  const hide = (list: readonly OleRecord[], source: Uint8Array): void => list.forEach((record) => { // under a number that nothing has
    if (record.type === T.HeadersFooters) new DataView(source.buffer, record.data.byteOffset - 6).setUint16(0, 0x0fee, true); else if (isContainer(record)) hide(records(record), source);
  });
  const said = () => read(writeCfb({ entries: [...storage.entries].map(([name, content]) => [name, name === MAIN ? main : content] as const) })).slides[0]!.shapes
    .flatMap((shape) => (shape.type === 'shape' && shape.placeholder?.type.match(/date|footer|slideNumber/) ? [[shape.placeholder.type, shape.text?.blocks]] : []));
  const footer = ['footer', [paragraph([run('Spring meeting')])]];
  show(records(main)); // a date that is a text, and a footer; the texts are said nowhere
  expect(said()).toEqual([['date', [paragraph([])]], footer]);
  hide(records(main), main); // and if nothing says what is shown
  expect(said()).toEqual([footer]);
});

test('fonts keep what the list of them says of their looks', async () => {
  const font = { latin: 'Old Style', looks: { latin: { name: 'Old Style', pitchFamily: 18, charset: -18 } } };
  const text = richText([paragraph([run('a', { font }), run('b', { font: { latin: 'Nobody Knows' } })], { bullet: { type: 'character', text: 'l', font: 'Signs', fontLook: { name: 'Signs', pitchFamily: 2, charset: 2 } } })]);
  const fonts = { 'Old Style': { charset: 'EE', family: 'roman', pitch: 'variable' }, Signs: { charset: '02', pitch: 'variable' } } as const;
  const [shape] = (await back(withShapes([{ type: 'shape', id: '5', frame: { x: 0, y: 0, width: 100, height: 100 }, text }], { fonts }))).slides[0]!.shapes;
  const [first] = shape?.type === 'shape' && shape.text ? shape.text.blocks.filter(isParagraph) : [];
  expect(first?.content.map(({ props }) => props.font)).toEqual([font, { latin: 'Nobody Knows' }]);
  expect(first?.props.bullet).toMatchObject({ font: 'Signs', fontLook: { name: 'Signs', pitchFamily: 2, charset: 2 } });
});

test('the font for ANSI characters does not count', () => {
  const FONT = 0x10000, ANSI = 0x400000, fonts = [{ name: 'Garamond' }, { name: 'Arial' }], context = { fonts, newerFonts: [], bullet: () => undefined };
  const styled = (...record: readonly number[]) => readCharacter(new Reader(bytes('u4 u2 u2', record[0]!, record[1]!, record[2] ?? 0)), context).props;
  expect(styled(FONT | ANSI, 0, 1)).toEqual({ font: { latin: 'Garamond' } });
  expect(styled(ANSI, 1)).toEqual({});
});

test('formatting that does not add up to its text is damaged, and characters get none of it', () => {
  const LINE = 0x1000, FONT = 0x10, BOLD = 1, found: boolean[] = [];
  const read = (mask: number, mask2: number) => readBody(records(concat([
    writeRecord(T.TextHeader, bytes('u4', 1)), writeRecord(T.TextBytes, new TextEncoder().encode('One\rTwo')), writeRecord(T.StyleTextProp, concat([
      bytes('u4 u2 u4 u2', 4, 0, mask, 90), bytes('u4 u2 u4 u2', 4, 1, mask2, 80), bytes('u4 u4 u2', 4, BOLD, BOLD), bytes('u4 u4', 4, 0),
    ])),
  ])), {
    fonts: [], newerFonts: [], bullet: () => undefined, level: () => ({ paragraph: { props: {} }, character: {} }), link: () => undefined, mark: () => '', damaged: () => { found.push(true); },
  })?.text.blocks.filter(isParagraph).map(({ props, content }) => [props.level, props.lineSpacing, content[0]?.props.bold]);
  expect(read(LINE, LINE)).toEqual([[undefined, { multiple: 0.9 }, true], [1, { multiple: 0.8 }, undefined]]);
  expect(found).toEqual([]);
  expect(read(LINE | FONT, LINE)).toEqual([[undefined, expect.anything(), undefined], [undefined, undefined, undefined]]);
  expect(read(LINE, LINE | FONT)).toEqual([[undefined, { multiple: 0.9 }, undefined], [1, expect.anything(), undefined]]);
  expect(found).toEqual([true, true]);
});
