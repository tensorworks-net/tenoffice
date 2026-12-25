// What the tables for substituting (GSUB) and placing (GPOS) glyphs have in common: scripts and features that name
// lookups, sets of glyphs, and rules that depend on the glyphs around.
import { tagAt, viewOf, type Sfnt } from './sfnt.ts';

// A glyph on its way through the lookups.
export interface ShapedGlyph {
  glyph: number;
  readonly code: number;                   // the character it comes from
  cluster: number;                         // where that is in the text
  features: ReadonlySet<string> | undefined; // those for only some letters ('init', 'medi'…) that this one is to take
  ligature: number;                        // glyphs with the same number belong to one ligature; 0: none
  component: number;                       // of the ligature, that a mark stands on
  parts: number;                           // how many components a ligature has
  advance: number;                         // in the units of the font
  x: number;
  y: number;
  attached: number;                        // a mark: how far on in the list the letter is that it stands on; 0: none
  hangs: number;                           // the same for a letter whose height depends on another's
}

export type GlyphSet = (glyph: number) => number; // -1: not in it; else its place in the set

export function readCoverage(view: DataView, at: number): GlyphSet {
  const count = view.getUint16(at + 2);
  if (view.getUint16(at) === 1) {
    return (glyph) => {
      let low = 0, high = count - 1;
      while (low <= high) {
        const middle = (low + high) >> 1, value = view.getUint16(at + 4 + 2 * middle);
        if (value === glyph) return middle;
        if (value < glyph) low = middle + 1;
        else high = middle - 1;
      }
      return -1;
    };
  }
  return (glyph) => {
    const range = searchRanges(view, at + 4, count, glyph);
    return range < 0 ? -1 : view.getUint16(range + 4) + glyph - view.getUint16(range);
  };
}

// Which glyphs a lookup may be for, roughly: three sets of 32 by different digits of their numbers. A glyph that is missing in
// one of them is not among them, which is quick to see, and holds for most.
export class Digest {
  private low = 0;
  private middle = 0;
  private high = 0;
  private room = 100_000;                  // a damaged font may have more to say than there are glyphs

  addCoverage(view: DataView, at: number): void {
    const isList = view.getUint16(at) === 1, count = view.getUint16(at + 2), size = isList ? 2 : 6;
    if ((this.room -= count) < 0 || at + 4 + count * size > view.byteLength) return this.add(0, 0xffff);
    for (let i = 0; i < count; i++) {
      const first = view.getUint16(at + 4 + i * size);
      this.add(first, isList ? first : view.getUint16(at + 6 + i * size));
    }
  }

  private add(first: number, last: number): void {
    this.low |= digits(first, last);
    this.middle |= digits(first >> 5, last >> 5);
    this.high |= digits(first >> 10, last >> 10);
  }

  has(glyph: number): boolean {
    return ((this.low >>> (glyph & 31)) & (this.middle >>> ((glyph >> 5) & 31)) & (this.high >>> ((glyph >> 10) & 31)) & 1) !== 0;
  }
}
function digits(first: number, last: number): number {
  if (last - first >= 31) return -1;
  let bits = 0;
  for (let i = first; i <= last; i++) bits |= 1 << (i & 31);
  return bits;
}

function searchRanges(view: DataView, at: number, count: number, glyph: number): number {
  let low = 0, high = count - 1;
  while (low <= high) {
    const middle = (low + high) >> 1, range = at + 6 * middle;
    if (glyph < view.getUint16(range)) high = middle - 1;
    else if (glyph > view.getUint16(range + 2)) low = middle + 1;
    else return range;
  }
  return -1;
}

export function readClasses(view: DataView, at: number): (glyph: number) => number {
  if (view.getUint16(at) === 1) {
    const first = view.getUint16(at + 2), count = view.getUint16(at + 4);
    return (glyph) => (glyph >= first && glyph < first + count ? view.getUint16(at + 6 + 2 * (glyph - first)) : 0);
  }
  const count = view.getUint16(at + 2);
  return (glyph) => {
    const range = searchRanges(view, at + 4, count, glyph);
    return range < 0 ? 0 : view.getUint16(range + 4);
  };
}

// ---- GDEF: which glyphs are marks ----

export const LIGATURE = 2, MARK = 3;

export interface GlyphClasses {
  readonly known: boolean;
  classOf(glyph: number): number;          // 1 base, 2 ligature, 3 mark, 4 component; 0 is not known
  attachmentOf(glyph: number): number;
  inMarkSet(set: number, glyph: number): boolean;
}

export function readGlyphClasses(sfnt: Sfnt): GlyphClasses {
  const table = sfnt.table('GDEF'), none = () => 0;
  if (!table || table.length < 12) return { known: false, classOf: none, attachmentOf: none, inMarkSet: () => true };
  const view = viewOf(table), classes = view.getUint16(4), attachments = view.getUint16(10), sets = view.getUint32(0) >= 0x00010002
    && table.length >= 14 ? view.getUint16(12) : 0;
  const markSets = sets ? Array.from({ length: view.getUint16(sets + 2) },
    (_, i) => readCoverage(view, sets + view.getUint32(sets + 4 + 4 * i))) : [];
  return {
    known: classes !== 0,
    classOf: classes ? readClasses(view, classes) : none,
    attachmentOf: attachments ? readClasses(view, attachments) : none,
    inMarkSet: (set, glyph) => (markSets[set]?.(glyph) ?? 0) >= 0,
  };
}

// ---- a table of lookups ----

export interface Lookup {
  readonly type: number;
  readonly flags: number;
  readonly markSet: number;
  readonly subtables: readonly number[];
  readonly ofGlyph: Map<number, readonly number[]>; // those of them that may do something at a glyph, as far as was asked
  digest?: Digest;                         // of all glyphs that one of them may do something at, once it was applied
}

export interface FeatureLookups {
  readonly required: readonly number[];
  readonly features: ReadonlyMap<string, readonly number[]>;
}

export class LookupTable {
  readonly view: DataView;
  private readonly extension: number;      // the type of lookup that only points to another
  private readonly lookups = new Map<number, Lookup>();
  private readonly chosen = new WeakMap<readonly string[], Map<string | undefined, FeatureLookups>>();

  constructor(data: Uint8Array, extension: number) {
    this.view = viewOf(data);
    this.extension = extension;
  }

  // The features there are for a script, and for a language in it if the font tells that apart.
  featuresFor(scripts: readonly string[], language: string | undefined): FeatureLookups {
    let known = this.chosen.get(scripts);
    if (!known) this.chosen.set(scripts, (known = new Map()));
    let found = known.get(language);
    if (!found) known.set(language, (found = this.readFeatures(scripts, language)));
    return found;
  }

  private readFeatures(scripts: readonly string[], language: string | undefined): FeatureLookups {
    const { view } = this, scriptList = view.getUint16(4), featureList = view.getUint16(6);
    const find = (list: number, tag: string): number => {
      for (let i = 0; i < view.getUint16(list); i++) if (tagAt(view, list + 2 + 6 * i) === tag)
        return view.getUint16(list + 6 + 6 * i);
      return 0;
    };
    const script = [...scripts, 'DFLT', 'dflt', 'latn'].map((tag) => find(scriptList, tag)).find(Boolean);
    if (!script) return { required: [], features: new Map() };
    const at = scriptList + script, own = language ? find(at + 2, language) : 0, system = own || view.getUint16(at);
    if (!system) return { required: [], features: new Map() };
    const indexes = (feature: number): number[] => {
      const from = featureList + view.getUint16(featureList + 6 + 6 * feature);
      return Array.from({ length: view.getUint16(from + 2) }, (_, i) => view.getUint16(from + 4 + 2 * i));
    };
    const features = new Map<string, readonly number[]>(), must = view.getUint16(at + system + 2);
    for (let i = 0; i < view.getUint16(at + system + 4); i++) {
      const feature = view.getUint16(at + system + 6 + 2 * i), tag = tagAt(view, featureList + 2 + 6 * feature);
      features.set(tag, [...(features.get(tag) ?? []), ...indexes(feature)]);
    }
    return { required: must === 0xffff ? [] : indexes(must), features };
  }

  hasScript(tag: string): boolean {
    const list = this.view.getUint16(4);
    for (let i = 0; i < this.view.getUint16(list); i++) if (tagAt(this.view, list + 2 + 6 * i) === tag) return true;
    return false;
  }

  lookup(index: number): Lookup {
    let found = this.lookups.get(index);
    if (!found) this.lookups.set(index, (found = this.readLookup(index)));
    return found;
  }

  private readLookup(index: number): Lookup {
    const { view } = this, list = view.getUint16(8);
    if (index >= view.getUint16(list)) return { type: 0, flags: 0, markSet: 0, subtables: [], ofGlyph: new Map() };
    const at = list + view.getUint16(list + 2 + 2 * index), count = view.getUint16(at + 4), flags = view.getUint16(at + 2);
    let type = view.getUint16(at);
    let subtables = Array.from({ length: count }, (_, i) => at + view.getUint16(at + 6 + 2 * i));
    if (type === this.extension && subtables.length) {
      type = view.getUint16(subtables[0]! + 2);
      subtables = subtables.map((from) => from + view.getUint32(from + 4));
    }
    return { type, flags, markSet: flags & 0x10 ? view.getUint16(at + 6 + 2 * count) : 0, subtables, ofGlyph: new Map() };
  }
}

// ---- applying lookups ----

const IGNORE_BASES = 2, IGNORE_LIGATURES = 4, IGNORE_MARKS = 8, USE_MARK_SET = 16;
const MAX_NESTING = 8, MAX_GROWTH = 64, MAX_WORK = 10_000; // the latter two for each glyph

// Goes over the glyphs with lookups. What a lookup does at a place is up to the kind of table.
export abstract class Applier {
  protected readonly table: LookupTable;
  protected readonly view: DataView;
  protected readonly classes: GlyphClasses;
  protected lookup!: Lookup;                // the one that is being applied, for what it skips
  private readonly sets = new Map<number, GlyphSet>();
  private readonly classTables = new Map<number, (glyph: number) => number>();
  private depth = 0;
  protected room = 0;                        // how many glyphs may still be added to the text
  private work = 0;                          // how many rules may still be tried

  constructor(table: LookupTable, classes: GlyphClasses) {
    this.table = table;
    this.view = table.view;
    this.classes = classes;
  }

  // To be called for each text. What its glyphs may become has a limit: in a damaged font rules can apply themselves, or
  // make many glyphs of one again and again. From there on the text stays as it is.
  start(glyphs: readonly ShapedGlyph[]): void {
    this.room = MAX_GROWTH * (glyphs.length + 16);
    this.work = MAX_WORK * (glyphs.length + 16);
  }

  protected goesOn(): boolean { return --this.work > 0; }

  // Applies one subtable to the glyph at `i`. Gives where to go on, or -1 if it did not apply.
  protected abstract applyAt(type: number, at: number, glyphs: ShapedGlyph[], i: number): number;
  protected readonly backwards: ReadonlySet<number> = new Set();
  protected abstract readonly context: number; // the type of lookup that goes by the glyphs around; the next one is chained

  // Applies a lookup everywhere, or only to the glyphs that take a feature.
  apply(index: number, glyphs: ShapedGlyph[], feature?: string): void {
    const lookup = this.table.lookup(index);
    if (!lookup.subtables.length) return;
    this.lookup = lookup;
    const digest = lookup.digest ??= this.digestOf(lookup), takes = (glyph: ShapedGlyph): boolean => (feature === undefined || glyph.features?.has(feature) === true)
      && !this.skips(glyph);
    if (this.backwards.has(lookup.type)) {
      for (let i = glyphs.length - 1; i >= 0; i--) if (digest.has(glyphs[i]!.glyph) && takes(glyphs[i]!)) this.applyLookup(lookup, glyphs, i);
      return;
    }
    for (let i = 0; i < glyphs.length; ) {
      const glyph = glyphs[i]!, next = digest.has(glyph.glyph) && this.subtablesOf(lookup, glyph.glyph).length && takes(glyph)
        ? this.applyLookup(lookup, glyphs, i) : -1;
      i = next > i ? next : i + 1;
    }
  }

  private applyLookup(lookup: Lookup, glyphs: ShapedGlyph[], i: number): number {
    for (const subtable of this.subtablesOf(lookup, glyphs[i]!.glyph)) {
      if (!this.goesOn()) return -1;
      const next = this.applyAt(lookup.type, subtable, glyphs, i);
      if (next >= 0) return next;
    }
    return -1;
  }

  // Most lookups have nothing to do with most glyphs. Remembering which is what makes shaping quick.
  private subtablesOf({ type, subtables, ofGlyph }: Lookup, glyph: number): readonly number[] {
    let found = ofGlyph.get(glyph);
    if (!found) ofGlyph.set(glyph, (found = subtables.filter((at) => this.coverage(this.coverageOf(type, at))(glyph) >= 0)));
    return found;
  }

  private digestOf({ type, subtables }: Lookup): Digest {
    const digest = new Digest();
    for (const at of subtables) digest.addCoverage(this.view, this.coverageOf(type, at));
    return digest;
  }

  // Where a subtable says which glyphs it is for: rules by coverage (format 3) list those before and after, too.
  private coverageOf(type: number, at: number): number {
    const { view, context } = this, byCoverage = view.getUint16(at) === 3 && (type === context || type === context + 1);
    return at + view.getUint16(at + (!byCoverage ? 2 : type === context ? 6 : 6 + 2 * view.getUint16(at + 2)));
  }

  protected coverage(at: number): GlyphSet {
    let set = this.sets.get(at);
    if (!set) this.sets.set(at, (set = readCoverage(this.view, at)));
    return set;
  }

  protected classTable(at: number): (glyph: number) => number {
    let classes = this.classTables.get(at);
    if (!classes) this.classTables.set(at, (classes = readClasses(this.view, at)));
    return classes;
  }

  protected isMark = ({ glyph, code }: ShapedGlyph): boolean =>
    (this.classes.known ? this.classes.classOf(glyph) === MARK : /\p{Mn}/u.test(String.fromCodePoint(code)));

  protected skips({ glyph }: ShapedGlyph): boolean {
    const { flags, markSet } = this.lookup;
    if (!flags) return false;
    const type = this.classes.classOf(glyph);
    if (type === 1) return (flags & IGNORE_BASES) !== 0;
    if (type === LIGATURE) return (flags & IGNORE_LIGATURES) !== 0;
    if (type !== MARK) return false;
    if (flags & IGNORE_MARKS) return true;
    if (flags & USE_MARK_SET) return !this.classes.inMarkSet(markSet, glyph);
    return flags >> 8 !== 0 && this.classes.attachmentOf(glyph) !== flags >> 8;
  }

  // The next glyph in a direction that the lookup does not pass over, or -1.
  protected neighbor(glyphs: readonly ShapedGlyph[], i: number, step: 1 | -1): number {
    for (i += step; i >= 0 && i < glyphs.length; i += step) if (!this.skips(glyphs[i]!)) return i;
    return -1;
  }

  // Whether the glyphs before or after a place are as asked. Gives their places, or undefined.
  protected match(glyphs: readonly ShapedGlyph[], i: number, count: number, step: 1 | -1,
    fits: (glyph: number, index: number) => boolean): number[] | undefined {
    const places: number[] = [];
    for (let k = 0; k < count; k++) {
      i = this.neighbor(glyphs, i, step);
      if (i < 0 || !fits(glyphs[i]!.glyph, k)) return undefined;
      places.push(i);
    }
    return places;
  }

  // Rules by context, types 5 and 6 of GSUB and 7 and 8 of GPOS: glyphs before, at and after a place, and which lookups to
  // apply to which of them.
  protected applyContext(at: number, glyphs: ShapedGlyph[], i: number, chained: boolean): number {
    const { view } = this, format = view.getUint16(at), { glyph } = glyphs[i]!, u16 = (offset: number) => view.getUint16(offset);
    if (format === 3) return this.applyCoverageContext(at, glyphs, i, chained);
    const set = this.coverage(at + u16(at + 2))(glyph);
    if (set < 0) return -1;
    let sets = at + 4;
    let before = (value: number, wanted: number) => value === wanted, input = before, after = before, index = set;
    if (format === 2) {
      const classesAt = (offset: number) => { const from = u16(offset); return from ? this.classTable(at + from) : () => 0; };
      if (chained) {
        const [b, n, a] = [classesAt(at + 4), classesAt(at + 6), classesAt(at + 8)] as const;
        before = (value, wanted) => b(value) === wanted; input = (value, wanted) => n(value) === wanted;
          after = (value, wanted) => a(value) === wanted;
        index = n(glyph);
        sets = at + 10;
      } else {
        const classes = classesAt(at + 4);
        input = (value, wanted) => classes(value) === wanted;
        index = classes(glyph);
        sets = at + 6;
      }
    }
    if (index >= u16(sets)) return -1;
    const offset = u16(sets + 2 + 2 * index);
    if (!offset) return -1;
    for (let r = 0, from = at + offset; r < u16(from) && this.goesOn(); r++) {
      let rule = from + u16(from + 2 + 2 * r);
      let backtrack: number[] | undefined = [];
      if (chained) {
        const count = u16(rule), first = rule + 2;
        backtrack = this.match(glyphs, i, count, -1, (value, k) => before(value, u16(first + 2 * k)));
        rule = first + 2 * count;
      }
      const count = u16(rule);
      let records = chained ? 0 : u16(rule + 2);
      const first = rule + (chained ? 2 : 4), places = backtrack
        && this.match(glyphs, i, count - 1, 1, (value, k) => input(value, u16(first + 2 * k)));
      if (!places) continue;
      rule = first + 2 * (count - 1);
      if (chained) {
        const ahead = u16(rule), start = rule + 2;
        if (!this.match(glyphs, places.at(-1) ?? i, ahead, 1, (value, k) => after(value, u16(start + 2 * k)))) continue;
        rule = start + 2 * ahead;
        records = u16(rule);
        rule += 2;
      }
      return this.applyRecords(glyphs, [i, ...places], rule, records);
    }
    return -1;
  }

  private applyCoverageContext(at: number, glyphs: ShapedGlyph[], i: number, chained: boolean): number {
    const { view } = this, u16 = (offset: number) => view.getUint16(offset);
    const covers = (list: number) => (glyph: number, k: number) => this.coverage(at + u16(list + 2 * k))(glyph) >= 0;
    if (!chained) {
      const count = u16(at + 2), first = at + 6;
      if (!covers(first)(glyphs[i]!.glyph, 0)) return -1;
      const places = this.match(glyphs, i, count - 1, 1, covers(first + 2));
      return places ? this.applyRecords(glyphs, [i, ...places], first + 2 * count, u16(at + 4)) : -1;
    }
    const before = u16(at + 2), inputs = at + 4 + 2 * before, count = u16(inputs);
    if (!count || !covers(inputs + 2)(glyphs[i]!.glyph, 0) || !this.match(glyphs, i, before, -1, covers(at + 4))) return -1;
    const places = this.match(glyphs, i, count - 1, 1, covers(inputs + 4)), afters = inputs + 2 + 2 * count, after = u16(afters);
    if (!places || !this.match(glyphs, places.at(-1) ?? i, after, 1, covers(afters + 2))) return -1;
    return this.applyRecords(glyphs, [i, ...places], afters + 4 + 2 * after, u16(afters + 2 + 2 * after));
  }

  private applyRecords(glyphs: ShapedGlyph[], places: number[], at: number, count: number): number {
    const outer = this.lookup;
    let end = places.at(-1)! + 1;
    if (this.depth < MAX_NESTING) {
      this.depth++;
      for (let r = 0; r < count && this.goesOn(); r++) {
        const place = places[this.view.getUint16(at + 4 * r)];
        if (place === undefined || place >= glyphs.length) continue;
        this.lookup = this.table.lookup(this.view.getUint16(at + 4 * r + 2));
        const length = glyphs.length;
        this.applyLookup(this.lookup, glyphs, place);
        const grown = glyphs.length - length;
        if (grown) { end += grown; places = places.filter((p) => p <= place
          || p > place - grown).map((p) => (p > place ? p + grown : p)); }
      }
      this.depth--;
    }
    this.lookup = outer;
    return Math.max(end, places[0]! + 1);
  }
}
