// Check every fixture, including those without a hand-written check. Compare document content,
// independent of internal IDs, run boundaries, font substitutions and line endings.
import type { AnyDocument } from '../../src/index.ts';
import type { Drawing } from '../../src/core/drawing/model.ts';
import { plainText, type RichText } from '../../src/core/text/text.ts';
import type { Grid } from '../../src/sheets/grid.ts';
import { cellName, intersection, parseRange, rangeName } from '../../src/sheets/refs.ts';
import { plainValue } from '../../src/sheets/layout/environment.ts';
import { RangeIndex, type RangeEntry } from '../../src/sheets/layout/ranges.ts';
import type { InlineDrawing, Note, Table, WordDocument } from '../../src/word/model.ts';
import { sectionsOf } from '../../src/word/layout/sections.ts';
import { drawingsIn, embedsIn } from '../../src/word/walk.ts';
import { compareFormulas } from './expressions.ts';

export interface Difference { readonly what: string; readonly detail: string }

const normalize = (s: string) => s.normalize('NFC').replace(/[\s\u00ad\u200b\ufeff]+/gu, '');
const ranges = (merges: readonly string[] = []) => merges.map((name) => {
  const range = parseRange(name);
  return range ? rangeName(range) : name;
}).sort();

// An array formula can acquire cached answers in previously empty cells. Only a formula
// retained at the top left of a declared range can account for those values.
function arrayResults(before: Grid, after: Grid): RangeIndex<true> {
  const entries: RangeEntry<true>[] = [];
  after.eachFilling((row, column, cell) => {
    const old = before.cell(row, column);
    if (!cell.array || cell.formula === undefined || !old?.array || old.formula === undefined) return;
    const a = parseRange(old.array), b = parseRange(cell.array);
    if (!a || !b || a.top !== row || b.top !== row || a.left !== column || b.left !== column) return;
    entries.push({ range: intersection(a, b)!, value: true });
  });
  return new RangeIndex(entries);
}

// Count references in the body and its tables. Text boxes and notes cannot themselves
// contain live references in Word, so the DOCX writer spells these out in brackets.
function story(text: RichText, notes?: Note[], inNote = false, drawings?: Drawing[]): string {
  return plainText(text, (item) => {
    if (item.type === 'table') return (item as Table).rows.flatMap((row) =>
      row.cells.map((cell) => story(cell.content, notes, inNote, drawings))).join('\n');
    if (item.type === 'footnote' || item.type === 'endnote') {
      if (inNote) return '[' + story((item as Note).content, undefined, true) + ']';
      notes?.push(item as Note);
    }
    // Word requires shape text in a note to be moved beside the shape.
    if (item.type === 'drawing') {
      const { drawing } = item as InlineDrawing;
      if (inNote) return shapeText([drawing], true);
      drawings?.push(drawing);
    }
    return '';
  });
}

function shapeText(shapes: readonly Drawing[], inBox = false): string {
  return shapes.map((shape) => {
    if (shape.type === 'group') return shapeText(shape.children, inBox);
    if (shape.type === 'object' && shape.instead?.text) return story(shape.instead.text);
    if (shape.type === 'shape' && shape.text) return story(shape.text, undefined, inBox);
    if (shape.type === 'table') return shape.table.rows.flatMap((r) => r.cells.map((cell) => story(cell.text))).join('\n');
    return '';
  }).join('\n');
}

// The same running text can have a separate copy for each section or variant.
// Compare distinct referenced texts, independently for headers and footers.
function margins(doc: WordDocument, kind: 'headers' | 'footers'): string {
  const ids = new Set(sectionsOf(doc).list.flatMap((s) => Object.values(s[kind])));
  const texts = [...ids].map((id) => doc.headers[id] && normalize(story(doc.headers[id], undefined, true)));
  return JSON.stringify([...new Set(texts.filter(Boolean))].sort());
}

// Word omits orphaned comment parts. Keep the threads with a marker in
// the text and their answers, even when the answer has no separate marker.
function threads(doc: WordDocument, notes: readonly Note[]): string {
  if (!Object.keys(doc.comments).length) return '';
  const used = new Set<string>();
  for (const text of [doc.body, ...Object.values(doc.headers), ...notes.map((note) => note.content)]) {
    for (const { embed } of embedsIn(text)) if (embed.type === 'commentEnd' || embed.type === 'commentStart') used.add(embed.id);
  }
  return Object.entries(doc.comments).filter(([id, c]) => used.has(id) || (c.parent && used.has(c.parent)))
    .map(([, c]) => JSON.stringify(normalize(story(c.content, undefined, true)))).sort().join();
}

function comments(items: readonly { text: RichText; cell?: string }[] = []): string {
  return items.map((item) => JSON.stringify([item.cell, normalize(story(item.text))])).sort().join();
}

function series(shapes: readonly Drawing[]): string {
  return shapes.flatMap((d) => [...drawingsIn(d)]).filter((d) => d.type === 'chart').map((d) => d.chart.series.length).sort().join();
}

export function differences(before: AnyDocument, after: AnyDocument, target: string): Difference[] {
  const found = new Map<string, string>();
  const mark = (what: string, detail: string) => { if (!found.has(what)) found.set(what, detail); };
  const count = (what: string, a: number, b: number) => { if (a !== b) mark(what, a + ' → ' + b); };
  const text = (a: string, b: string, where: string, what = 'text') => {
    const left = normalize(a), right = normalize(b);
    if (left === right) return;
    let i = 0;
    while (left[i] === right[i]) i++;
    mark(what, where + ' differs at character ' + (i + 1) + ' (' + left.length + ' → ' + right.length + ')');
  };
  if (before.kind === 'word' && after.kind === 'word') {
    const left: Note[] = [], right: Note[] = [], a: Drawing[] = [], b: Drawing[] = [];
    text(story(before.body, left, false, a), story(after.body, right, false, b), 'Body including table cells');
    text(shapeText(a, true), shapeText(b, true), 'Text boxes in body', 'shapes');
    if (series(a) !== series(b)) mark('charts', 'Body chart series counts changed');
    for (const kind of ['headers', 'footers'] as const)
      if (margins(before, kind) !== margins(after, kind)) mark(kind, 'Text changed in referenced ' + kind);
    if (threads(before, left) !== threads(after, right)) mark('comments', 'Text changed in an anchored Word thread');
    const tables = (t: RichText) => t.blocks.filter((block) => block.type === 'table').length;
    count('tables', tables(before.body), tables(after.body));
    count('notes', left.length, right.length);
    for (const [i, note] of left.entries()) {
      const saved = right[i];
      if (!saved) break;
      if (saved.type !== note.type) mark('note type', 'Note ' + (i + 1));
      text(story(note.content, undefined, true), story(saved.content, undefined, true), 'Note ' + (i + 1));
    }
  } else if (before.kind === 'slides' && after.kind === 'slides') {
    count('slides', before.slides.length, after.slides.length);
    for (const [i, slide] of before.slides.entries()) {
      const other = after.slides[i];
      if (!other) break;
      text(shapeText(slide.shapes), shapeText(other.shapes), 'Slide ' + (i + 1));
      text(shapeText(slide.notes?.shapes ?? []), shapeText(other.notes?.shapes ?? []), 'Speaker notes on slide ' + (i + 1), 'speaker notes');
      if (comments(slide.comments) !== comments(other.comments)) mark('comments', 'Slide ' + (i + 1));
      if (!!slide.hidden !== !!other.hidden) mark('visibility', 'Slide ' + (i + 1));
      if (series(slide.shapes) !== series(other.shapes)) mark('charts', 'Slide ' + (i + 1) + ' chart series counts changed');
      if (slide.shapes.length && !other.shapes.length) mark('shapes', 'Slide ' + (i + 1) + ' lost all shapes');
    }
  } else if (before.kind === 'sheets' && after.kind === 'sheets') {
    count('sheets', before.sheets.length, after.sheets.length);
    const sameFormula = compareFormulas(before, after, target);
    const names = new Set<string>();
    for (const [i, sheet] of before.sheets.entries()) {
      const other = after.sheets[i];
      if (!other) break;
      // ODS names can exceed Excel's 31-character limit. Check the exact shortened name and uniqueness.
      const name = target === 'xlsx' ? sheet.name.slice(0, 31) : sheet.name;
      if (name !== other.name || (target === 'xlsx' && names.has(other.name.toLowerCase()))) mark('sheet name', 'Sheet ' + (i + 1));
      names.add(other.name.toLowerCase());
      if ((sheet.state ?? 'visible') !== (other.state ?? 'visible')) mark('visibility', 'Sheet ' + (i + 1));
      if (comments(sheet.comments) !== comments(other.comments)) mark('comments', 'Sheet ' + (i + 1));
      const a = sheet.drawings?.map((d) => d.drawing) ?? [], b = other.drawings?.map((d) => d.drawing) ?? [];
      if (series(a) !== series(b)) mark('charts', 'Sheet ' + (i + 1) + ' chart series counts changed');
      // BIFF groups drawings in a different order than DrawingML.
      const labels = (shapes: Drawing[]) => shapes.flatMap((d) => [...drawingsIn(d)]).filter((d) => d.type !== 'group')
        .map((d) => normalize(shapeText([d]))).filter(Boolean).sort();
      if (JSON.stringify(labels(a)) !== JSON.stringify(labels(b))) mark('shapes', 'Sheet ' + (i + 1) + ' drawing text changed');
      const left = ranges(sheet.merges), right = ranges(other.merges);
      const mismatch = left.findIndex((range, k) => range !== right[k]);
      if (left.length !== right.length || mismatch >= 0) {
        const k = mismatch < 0 ? left.length : mismatch;
        mark('merges', 'Sheet ' + (i + 1) + ' ' + (left[k] ?? 'none') + ' → ' + (right[k] ?? 'none'));
      }
      for (const [row, column, cell] of sheet.grid.cells()) {
        if (cell.formula === undefined && cell.value === undefined) continue;
        const saved = other.grid.cell(row, column);
        const address = () => 'Sheet ' + (i + 1) + ' ' + cellName(row, column);
        if (cell.formula !== undefined) {
          if (saved?.formula === undefined) mark('formula', address() + ' lost its formula');
          else if (!sameFormula(cell.formula, saved.formula)) mark('changed formula', address());
          continue; // a recalculated result may change
        }
        if (saved?.formula !== undefined) continue; // the reverse pass reports the new formula
        const a = plainValue(cell.value), b = plainValue(saved?.value);
        if (typeof a === 'string' && typeof b === 'string') text(a, b, address());
        else if (typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) <= 1e-12 * Math.max(Math.abs(a), Math.abs(b))) continue;
        else if (a !== b && !(a === '' && b === undefined) && JSON.stringify(a) !== JSON.stringify(b)) mark('value', address() + ' changed');
      }
      let arrays: RangeIndex<true> | undefined;
      other.grid.scan((row, column, value, _format, formula) => {
        if (formula === undefined && value === undefined) return;
        const original = sheet.grid.cell(row, column);
        if (original?.formula !== undefined) return;
        if (formula !== undefined) mark('formula', 'Sheet ' + (i + 1) + ' ' + cellName(row, column) + ' gained a formula');
        else if (original?.value === undefined && plainValue(value) !== '') {
          arrays ??= arrayResults(sheet.grid, other.grid);
          if (!arrays.at(row, column).length) mark('value', 'Sheet ' + (i + 1) + ' ' + cellName(row, column) + ' gained a value');
        }
      });
    }
  } else throw Error('Application changed from ' + before.kind + ' to ' + after.kind);
  return Array.from(found, ([what, detail]) => ({ what, detail }));
}
