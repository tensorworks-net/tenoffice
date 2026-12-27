// Check every fixture, including those without a hand-written check. Compare document content,
// independent of internal IDs, run boundaries, font substitutions and line endings.
import type { AnyDocument } from '../../src/index.ts';
import type { Drawing } from '../../src/core/drawing/model.ts';
import { plainText, type RichText } from '../../src/core/text/text.ts';
import type { Grid } from '../../src/sheets/grid.ts';
import { cellName, intersection, parseRange, rangeName } from '../../src/sheets/refs.ts';
import { plainValue } from '../../src/sheets/layout/environment.ts';
import { RangeIndex, type RangeEntry } from '../../src/sheets/layout/ranges.ts';
import type { InlineDrawing, Note, Table } from '../../src/word/model.ts';
import { drawingsIn } from '../../src/word/walk.ts';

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
function story(text: RichText, notes?: Note[], inNote = false): string {
  return plainText(text, (item) => {
    if (item.type === 'table') return (item as Table).rows.flatMap((row) =>
      row.cells.map((cell) => story(cell.content, notes, inNote))).join('\n');
    if (item.type === 'footnote' || item.type === 'endnote') {
      if (inNote) return '[' + story((item as Note).content, undefined, true) + ']';
      notes?.push(item as Note);
    }
    // Word requires shape text in a note to be moved beside the shape.
    if (inNote && item.type === 'drawing') return [...drawingsIn((item as InlineDrawing).drawing)]
      .map((d) => d.type === 'shape' && d.text ? story(d.text, undefined, true) : '').join('\n');
    return '';
  });
}

function shapeText(shapes: readonly Drawing[]): string {
  return shapes.map((shape) => {
    if (shape.type === 'group') return shapeText(shape.children);
    if (shape.type === 'object' && shape.instead?.text) return story(shape.instead.text);
    if (shape.type === 'shape' && shape.text) return story(shape.text);
    if (shape.type === 'table') return shape.table.rows.flatMap((r) => r.cells.map((cell) => story(cell.text))).join('\n');
    return '';
  }).join('\n');
}

export function differences(before: AnyDocument, after: AnyDocument, target: string): Difference[] {
  const found = new Map<string, string>();
  const mark = (what: string, detail: string) => { if (!found.has(what)) found.set(what, detail); };
  const count = (what: string, a: number, b: number) => { if (a !== b) mark(what, a + ' → ' + b); };
  const text = (a: string, b: string, where: string) => {
    const left = normalize(a), right = normalize(b);
    if (left === right) return;
    let i = 0;
    while (left[i] === right[i]) i++;
    mark('text', where + ' differs at character ' + (i + 1) + ' (' + left.length + ' → ' + right.length + ')');
  };
  if (before.kind === 'word' && after.kind === 'word') {
    const left: Note[] = [], right: Note[] = [];
    text(story(before.body, left), story(after.body, right), 'Body including table cells');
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
      if (slide.shapes.length && !other.shapes.length) mark('shapes', 'Slide ' + (i + 1) + ' lost all shapes');
    }
  } else if (before.kind === 'sheets' && after.kind === 'sheets') {
    count('sheets', before.sheets.length, after.sheets.length);
    const names = new Set<string>();
    for (const [i, sheet] of before.sheets.entries()) {
      const other = after.sheets[i];
      if (!other) break;
      // ODS names can exceed Excel's 31-character limit. Check the exact shortened name and uniqueness.
      const name = target === 'xlsx' ? sheet.name.slice(0, 31) : sheet.name;
      if (name !== other.name || (target === 'xlsx' && names.has(other.name.toLowerCase()))) mark('sheet name', 'Sheet ' + (i + 1));
      names.add(other.name.toLowerCase());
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
