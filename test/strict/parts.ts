// What a Word file has beside its text, each tied to positions in it: sections, notes, headers, comments, fields, anchors
// of shapes, text boxes, bookmarks; and the tables of fonts and authors ([MS-DOC] 2.8, 2.9).
import { stretches, strings, type DocStreams, type Fib, type Part, type Story, type Tell } from './fib.ts';
import { checkLook, checkTables, valueOf, type TextOf } from './text.ts';
import { CODE, KIND, i16, i32, u16, u32 } from './values.ts';

const sameNumber = (tell: Tell, what: string, ...counts: readonly number[]): void => { if (new Set(counts).size > 1) tell('Parts that belong together do not have the same number of entries', `${what}: ${counts.join(', ')}`); };
const without = (texts: readonly string[]): boolean => new Set(texts).size === texts.length;

export interface Counts { readonly fonts: number; readonly authors: number }

export function checkParts(streams: DocStreams, fib: Fib, text: TextOf, tell: Tell): Counts {
  const { main } = streams, { lengths } = fib, { start } = text;
  const special = (story: Story, at: number, character: number, what: string): void => {
    const place = start[story] + at;
    if (text.char(place) !== character) tell('A position does not lead to the character it is for', `${what}: ${text.char(place)} for ${character}`);
    else if (!text.isSpecial(place)) tell('A special character is not marked as one', what);
  };
  // The first paragraph that ends at or after a place.
  const all = text.paragraphs;
  const indexOf = (place: number): number => {
    let low = 0, high = all.length;
    while (low < high) { const middle = (low + high) >> 1; if (all[middle]!.end < place) low = middle + 1; else high = middle; }
    return low;
  };
  const between = (story: Story, from: number, to: number) => all.slice(indexOf(start[story] + from), indexOf(start[story] + to));

  // ---- the texts themselves ----
  const ranges = (story: Story, part: Part, size = 0): number[] => {
    const { positions } = stretches(fib.part(part), size, part, tell, story === 'headers'), length = lengths[story];
    if (!length || !positions.length) return [];
    const bounds = positions.slice(0, -1);
    if (bounds.at(-1) !== length - 1) tell('A list of texts does not end one before the end of them', `${part}: ${bounds.at(-1)} for ${length}`);
    bounds.slice(1).forEach((end, i) => {
      const from = bounds[i]!;
      if (end === from) return;
      if (end > length) { tell('A text goes beyond the end', part); return; }
      if (text.char(start[story] + end - 1) !== 13) tell('A text of its own does not end with a paragraph mark', part);
      // The first six are what stands above the notes, which need not be paragraphs.
      if (story === 'headers' && i > 5 && text.char(start[story] + end - 2) !== 13) tell('A header does not end with two paragraph marks');
      checkTables(between(story, from, end), part, tell);
    });
    return bounds;
  };
  if (lengths.main) {
    if (text.char(lengths.main - 1) !== 13) tell('The main text does not end with a paragraph mark', text.char(lengths.main - 1));
    checkTables(between('main', 0, lengths.main), 'the main text', tell);
  }

  // ---- sections ----
  const sections = stretches(fib.part('sections'), 12, 'sections', tell);
  if (sections.positions[0]) tell('The first section does not begin at 0');
  if ((sections.positions.at(-1) ?? 0) < lengths.main) tell('The last section ends before the main text', `${sections.positions.at(-1)} of ${lengths.main}`);
  sections.entries.forEach((entry, i) => {
    const at = i32(entry, 2);
    if (i < sections.entries.length - 1 && text.char(sections.positions[i + 1]! - 1) !== 12) tell('A section does not end with its character', text.char(sections.positions[i + 1]! - 1));
    if (at === -1) return;
    const size = i16(main, at);
    if (at < 0 || at + 2 + size > main.length || size < 0) { tell('The properties of a section lie outside the stream'); return; }
    const look = checkLook(main.subarray(at + 2, at + 2 + size), [KIND.section], 'a section', tell), columns = u16(valueOf(look, 'SCcolumns') ?? new Uint8Array(2)) + 1;
    for (const name of ['SDxaLeft', 'SDxaRight', 'SDyaTop', 'SDyaBottom']) if (!valueOf(look, name)) tell('A section does not say a margin that each has to say', name);
    if (columns > 1 && valueOf(look, 'SFEvenlySpaced')?.[0] === 0) {
      const widths = new Set(look.flatMap(({ code, value }) => (code === CODE.SDxaColWidth ? [value[0]!] : [])));
      if (widths.size !== columns) tell('A section with columns of their own widths does not say one for each', `${widths.size} for ${columns}`);
    }
    if (u16(valueOf(look, 'SClm') ?? new Uint8Array(2)) && !valueOf(look, 'SDyaLinePitch')) tell('A section with a grid does not say how high its lines are');
  });

  // ---- notes, comments and headers ----
  for (const [kind, marks, texts] of [['footnotes', 'footnoteMarks', 'footnotes'], ['endnotes', 'endnoteMarks', 'endnotes']] as const) {
    const { positions, entries } = stretches(fib.part(marks), 2, marks, tell), bounds = ranges(kind, texts);
    sameNumber(tell, kind, entries.length, Math.max(0, bounds.length - 1));
    entries.forEach((entry, i) => {
      if (positions[i]! >= lengths.main) tell('The mark of a note is not in the main text', marks);
      else if (u16(entry)) special('main', positions[i]!, 2, marks);
    });
  }
  const headers = ranges('headers', 'headers');
  if (headers.length && headers.length - 1 !== 6 + sections.entries.length * 6) tell('There are not six headers for each section', `${headers.length - 1} for ${sections.entries.length}`);
  const comments = stretches(fib.part('commentMarks'), 30, 'commentMarks', tell), bodies = ranges('comments', 'comments'), names: string[] = [], owners = fib.part('commentAuthors');
  sameNumber(tell, 'comments', comments.entries.length, Math.max(0, bodies.length - 1));
  for (let at = 0; at < owners.length; at += 2 + u16(owners, at) * 2) {
    if (u16(owners, at) >= 56 || at + 2 + u16(owners, at) * 2 > owners.length) tell('The name of who wrote a comment is too long or cut off', u16(owners, at));
    names.push(String.fromCharCode(...Array.from({ length: u16(owners, at) }, (_, i) => u16(owners, at + 2 + i * 2))));
  }
  if (!without(names)) tell('Who writes comments is there twice');
  const rangeNames = strings(fib.part('commentRangeNames'), 'commentRangeNames', 10, tell), tags = new Set(rangeNames.extras.map((extra) => i32(extra, 2)));
  if (tags.size !== rangeNames.extras.length) tell('Two ranges of comments have the same tag');
  comments.entries.forEach((entry, i) => {
    special('main', comments.positions[i]!, 5, 'a comment');
    if (bodies[i] !== undefined) special('comments', bodies[i]!, 5, 'the text of a comment');
    if (u16(entry) > 9) tell('The initials of a comment are too long', u16(entry));
    if (u16(entry, 20) >= names.length) tell('A comment is by somebody who is not in the list', `${u16(entry, 20)} of ${names.length}`);
    if (u16(entry, 22) || u16(entry, 24)) tell('Something is set in a comment that must be 0');
    if (i32(entry, 26) !== -1 && !tags.has(i32(entry, 26))) tell('A comment has a range that is not there');
  });

  // ---- fields ----
  const FIELDS = [['main', 'fields'], ['headers', 'headerFields'], ['footnotes', 'footnoteFields'], ['comments', 'commentFields'], ['endnotes', 'endnoteFields'], ['textBoxes', 'textBoxFields'], ['headerTextBoxes', 'headerTextBoxFields']] as const;
  const UNLISTED = /^\s*(XE|TC|RD|TA|PRIVATE)\b/i;
  for (const [story, part] of FIELDS) {
    const { positions, entries } = stretches(fib.part(part), 2, part, tell), open: { at: number; separator?: boolean }[] = [], listed = new Set(positions.slice(0, -1));
    entries.forEach((entry, i) => {
      const at = positions[i]!, kind = entry[0]! & 31;
      if (at >= lengths[story]) { tell('A field lies outside its text', part); return; }
      special(story, at, kind, `a field in ${part}`);
      if (kind === 0x13) open.push({ at });
      else if (kind === 0x14) { const field = open.at(-1); if (!field || field.separator) tell('Fields are not nested as they should be', part); else field.separator = true; }
      else if (kind === 0x15) {
        const field = open.pop(), flags = entry[1]!;
        if (!field) { tell('Fields are not nested as they should be', part); return; }
        if (((flags & 0x80) !== 0) !== (field.separator === true)) tell('The end of a field says something else about a result than there is');
        if (((flags & 0x40) !== 0) !== open.length > 0) tell('The end of a field says something else about being in another than is so');
      } else tell('A field has another character than the three there are', kind);
    });
    if (open.length) tell('Fields are not nested as they should be', part);
    // The other way round: whatever character of a field is in the text has to be in the list, but for the five kinds.
    const waiting: boolean[] = [];
    for (let at = 0; at < lengths[story]; at++) {
      const character = text.char(start[story] + at);
      if (character < 0x13 || character > 0x15 || !text.isSpecial(start[story] + at)) continue;
      if (character === 0x13) waiting.push(UNLISTED.test(String.fromCharCode(...Array.from({ length: 12 }, (_, i) => Math.max(0, text.char(start[story] + at + 1 + i))))));
      const isUnlisted = waiting.at(-1) ?? false;
      if (character === 0x15) waiting.pop();
      if (listed.has(at) === isUnlisted) tell(isUnlisted ? 'A field is listed that may not be' : 'A field in the text is not listed', part);
    }
  }

  // ---- bookmarks, and the ranges of comments ----
  const bookmarks = (what: string, names: number, starts: Part, ends: Part, most: number, inMain: boolean): void => {
    const from = stretches(fib.part(starts), 4, starts, tell, true), to = stretches(fib.part(ends), 0, ends, tell, true), count = Math.max(0, to.positions.length - 1), used = new Set<number>();
    sameNumber(tell, what, names, from.entries.length, count);
    if (count > 0x3ffb) tell('There are too many bookmarks', count);
    from.entries.forEach((entry, i) => {
      const index = u16(entry), flags = u16(entry, 2), begin = from.positions[i]!, end = to.positions[index] ?? -1;
      if (used.has(index) || index >= count) tell('The end of a bookmark is that of another, or not there', what);
      used.add(index);
      if (end < begin) tell('A bookmark ends before it begins', what);
      if (end > most) tell('A bookmark goes beyond the text', what);
      if (flags & 0x80) tell('fPub is set in a bookmark');
      if (flags & 0x8000 && (inMain || (flags & 0x7f) >= ((flags >> 8) & 0x3f))) tell('A bookmark over columns does not say which', what);
    });
    for (const [name, { positions }] of [[starts, from], [ends, to]] as const) if (positions.length && (positions.at(-1)! <= most || positions.at(-1)! > most + 2)) tell('A list of bookmarks does not end after the last position there may be', `${name}: ${positions.at(-1)! - most}`);
  };
  const named = strings(fib.part('bookmarkNames'), 'bookmarkNames', 0, tell).texts;
  if (!without(named.map((name) => name.toLowerCase()))) tell('Two bookmarks have the same name');
  for (const name of named) if (!name.length || name.length > 40) tell('The name of a bookmark is empty or too long', name.length);
  bookmarks('bookmarks', named.length, 'bookmarkStarts', 'bookmarkEnds', text.length, false);
  bookmarks('ranges of comments', rangeNames.extras.length, 'commentRangeStarts', 'commentRangeEnds', lengths.main, true);

  // ---- who may edit what ----
  // Strings with eight bytes each, of which the second two are always 1 in files from Word, which does not open one with another number.
  const editors = fib.part('permissionNames');
  for (let i = 0, at = 8; i < (editors.length ? u32(editors, 2) : 0); i++) {
    at += 2 + u16(editors, at) * 2;
    if (u16(editors, at + 2) !== 1) tell('Who may edit something is not said as Word does', u16(editors, at + 2));
    at += 8;
  }

  // ---- fonts, authors, strings about the document ----
  const associated = strings(fib.part('associated'), 'associated', 0, tell).texts;
  if (associated.length !== 18) tell('There are not 18 strings about the document', associated.length);
  if (associated.some((one, i) => one.length > (i === 17 ? 15 : 255))) tell('A string about the document is too long');
  const authors = strings(fib.part('authors'), 'authors', 0, tell).texts;
  if (authors.length && authors[0] !== 'Unknown') tell('The first author is not "Unknown"', authors[0]);
  const fonts = checkFonts(fib.part('fonts'), tell);
  checkFontFiles(fib.part('fontFiles'), main, fonts, tell);
  return { fonts, authors: authors.length };
}

const CHARSETS = [0, 1, 2, ...Array.from({ length: 13 }, (_, i) => 77 + i), 128, 129, 130, 134, 136, 161, 162, 163, 177, 178, 186, 204, 222, 238, 254, 255];
// The fonts that are in the document stream (2.9.296, 2.9.331). Word 97 and 2000 tell another place for the list than where it is.
function checkFontFiles(data: Uint8Array, main: Uint8Array, fonts: number, tell: Tell): void {
  if (!data.length) return;
  const count = u16(data, 2);
  if (count > 64 || u16(data, 4) !== 64 || data.length !== 10 + count * 12) { tell('The list of the fonts in the file is not as long as it says', `${count} in ${data.length}`); return; }
  for (let at = 10; at < data.length; at += 12) {
    const offset = u32(data, at), size = u32(main, offset);
    if (u16(data, at + 4) >= fonts) tell('A font in the file is none of the table', u16(data, at + 4));
    if (!offset || u16(main, offset + 34) !== 0x504c || offset + size > main.length) tell('A font in the file is not where the list says', offset);
  }
}
function checkFonts(data: Uint8Array, tell: Tell): number {
  const count = u16(data);
  if (u16(data, 2)) tell('The table of fonts says that it has extra data');
  let at = 4;
  for (let i = 0; i < count; i++) {
    const length = data[at]!, font = data.subarray(at + 1, at + 1 + length), names = font.subarray(39);
    if (at + 1 + length > data.length || length < 41) { tell('A font is cut off', `${length} at ${at} of ${data.length}`); return count; }
    if (i16(font, 1) < 0 || i16(font, 1) > 1000) tell('A font has a weight that there is not', i16(font, 1));
    if (!CHARSETS.includes(font[3]!)) tell('A font has a character set that there is not', font[3]);
    const ends = Array.from({ length: names.length / 2 }, (_, k) => u16(names, k * 2)).flatMap((character, k) => (character ? [] : [k]));
    if (names.length % 2 || !ends.length || ends.at(-1) !== names.length / 2 - 1 || ends.length !== (font[4] ? 2 : 1) || (font[4] && ends[0]! + 1 !== font[4])) tell('The name of a font does not end as it should', `${font[4]}: ${ends.join(' ')} of ${names.length / 2}`);
    if (!ends[0]) tell('A font has no name');
    at += 1 + length;
  }
  if (at !== data.length) tell('The table of fonts is longer than its fonts', `${at} of ${data.length}`);
  return count;
}

// ---- shapes and text boxes ----

export interface Shapes { readonly shapes: ReadonlySet<number>; readonly boxes: ReadonlyMap<number, number> } // the texts that shapes say are theirs, by shape
export function checkAnchors(fib: Fib, text: TextOf, drawn: readonly [Shapes, Shapes], tell: Tell): void {
  for (const [i, [story, anchors, boxStory, boxes, breaks]] of ([['main', 'shapes', 'textBoxes', 'textBoxes', 'textBoxBreaks'], ['headers', 'headerShapes', 'headerTextBoxes', 'headerTextBoxes', 'headerTextBoxBreaks']] as const).entries()) {
    const { shapes, boxes: owned } = drawn[i]!, { positions, entries } = stretches(fib.part(anchors), 26, anchors, tell), anchored = new Set<number>(), listed = new Set(positions.slice(0, -1));
    entries.forEach((entry, k) => {
      const id = i32(entry), flags = u16(entry, 20), wrap = (flags >> 5) & 15, place = text.start[story] + positions[k]!;
      if (text.char(place) !== 8 || !text.isSpecial(place)) tell('The anchor of a shape does not stand where its list says', text.char(place));
      if (!shapes.has(id)) tell('An anchor is for a shape that is not there', anchors);
      if (anchored.has(id)) tell('A shape has two anchors', anchors);
      anchored.add(id);
      if (((flags >> 1) & 3) > 2 || ((flags >> 3) & 3) > 2 || wrap > 5 || ((flags >> 9) & 15) > 3) tell('An anchor says something that there is not', flags.toString(16));
    });
    for (const id of shapes) if (!anchored.has(id)) tell('A shape has no anchor', anchors);
    for (let at = 0; at < fib.lengths[story]; at++) if (text.char(text.start[story] + at) === 8 && !listed.has(at) && text.isSpecial(text.start[story] + at)) tell('An anchor in the text is not listed', anchors);

    const texts = stretches(fib.part(boxes), 22, boxes, tell), length = fib.lengths[boxStory], last = texts.entries.length - 1;
    if (!length) { if (owned.size) tell('Shapes have texts that are not there', boxes); continue; }
    if (texts.positions.at(-1)! < length) tell('The texts of shapes end before their characters do', `${texts.positions.at(-1)} of ${length}`);
    const chain: number[] = [];
    texts.entries.forEach((entry, k) => {
      const from = texts.positions[k]!, to = texts.positions[k + 1]!, isFree = k === last || u16(entry, 8) !== 0, id = i32(entry, 14);
      if (u32(entry, 18)) tell('txidUndo is not 0');
      if (isFree) { chain.push(k); if (k !== last && (to - from !== 1 || id)) tell('A free text box is not empty', boxes); return; }
      if (to - from < 2) tell('A text box has less than two characters', to - from);
      if (![1, 2].every((back) => text.char(text.start[boxStory] + to - back) === 13)) tell('The text of a box does not end with two paragraph marks');
      // Word leaves texts of shapes that are gone.
      if (owned.has(id) && owned.get(id) !== k + 1) tell('A text box and its shape do not name each other', `text ${k + 1}, shape says ${owned.get(id)}`);
      checkTables(text.paragraphs.filter((one) => one.from >= text.start[boxStory] + from && one.end < text.start[boxStory] + to - 1), boxes, tell);
    });
    // Free ones are a chain that begins with the last. The last of the chain should name -1, but in Word's files names anything.
    for (let at = last, left = chain.length - 1; left >= 0; left--) {
      const entry = texts.entries[at];
      if (!entry || !chain.includes(at) || i32(entry, 4) !== left) { tell('The free text boxes are not one chain', `${boxes}: ${entry && i32(entry, 4)} for ${left}`); break; }
      at = i32(entry);
    }
    const parts = stretches(fib.part(breaks), 6, breaks, tell);
    parts.entries.slice(0, -1).forEach((entry, k) => {
      const box = i16(entry), from = texts.positions[box], to = texts.positions[box + 1];
      if (from === undefined || to === undefined || box > last) tell('A piece of text is for a box that is not there', breaks);
      else if (parts.positions[k]! < from || parts.positions[k + 1]! > to) tell('A piece of text lies outside that of its box', `${parts.positions[k]}–${parts.positions[k + 1]} in ${from}–${to}`);
    });
  }
}
