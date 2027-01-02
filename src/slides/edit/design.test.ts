import { expect, test } from 'vitest';
import type { Drawing, Shape } from '../../core/drawing/model.ts';
import { applyAll, get, type Edit } from '../../core/document/op.ts';
import { caret, typeText } from '../../core/text/edit/index.ts';
import { embeds, plainText, richText, type RichText } from '../../core/text/text.ts';
import { BACKGROUND_STYLES } from '../../core/drawing/edit/gallery/index.ts';
import { createPresentation } from '../create.ts';
import type { Presentation } from '../model.ts';
import { onLayout } from '../resolve/index.ts';
import { selectSlides } from './context.ts';
import { addLayout, duplicateLayout, duplicateMaster, insertPlaceholder, moveLayout, removeLayout, removeMaster, setBackground, setBackgroundStyle, setPlaceholders, setTheme } from './design.ts';
import { editPresentation } from './editor.ts';
import { setFooters, setNotesFooters } from './footers.ts';
import { notesOf } from '../resolve/index.ts';
import { notesPath, openNotes, removeNotes, setNotes, writtenNotes } from './notes.ts';
import { setSlideSize } from './size.ts';
import { addSlide } from './slides.ts';

const blank = createPresentation(), [master] = blank.masterOrder as [string];
const layout = (name: string): string => Object.keys(blank.layouts).find((id) => blank.layouts[id]!.name === name)!;
const after = <D>(document: D, { ops }: Edit<unknown>): D => applyAll(document, ops);
const first = selectSlides(0), white = { fill: { type: 'solid', color: { rgb: 'FFFFFF' } } } as const, black = { fill: { type: 'solid', color: { rgb: '000000' } } } as const;
const says = (drawing: Drawing | undefined): string | undefined => (drawing?.type === 'shape' && drawing.text ? plainText(drawing.text, () => '#') : undefined);
const kinds = (shapes: readonly Drawing[]): string => shapes.map(({ placeholder }) => placeholder?.type ?? '-').join(' ');

test('a background for one slide, and one for all', () => {
  const one = after(blank, setBackground(blank, first, white));
  expect(one.slides[0]!.background).toEqual(white);
  const all = after(one, setBackground(one, first, black, true));
  expect(all.slides[0]).not.toHaveProperty('background');
  expect(all.masters[master]!.background).toEqual(black);
});

test('a dark background brings the colors that can be read on it, for one slide or for all', () => {
  const [light, , , dark] = BACKGROUND_STYLES, one = after(blank, setBackgroundStyle(blank, first, dark!));
  expect(one.slides[0]).toMatchObject({ background: { style: dark!.style }, colorMap: { bg1: 'dk1', tx1: 'lt1' } });
  expect(after(one, setBackgroundStyle(one, first, light!)).slides[0]).not.toHaveProperty('colorMap');
  const all = after(one, setBackgroundStyle(one, first, dark!, true));
  expect([all.masters[master]!.colorMap.bg1, 'colorMap' in all.slides[0]!, 'background' in all.slides[0]!]).toEqual(['dk1', false, false]);
});

test('a theme changes color by color', () => {
  const accent1 = { rgb: '123456' }, { ops } = setTheme(blank, first, { colors: { accent1 }, minor: blank.themes.theme1!.minor });
  expect(ops).toEqual([{ path: ['themes', 'theme1', 'colors', 'accent1'], set: accent1 }]);
});

test('a master is copied with its layouts and theme, and only goes if nothing stands on it', () => {
  const edit = duplicateMaster(blank, undefined, master), two = after(blank, edit), copy = two.masters[edit.master!]!;
  expect(two.masterOrder).toEqual([master, edit.master]);
  expect(copy.layouts).toHaveLength(11);
  expect(copy.layouts.every((id) => two.layouts[id]!.master === edit.master)).toBe(true);
  expect(Object.keys(two.themes)).toHaveLength(2);
  expect(removeMaster(two, undefined, master).ops).toEqual([]);
  expect(after(two, removeMaster(two, undefined, edit.master!))).toEqual(blank);
  expect(removeMaster(blank, undefined, master).ops).toEqual([]);
});

test('layouts are added, copied, moved and deleted', () => {
  const made = addLayout(blank, undefined, master, { name: 'Mine', after: layout('Title Slide') }), one = after(blank, made);
  expect(one.masters[master]!.layouts.indexOf(made.layout!)).toBe(1);
  expect(kinds(one.layouts[made.layout!]!.shapes)).toBe('title date footer slideNumber');
  expect(one.layouts[made.layout!]!.shapes.every(({ frame }) => frame === undefined)).toBe(true);
  expect(after(one, removeLayout(one, undefined, made.layout!))).toEqual(blank);
  expect(removeLayout(blank, undefined, layout('Title Slide')).ops).toEqual([]); // in use
  const moved = after(blank, moveLayout(blank, undefined, layout('Blank'), 0));
  expect(moved.masters[master]!.layouts[0]).toBe(layout('Blank'));
  const copy = duplicateLayout(blank, undefined, layout('Title Only'));
  expect(after(blank, copy).layouts[copy.layout!]).toMatchObject({ name: '1_Title Only', master });
});

test('a place put on a layout is what new slides get', () => {
  const id = layout('Title Only'), document = after(blank, insertPlaceholder(blank, id, 'picture', { x: 1, y: 2, width: 3, height: 4 }));
  const made = after(document, addSlide(document, first, { layout: id })).slides[1]!;
  expect(kinds(made.shapes)).toBe('title picture');
  expect(onLayout(made.shapes[1]!.placeholder!, document.layouts[id]!.shapes)?.frame).toEqual({ x: 1, y: 2, width: 3, height: 4 });
});

test('title and edges of a layout are switched off and on again, and a master gets back what it lost', () => {
  const id = layout('Title Only'), without = after(blank, setPlaceholders(blank, undefined, { layout: id }, 'title', false));
  expect(kinds(without.layouts[id]!.shapes)).toBe('date footer slideNumber');
  expect(kinds(after(without, setPlaceholders(without, undefined, { layout: id }, 'title', true)).layouts[id]!.shapes)).toBe('date footer slideNumber title');
  const bare: Presentation = { ...blank, masters: { [master]: { ...blank.masters[master]!, shapes: [] } } };
  const back = after(bare, setPlaceholders(bare, undefined, { master }, 'slideNumber', true)).masters[master]!.shapes[0]!;
  expect(back.frame!.width).toBeCloseTo(216);
  expect(says(back)).toBe('#');
});

// ---- footers ----

test('footers come onto slides from the layout, with their text, and go again', () => {
  const two = after(blank, addSlide(blank, first)), change = { footer: 'Us', slideNumber: true, date: { field: 'datetime1' } };
  const all = after(two, setFooters(two, first, change, { all: true, notOnTitle: true }));
  expect(all.slides.map(({ shapes }) => kinds(shapes))).toEqual(['centeredTitle subtitle', 'title object date footer slideNumber']);
  expect(says(all.slides[1]!.shapes[3])).toBe('Us');
  expect([...embeds((all.slides[1]!.shapes[2] as Shape).text!)][0]!.embed).toMatchObject({ field: 'datetime1' });
  expect(says(all.layouts[layout('Blank')]!.shapes[1])).toBe('Us');
  const next = after(all, addSlide(all, selectSlides(1)));
  expect(kinds(next.slides[2]!.shapes)).toBe('title object date footer slideNumber');
  expect(says(next.slides[2]!.shapes[3])).toBe('Us');
  const gone = after(all, setFooters(all, selectSlides(1), { footer: null, slideNumber: false }));
  expect(kinds(gone.slides[1]!.shapes)).toBe('title object date');
  expect(setFooters(gone, selectSlides(1), { footer: null }).ops).toEqual([]);
});

test('only what is wanted comes to new slides', () => {
  const document = after(blank, setFooters(blank, first, { slideNumber: true }, { all: true }));
  expect(kinds(after(document, addSlide(document, first)).slides[1]!.shapes)).toBe('title object slideNumber');
});

// ---- notes ----

test('a slide gets a notes page with its first notes, and the presentation a master for them', () => {
  const edit = openNotes(blank, 0, 'Say this'), document = after(blank, edit), { notes } = document.slides[0]!;
  expect(kinds(notes!.shapes)).toBe('slideImage body slideNumber');
  expect(plainText(notesOf(document.slides[0]!)!)).toBe('Say this');
  expect(edit.selection.focus.path).toEqual(['slides', 0, 'notes', 'shapes', 1, 'text']);
  expect(document.notesMaster).toBeDefined();
  expect(openNotes(document, 0).ops).toEqual([]);
  expect(plainText(notesOf(after(document, setNotes(document, undefined, 0, 'Or that')).slides[0]!)!)).toBe('Or that');
  const headed = after(document, setNotesFooters(document, undefined, { header: 'Talk', slideNumber: false }));
  expect(kinds(headed.slides[0]!.notes!.shapes)).toBe('slideImage body header');
  expect(setNotes(blank, undefined, 0, '').ops).toEqual([]);
  const bare = { ...blank, notesMaster: { ...document.notesMaster!, shapes: [] } }; // which has no place for them
  expect(plainText(notesOf(after(bare, setNotes(bare, undefined, 0, 'Say this')).slides[0]!)!)).toBe('Say this');
});

test('of two people who begin the notes of a slide without hearing of each other, both keep what they write', () => {
  const people = [1, 2].map((client) => editPresentation(blank, { client })), [ann, bob] = people;
  const say = (one: ReturnType<typeof editPresentation>, text: string): void => {
    const { document } = one, path = notesPath(document, 0);
    one.apply(path ? typeText(document, caret(path, writtenNotes(get(document, path) as RichText).length), text).ops : openNotes(document, 0, text).ops);
  };
  const meet = () => { const all = people.map((one) => one.changes()); ann!.merge(all[1]!); bob!.merge(all[0]!); };
  const said = () => people.map(({ document }) => plainText(notesOf(document.slides[0]!)!).split('\n'));
  say(ann!, 'Wel');
  say(ann!, 'come');
  say(bob!, 'Thanks');
  const apart = people.map((one) => one.changes());
  meet();
  meet();
  expect(said()[0]!.toSorted()).toEqual(['Thanks', 'Welcome']);
  expect(ann!.document).toEqual(bob!.document);
  // They go on, and nothing is there twice.
  say(ann!, ' all');
  meet();
  expect(said()[0]!.join(' ')).toMatch(/^(Welcome Thanks|Thanks Welcome) all$/);
  expect(ann!.document).toEqual(bob!.document);
  // Nor is it for either of them who opens it again under their old number and hears of it bit by bit.
  for (const client of [1, 2]) {
    const again = editPresentation(blank, { client });
    for (const some of [...apart, ann!.changes()]) again.merge(some);
    expect(again.document).toEqual(ann!.document);
    expect(again.version).toEqual(ann!.version);
  }
  // What somebody knew of and has written anew stays gone.
  ann!.apply(removeNotes(ann!.document, undefined, 0).ops);
  say(ann!, 'Anew');
  meet();
  meet();
  expect(said()).toEqual([['Anew'], ['Anew']]);
});

// ---- size ----

test('what is on slides keeps its proportions, and the places on layouts keep to the edges', () => {
  const free: Shape = { type: 'shape', id: '9', frame: { x: 430, y: 220, width: 100, height: 100 }, line: { width: 4 }, text: { blocks: [{ type: 'paragraph', props: { indentStart: 40 }, content: [{ text: 'x', props: { size: 20, bold: true } }] }] } };
  const all: Shape = { type: 'shape', id: '10', frame: { x: 0, y: 0, width: 960, height: 540 } };
  const document: Presentation = { ...blank, slides: [{ ...blank.slides[0]!, shapes: [all, free] }] };
  const small = after(document, setSlideSize(document, undefined, { width: 720, height: 540 }));
  const [whole, shape] = small.slides[0]!.shapes as [Shape, Shape];
  expect(whole.frame).toEqual({ x: 0, y: 0, width: 720, height: 540 });
  expect(shape).toMatchObject({ frame: { x: 322.5, y: 232.5, width: 75, height: 75 }, line: { width: 3 }, text: { blocks: [{ props: { indentStart: 30 }, content: [{ props: { size: 15, bold: true } }] }] } });
  expect(small.masters[master]!.titleStyle!.levels[0]!.character!.size).toBe(33);
  expect(small.masters[master]!.shapes[0]!.frame!.width).toBeCloseTo(621);
  expect(small.masters[master]!.shapes[0]!.frame!.height).toBeCloseTo(blank.masters[master]!.shapes[0]!.frame!.height);
  const kept = after(document, setSlideSize(document, undefined, { width: 720, height: 540 }, 'keep')).slides[0]!.shapes[1]!;
  expect(kept).toMatchObject({ frame: { x: 310, y: 220, width: 100, height: 100 }, line: { width: 4 } });
  expect(after(document, setSlideSize(document, undefined, { width: 1920, height: 540 }, 'fill')).slides[0]!.shapes[1]!.frame).toEqual({ x: 860, y: 170, width: 200, height: 200 });
});

test('only formatting is said again when the text of a slide is scaled', () => {
  const text = richText('one\ntwo'), sized = { blocks: text.blocks.map((block) => ({ ...block, content: [{ text: 'abc', props: { size: 20 } }] })) };
  const document: Presentation = { ...blank, slides: [{ id: '256', layout: layout('Blank'), shapes: [{ type: 'shape', id: '2', text: sized } as Shape] }] };
  const deltas = setSlideSize(document, undefined, { width: 480, height: 270 }).ops.filter((op) => 'delta' in op && op.path[0] === 'slides');
  expect(deltas).toEqual([{ path: ['slides', 0, 'shapes', 0, 'text'], delta: [{ retain: 3, props: { size: 10 } }, { retain: 1 }, { retain: 3, props: { size: 10 } }] }]);
});

