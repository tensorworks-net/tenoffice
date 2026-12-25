// Placing glyphs: kerning, marks on their letters, letters that hang on each other. OpenType's GPOS table.
import { Applier, type ShapedGlyph } from './lookups.ts';

const X = 1, Y = 2, ADVANCE = 4;

export class Positioning extends Applier {
  rtl = false;
  protected readonly context = 7;

  protected applyAt(type: number, at: number, glyphs: ShapedGlyph[], i: number): number {
    const { view } = this, current = glyphs[i]!;
    if (type === 7 || type === 8) return this.applyContext(at, glyphs, i, type === 8);
    const place = this.coverage(at + view.getUint16(at + 2))(current.glyph);
    if (place < 0) return -1;
    switch (type) {
      case 1: {
        const format = view.getUint16(at + 4);
        this.adjust(current, format, view.getUint16(at) === 1 ? at + 6 : at + 8 + place * sizeOf(format));
        return i + 1;
      }
      case 2: return this.pair(at, place, glyphs, i);
      case 3: return this.cursive(at, place, glyphs, i);
      case 4: return this.attachMark(at, place, glyphs, i, this.baseBefore(glyphs, i));
      case 5: return this.attachMark(at, place, glyphs, i, this.baseBefore(glyphs, i), true);
      case 6: return this.attachMark(at, place, glyphs, i, this.markBefore(glyphs, i));
      default: return -1;
    }
  }

  private adjust(glyph: ShapedGlyph, format: number, at: number): void {
    const { view } = this;
    if (format & X) { glyph.x += view.getInt16(at); at += 2; }
    if (format & Y) { glyph.y += view.getInt16(at); at += 2; }
    if (format & ADVANCE) glyph.advance += view.getInt16(at);
  }

  private pair(at: number, place: number, glyphs: ShapedGlyph[], i: number): number {
    const { view } = this, next = this.neighbor(glyphs, i, 1);
    if (next < 0) return -1;
    const first = view.getUint16(at + 4), second = view.getUint16(at + 6), size = sizeOf(first) + sizeOf(second),
      { glyph } = glyphs[next]!;
    let record = 0;
    if (view.getUint16(at) === 1) {
      const set = at + view.getUint16(at + 10 + 2 * place), step = 2 + size;
      let low = 0, high = view.getUint16(set) - 1;
      while (low <= high) {
        const middle = (low + high) >> 1, value = view.getUint16(set + 2 + middle * step);
        if (value === glyph) { record = set + 4 + middle * step; break; }
        if (value < glyph) low = middle + 1;
        else high = middle - 1;
      }
    } else {
      const a = this.classTable(at + view.getUint16(at + 8))(glyphs[i]!.glyph),
        b = this.classTable(at + view.getUint16(at + 10))(glyph), columns = view.getUint16(at + 14);
      if (a < view.getUint16(at + 12) && b < columns) record = at + 16 + (a * columns + b) * size;
    }
    if (!record) return -1;
    this.adjust(glyphs[i]!, first, record);
    this.adjust(glyphs[next]!, second, record + sizeOf(first));
    return second ? next + 1 : next;
  }

  private anchor(at: number): readonly [number, number] {
    return [this.view.getInt16(at + 2), this.view.getInt16(at + 4)];
  }

  // The end of one letter meets the beginning of the next, as in Nastaliq. (From right to left the glyphs are still in
  // the order of the text here.)
  private cursive(at: number, place: number, glyphs: ShapedGlyph[], i: number): number {
    const { view } = this, next = this.neighbor(glyphs, i, 1);
    if (next < 0) return -1;
    const other = this.coverage(at + view.getUint16(at + 2))(glyphs[next]!.glyph);
    const exit = view.getUint16(at + 8 + 4 * place), entry = other < 0 ? 0 : view.getUint16(at + 6 + 4 * other);
    if (!exit || !entry) return -1;
    const [exitX, exitY] = this.anchor(at + exit), [entryX, entryY] = this.anchor(at + entry), a = glyphs[i]!, b = glyphs[next]!;
    if (this.rtl) {
      a.advance -= exitX + a.x;
      a.x = -exitX;
      b.advance = entryX + b.x;
    } else {
      a.advance = exitX + a.x;
      b.advance -= entryX + b.x;
      b.x = -entryX;
    }
    if (this.lookup.flags & 1) { a.y = entryY - exitY; a.hangs = next - i; }  // the last letter is on the baseline
    else { b.y = exitY - entryY; b.hangs = i - next; }
    return next;
  }

  private baseBefore(glyphs: readonly ShapedGlyph[], i: number): number {
    for (let k = i - 1; k >= 0; k--) if (!this.isMark(glyphs[k]!)) return k;
    return -1;
  }

  private markBefore(glyphs: readonly ShapedGlyph[], i: number): number {
    const k = this.neighbor(glyphs, i, -1);
    if (k < 0 || !this.isMark(glyphs[k]!)) return -1;
    const a = glyphs[i]!, b = glyphs[k]!;
    return a.ligature === b.ligature && a.component !== b.component ? -1 : k; // they stand on different letters
  }

  private attachMark(at: number, place: number, glyphs: ShapedGlyph[], i: number, base: number, onLigature = false): number {
    if (base < 0) return -1;
    const { view } = this, basePlace = this.coverage(at + view.getUint16(at + 4))(glyphs[base]!.glyph);
    if (basePlace < 0) return -1;
    const classes = view.getUint16(at + 6), marks = at + view.getUint16(at + 8), bases = at + view.getUint16(at + 10);
    const markClass = view.getUint16(marks + 2 + 4 * place), markAnchor = marks + view.getUint16(marks + 4 + 4 * place);
    let table = bases, row = basePlace;
    if (onLigature) {
      table = bases + view.getUint16(bases + 2 + 2 * basePlace);
      const count = view.getUint16(table), { ligature, component } = glyphs[i]!;
      row = Math.min(count - 1, ligature && ligature === glyphs[base]!.ligature ? component : count - 1);
    }
    const offset = view.getUint16(table + 2 + 2 * (row * classes + markClass));
    if (!offset) return -1;
    const [baseX, baseY] = this.anchor(table + offset), [markX, markY] = this.anchor(markAnchor), mark = glyphs[i]!;
    mark.x = baseX - markX;
    mark.y = baseY - markY;
    mark.attached = base - i;
    return i + 1;
  }
}

const sizeOf = (format: number): number => {
  let size = 0;
  for (let bits = format & 0xff; bits; bits >>= 1) if (bits & 1) size += 2;
  return size;
};
