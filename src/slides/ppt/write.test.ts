import { expect, test } from 'vitest';
import type { Drawing, Group, Shape, TableFrame, TextMath } from '../../core/drawing/model.ts';
import { readZip } from '../../core/package/zip.ts';
import { readShapes } from '../../core/ole/art/index.ts';
import { findRecord, records } from '../../core/ole/records.ts';
import { embedded, paragraph, richText, type RichText } from '../../core/text/text.ts';
import { createPresentation } from '../create.ts';
import type { Presentation, Slide } from '../model.ts';
import { openFile } from './file.ts';
import { read } from './read.ts';
import { mergeText } from './merge.ts';
import { T } from './names.ts';
import { write } from './write.ts';

const blank = createPresentation();
const withSlide = (changes: Partial<Slide>, others: Partial<Presentation> = {}): Presentation => ({ ...blank, ...others, slides: [{ ...blank.slides[0]!, ...changes }] });
const back = (presentation: Presentation): Presentation => read(write(presentation));
const frame = { x: 72, y: 144, width: 216, height: 108 };
const box = (id: string, changes: Partial<Shape> = {}): Shape => ({ type: 'shape', id, name: `Box ${id}`, frame, geometry: { preset: 'rect' }, ...changes });
const shapes = (...drawings: Drawing[]): readonly Drawing[] => back(withSlide({ shapes: drawings })).slides[0]!.shapes;

// Shapes get numbers of their own; all else of them is as it was.
const nameless = (value: unknown): unknown => (Array.isArray(value) ? value.map(nameless)
  : typeof value === 'object' && value !== null && !(value instanceof Uint8Array) ? Object.fromEntries(Object.entries(value).filter(([key]) => key !== 'id').map(([key, each]) => [key, nameless(each)])) : value);

test('a new presentation has the same masters, layouts, themes and slides when it is read again', () => {
  const read = back(blank), [id = ''] = blank.masterOrder, [readId = ''] = read.masterOrder;
  expect(read.slides.map(({ id }) => id)).toEqual(['256']);
  expect(nameless(read.slides[0]!.shapes)).toEqual(nameless(blank.slides[0]!.shapes));
  expect(read.masters[readId]!.layouts.map((layout) => read.layouts[layout]!.name)).toEqual(blank.masters[id]!.layouts.map((layout) => blank.layouts[layout]!.name));
  expect(nameless(Object.values(read.layouts).map(({ shapes }) => shapes))).toEqual(nameless(Object.values(blank.layouts).map(({ shapes }) => shapes)));
  expect(read.layouts[read.slides[0]!.layout]!.name).toBe(blank.layouts[blank.slides[0]!.layout]!.name);
  expect(Object.values(read.themes)).toEqual(Object.values(blank.themes));
  expect(read.masters[readId]!.bodyStyle).toEqual(blank.masters[id]!.bodyStyle);
});

test('what is written a second time is what was read', () => {
  const first = back(blank);
  expect(back(first)).toEqual(first);
});

test('shapes keep what older versions cannot say', () => {
  const [glowing] = shapes(box('2', {
    fill: { type: 'gradient', angle: 45, stops: [{ at: 0, color: { theme: 'accent1', changes: [['lumMod', 0.6]] } }, { at: 1, color: { theme: 'accent2' } }] },
    effects: { glow: { radius: 5, color: { theme: 'accent3' } } }, text: richText([paragraph([{ text: 'Glow', props: { size: 20.5, outline: { width: 1 } } }])]), body: { columns: 2 },
  }));
  expect(glowing).toMatchObject({
    fill: { angle: 45, stops: [{ color: { theme: 'accent1', changes: [['lumMod', 0.6]] } }, {}] }, effects: { glow: { radius: 5 } }, body: { columns: 2 },
    text: { blocks: [{ content: [{ text: 'Glow', props: { size: 20.5, outline: { width: 1 } } }] }] },
  });
});

test('a shape that the old records can describe has no DrawingML beside it', () => {
  const plain = box('2', {
    fill: { type: 'solid', color: { theme: 'accent1' } }, line: { fill: { type: 'solid', color: { rgb: '336699' } }, width: 2, dash: 'dash' }, geometry: { preset: 'roundRect', adjust: { adj: 25000 } },
    text: richText([paragraph([{ text: 'plain', props: { size: 20, bold: true, font: { latin: 'Arial' }, color: { theme: 'tx1' } } }], { align: 'center' })]), body: { anchor: 'center' },
    listStyle: { levels: [{ paragraph: { indentStart: 36, indentFirst: -18 } }, { paragraph: { indentStart: 72, indentFirst: -9 } }] },
  });
  const twins = (shape: Shape): boolean[] => {
    const [slide] = openFile(write(withSlide({ shapes: [shape] })), {}).all(T.Slide);
    return readShapes(records(findRecord(records(slide!), T.Drawing)!)[0]!).shapes.map(({ props }) => props.metroBlob !== undefined);
  };
  expect(twins(plain)).toEqual([false]);
  const [found] = shapes(plain);
  expect(found).toMatchObject({ listStyle: { levels: [...plain.listStyle!.levels, undefined, undefined, undefined] } });
  expect([found]).toMatchObject([{ fill: plain.fill, line: plain.line, geometry: plain.geometry, text: { blocks: [{ props: { align: 'center' }, content: [{ text: 'plain', props: { size: 20, bold: true } }] }] } }]);
  for (const more of [{ effects: { glow: { radius: 5, color: { rgb: 'FF0000' } } } }, { title: 'a title' }, { frame: { ...frame, x: 72.01 } }, { text: richText([paragraph([{ text: 'a', props: { strike: 'single' } }])]) }, { body: { columns: 2 } }, { text: richText([paragraph('a', { indentStart: 36 })]) }] as const) {
    expect(twins({ ...plain, ...more })).toEqual([true]);
  }
});

test('the text is only in the old records: in the DrawingML beside them it is blotted out', () => {
  const [slide] = openFile(write(withSlide({ shapes: [box('2', { text: richText('Top secret'), body: { columns: 2 } })] })), {}).all(T.Slide);
  const { shapes } = readShapes(records(findRecord(records(slide!), T.Drawing)!)[0]!), seen = [...readZip(shapes[0]!.props.metroBlob!).values()].map((entry) => new TextDecoder().decode(entry.read()));
  expect(seen.some((xml) => xml.includes('___ ______'))).toBe(true);
  expect(seen.some((xml) => xml.includes('secret'))).toBe(false);
});

test('groups, connectors and what they lead to', () => {
  const group: Group = {
    type: 'group', id: '2', frame: { x: 0, y: 0, width: 200, height: 100 }, inner: { x: 0, y: 0, width: 400, height: 200 },
    children: [box('3', { frame: { x: 0, y: 0, width: 100, height: 100 } }), box('4', { frame: { x: 300, y: 100, width: 100, height: 100 } })],
  };
  const line = box('5', { geometry: { preset: 'straightConnector1' }, connector: { start: { shape: '3', site: 2 }, end: { shape: '4', site: 0 } } });
  const [read, connector] = shapes(group, line) as [Group, Shape];
  expect(read.children.map((child) => child.frame)).toEqual([{ x: 0, y: 0, width: 50, height: 50 }, { x: 150, y: 50, width: 50, height: 50 }]);
  expect(connector.connector).toEqual({ start: { shape: read.children[0]!.id, site: 2 }, end: { shape: read.children[1]!.id, site: 0 } });
});

test('a table is a group of cells and lines to older versions', () => {
  const cell = (text: string) => ({ text: richText(text) });
  const table: TableFrame = {
    type: 'table', id: '2', frame: { x: 72, y: 72, width: 200, height: 60 },
    table: { parts: { firstRow: true }, style: '{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}', columns: [{ id: '1', width: 120 }, { id: '2', width: 80 }], rows: [{ id: '1', height: 30, cells: [cell('A'), cell('B')] }, { id: '2', height: 30, cells: [{ ...cell('C'), columnSpan: 2 }, { ...cell(''), merged: 'across' }] }] },
  };
  const presentation = withSlide({ shapes: [table] }), [read] = back(presentation).slides[0]!.shapes as [TableFrame];
  expect(read.table).toMatchObject({ parts: { firstRow: true }, style: table.table.style, columns: [{ width: 120 }, { width: 80 }] });
  expect(read.table.rows.map(({ cells }) => cells.map(({ text }) => text.blocks.length && JSON.stringify(text).match(/"text":"(\w*)"/)?.[1]))).toEqual([['A', 'B'], ['C', undefined]]);
  expect(read.table.rows[1]!.cells.map(({ columnSpan, merged }) => [columnSpan, merged])).toEqual([[2, undefined], [undefined, 'across']]);
});

test('links lead to pages, slides and other places in the show', () => {
  const link = (action: object, text: string): RichText => richText([paragraph([{ text, props: { link: action } }])]);
  const second: Slide = { ...blank.slides[0]!, id: '300', shapes: [] };
  const one = { ...withSlide({ shapes: [
    box('2', { link: { url: 'https://example.org/a?b=c#d', tooltip: 'There' } }), box('3', { link: { action: 'nextslide' } }), box('4', { text: link({ anchor: '300' }, 'Second'), body: {} }),
  ] }) };
  const [first, next, text] = back({ ...one, slides: [...one.slides, second] }).slides[0]!.shapes as [Shape, Shape, Shape];
  expect(first.link).toMatchObject({ url: 'https://example.org/a?b=c#d', tooltip: 'There' });
  expect(next.link?.action).toContain('nextslide');
  expect(text.text!.blocks[0]).toMatchObject({ content: [{ text: 'Second', props: { link: { anchor: '300' } } }] });
});

test('notes, comments, transitions and what slides say about themselves', () => {
  const slide: Partial<Slide> = {
    name: 'First', hidden: true, transition: { type: 'push', options: { dir: 'u' }, speed: 'slow', after: 2.5, onClick: false },
    notes: { shapes: [box('2', { placeholder: { type: 'body', index: 1 }, text: richText('Say hello'), body: {} })] },
    comments: [{ id: '0.1', author: '0', date: '2024-02-29T13:14:15.160', x: 10, y: 20, text: richText('Why?') }],
  };
  const read = back(withSlide(slide, { commentAuthors: { '0': { name: 'Ada', initials: 'A' } }, firstSlideNumber: 3, customShows: [{ id: '0', name: 'Short', slides: ['256'] }] }));
  expect(read.slides[0]).toMatchObject({ name: 'First', hidden: true, transition: slide.transition, comments: slide.comments });
  expect(read.slides[0]!.notes!.shapes[0]).toMatchObject({ placeholder: { type: 'body', index: 1 }, text: richText('Say hello') });
  expect(read.notesMaster?.shapes.length).toBeGreaterThan(2);
  expect(read).toMatchObject({ commentAuthors: { '0': { name: 'Ada', initials: 'A' } }, firstSlideNumber: 3, customShows: [{ name: 'Short', slides: ['256'] }] });
});

test('a password is needed to read what was written with one', () => {
  const data = write(blank, { password: 'Fnord' });
  expect(() => read(data)).toThrow('password');
  expect(nameless(read(data, { password: 'Fnord' }).slides)).toEqual(nameless(back(blank).slides));
});

test('says what the format has no place for', () => {
  const messages: string[] = [];
  write(withSlide({ transition: { type: 'morph' } }, { sections: [{ id: '1', name: 'One', slides: ['256'] }] }), { onWarning: ({ message }) => messages.push(message) });
  expect(messages).toEqual(['The sections of the presentation are left out', 'Transitions that are newer than the format become fades']);
});

test('formatting comes from DrawingML, words from the records, if there are as many characters', () => {
  const formula = embedded({ type: 'math', omml: '<m:oMath><m:r><m:t>x+1</m:t></m:r></m:oMath>' } as TextMath);
  const under = richText([paragraph([{ text: '__ ', props: { size: 30 } }, formula, { text: '_', props: { bold: true } }])]);
  expect(mergeText(under, richText('is x+1?'))).toEqual(richText([paragraph([{ text: 'is ', props: { size: 30 } }, formula, { text: '?', props: { bold: true } }])]));
  expect(mergeText(under, richText('is x+1'))).toBeUndefined();
  expect(mergeText(under, richText('is x+1??'))).toBeUndefined();
});

test('the records of a slide are in the order that PowerPoint has', () => {
  const [slide] = openFile(write(withSlide({ transition: { type: 'fade' }, comments: [{ id: '0.1', author: '0', text: richText('?') }] })), {}).all(T.Slide);
  expect(records(slide!).map(({ type }) => type)).toEqual([T.SlideAtom, T.SlideShowSlideInfoAtom, T.Drawing, T.ColorScheme, T.ProgTags, T.RoundTripLayoutId]);
});

test('a layout keeps shapes and a background of its own, before the master\'s and with them hidden', () => {
  const { layout } = blank.slides[0]!, { master: masterId } = blank.layouts[layout]!, master = blank.masters[masterId]!;
  const fill = { type: 'solid', color: { rgb: '336699' } } as const;
  for (const showMasterShapes of [true, false]) {
    const own = { ...blank.layouts[layout]!, shapes: [box('90'), ...blank.layouts[layout]!.shapes], background: { fill }, showMasterShapes };
    const read = back({ ...blank, masters: { ...blank.masters, [masterId]: { ...master, shapes: [box('91'), ...master.shapes] } }, layouts: { ...blank.layouts, [layout]: own } });
    const found = read.layouts[read.slides[0]!.layout]!;
    expect(found.shapes.filter(({ placeholder }) => !placeholder).map(({ name }) => name)).toEqual(['Box 90']);
    expect([found.background, found.showMasterShapes ?? true]).toEqual([{ fill }, showMasterShapes]);
    expect(Object.values(read.layouts).filter(({ background }) => background)).toHaveLength(1);
  }
});
