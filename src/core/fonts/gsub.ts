// Substituting glyphs: ligatures, joined forms, small capitals, old style figures. OpenType's GSUB table.
import { Applier, type ShapedGlyph } from './lookups.ts';

// Faster than spreading, of which Arabic would have a lot: some fonts make a letter and its dots of most letters.
const copyOf = ({ code, cluster, features, ligature, component, parts, advance, x, y, attached, hangs }: ShapedGlyph, glyph: number): ShapedGlyph =>
  ({ glyph, code, cluster, features, ligature, component, parts, advance, x, y, attached, hangs });

export class Substitution extends Applier {
  protected override readonly backwards = new Set([8]);
  protected readonly context = 5;
  private ligatures = 0;

  protected applyAt(type: number, at: number, glyphs: ShapedGlyph[], i: number): number {
    const { view } = this, current = glyphs[i]!;
    if (type === 5 || type === 6) return this.applyContext(at, glyphs, i, type === 6);
    const place = this.coverage(at + view.getUint16(at + 2))(current.glyph);
    if (place < 0) return -1;
    if (type === 1) {
      current.glyph = view.getUint16(at) === 1 ? (current.glyph + view.getInt16(at + 4)) & 0xffff
        : view.getUint16(at + 6 + 2 * place);
      return i + 1;
    }
    if (type === 2) return this.multiply(at + view.getUint16(at + 6 + 2 * place), glyphs, i);
    if (type === 3) {                                         // alternates: the first
      const set = at + view.getUint16(at + 6 + 2 * place);
      if (view.getUint16(set)) current.glyph = view.getUint16(set + 2);
      return i + 1;
    }
    if (type === 4) return this.ligate(at + view.getUint16(at + 6 + 2 * place), glyphs, i);
    if (type === 8) return this.replaceBefore(at, place, glyphs, i);
    return -1;
  }

  private multiply(at: number, glyphs: ShapedGlyph[], i: number): number {
    const count = this.view.getUint16(at), current = glyphs[i]!;
    if ((this.room -= count) < 0) return i + 1;
    if (!count) glyphs.splice(i, 1);
    else current.glyph = this.view.getUint16(at + 2);
    for (let k = 1; k < count; k++) glyphs.splice(i + k, 0, copyOf(current, this.view.getUint16(at + 2 + 2 * k)));
    return i + count;
  }

  private ligate(set: number, glyphs: ShapedGlyph[], i: number): number {
    const { view } = this;
    for (let k = 0; k < view.getUint16(set) && this.goesOn(); k++) {
      const at = set + view.getUint16(set + 2 + 2 * k), count = view.getUint16(at + 2);
      const places = this.match(glyphs, i, count - 1, 1, (glyph, index) => glyph === view.getUint16(at + 4 + 2 * index));
      if (!places) continue;
      this.join(glyphs, i, places, view.getUint16(at));
      return i + 1;
    }
    return -1;
  }

  // Marks among the letters of a ligature, and after it, remember which of its letters they stand on.
  private join(glyphs: ShapedGlyph[], i: number, places: readonly number[], glyph: number): void {
    const first = glyphs[i]!, letters = new Set([i, ...places]), last = places.at(-1) ?? i;
    if (this.isMark(first)) {
      if (!places.every((place) => this.isMark(glyphs[place]!))) first.ligature = first.component = 0;
      first.glyph = glyph;
    } else {
      const ligature = ++this.ligatures;
      let parts = 0, start = 0;
      for (let k = i; k < glyphs.length; k++) {
        const current = glyphs[k]!;
        if (letters.has(k)) { start = parts; parts += Math.max(1, current.parts); }
        else if (this.isMark(current)) { current.component += start; current.ligature = ligature; }
        else if (k > last) break;
      }
      Object.assign(first, { glyph, ligature, parts, component: 0 });
    }
    for (const place of places.toReversed()) glyphs.splice(place, 1);
  }

  private replaceBefore(at: number, place: number, glyphs: ShapedGlyph[], i: number): number {
    const { view } = this, before = view.getUint16(at + 4), afters = at + 6 + 2 * before, after = view.getUint16(afters);
    const covers = (list: number) => (glyph: number, k: number) => this.coverage(at + view.getUint16(list + 2 * k))(glyph) >= 0;
    if (!this.match(glyphs, i, before, -1, covers(at + 6)) || !this.match(glyphs, i, after, 1, covers(afters + 2))) return -1;
    glyphs[i]!.glyph = view.getUint16(afters + 4 + 2 * after + 2 * place);
    return i + 1;
  }
}
