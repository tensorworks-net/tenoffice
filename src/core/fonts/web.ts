// The fonts of an application on the web, from a directory on its server that tools/fonts/pack.ts has made. A document
// looks the same for everybody then, and its lines end at the same places, whatever fonts their computers have. Only the
// letters that occur are loaded, and how words are divided in the languages of documents that want hyphens.
//
//   const web = await webFonts('/fonts/');
//   do {
//     const { fonts, hyphenate } = web;
//     paint(layOut(document, { fonts, hyphenate }), { fonts });
//   } while (await web.load());                              // after every layout: something new may have been typed
//
// Before a font is there, text is drawn in one of the browser's own, as wide as it will be: for the fonts of Office widths
// are known without them, and lines stay as they are. A PDF is to be made when there is nothing left to load.
import { entryOf } from '../entries.ts';
import { countExtras, extra, loadExtra, missingExtras } from './extras.ts';
import { addFace, facesHere, type FaceSet } from './faces.ts';
import { fileFonts, type FaceFile, type FaceSource, type FileFonts, type FileFontsOptions, hasAll, hasWhole } from './file-fonts.ts';
import { type FontFile, type Glyph, readFonts } from './font-file.ts';
import { type HyphenationPatterns, type Hyphenate, hyphenation } from '../text/hyphenation.ts';
import { baseLetter } from './office-characters.ts';
import { isSquare, readWidths } from './office-fonts.ts';
import { type Closer, kerningOf } from './office-pairs.ts';
import { type CharacterSet, type DrawnNames, type FaceStyle, fileOf, type FontPack, hyphensFile, namesFile, type PackedFace, readSets, readSlices, slicesFile, unicodeRange } from './pack.ts';
import { hasSyllables } from './scripts.ts';
import type { Measures } from './tables.ts';

export interface WebFontsOptions extends FileFontsOptions {
  // Where the browser finds fonts to draw with: those of the window or the worker, if there is one. `false` to only measure.
  readonly faces?: FaceSet | false;
}

export interface WebFonts {
  // As they are now: another object when more have come.
  readonly fonts: FileFonts;
  readonly hyphenate: Hyphenate;
  // Whether a font was asked for that is not there, so that what is painted now is going to be painted again.
  readonly isWaiting?: boolean;
  // Loads what has been asked for and is not there. Whether anything has come, so that there is something to lay out again.
  // Everybody who waits for the same files is told so. Where several parts of a page share this, each compares `fonts` and
  // `hyphenate` with those it has laid out with: what it needs may have come while another waited.
  load(): Promise<boolean>;
  // The names of the fonts there are, each written in itself, for a menu of them: one file, and none of the fonts is loaded for it.
  // Empty where there are none.
  names?(): Promise<DrawnNames>;
}

type Read = (path: string) => Promise<Uint8Array<ArrayBuffer>>;

// From the address of the directory, or from whatever reads the files in it.
export async function webFonts(from: string | URL | Read, options: WebFontsOptions = {}): Promise<WebFonts> {
  const read = typeof from === 'function' ? from : reader(from), pack: FontPack = json(await read('index.json'));
  return new Loader(pack, read, options);
}

function reader(address: string | URL): Read {
  const base = new URL(String(address).replace(/\/?$/, '/'), globalThis.location?.href);
  return async (path) => {
    // All files but the index stay as they are, so that the browser may keep them.
    const response = await fetch(new URL(path, base), path === INDEX ? { cache: 'no-cache' } : {});
    if (!response.ok) throw new Error(`${path}: ${response.status} ${response.statusText}`);
    return new Uint8Array(await response.arrayBuffer());
  };
}
const INDEX = 'index.json', textOf = (data: Uint8Array): string => new TextDecoder().decode(data), json = (data: Uint8Array) => JSON.parse(textOf(data));

const PATIENCE = 30_000;                   // milliseconds until something that did not come is asked for again

class Loader implements WebFonts {
  fonts: FileFonts;
  hyphenate: Hyphenate;
  private readonly pack: FontPack;
  private readonly read: Read;
  private readonly options: WebFontsOptions;
  private readonly faces: readonly Face[];
  private readonly lists = new Map<string, readonly CharacterSet[]>();
  private readonly divide: Hyphenate;
  private readonly patterns = new Map<string, HyphenationPatterns | undefined>(); // those asked for, by file
  private readonly failed = new Map<string, number>();     // when, by path
  private readonly coming = new Map<string, Promise<boolean>>();
  private extras = countExtras();          // when `fonts` was made
  private drawn: Promise<DrawnNames> | undefined;

  constructor(pack: FontPack, read: Read, options: WebFontsOptions) {
    this.pack = pack;
    this.read = read;
    this.options = options;
    const sets = readSets(pack), proportions = proportionsIn(pack);
    this.faces = Object.entries(pack.families).flatMap(([family, styles]) => Object.entries(styles).map(([style, [cover, measures, widths]]) =>
      new Face({ pack, sets, proportions, lists: this.lists }, family, style as FaceStyle, [cover, measures || styles.r![1], widths])));
    this.fonts = fileFonts(this.faces, options);
    this.divide = this.hyphenate = hyphenation(Object.fromEntries(Object.entries(pack.hyphens ?? {}).map(([language, file]) => [language, () => {
      if (!this.patterns.has(file)) this.patterns.set(file, undefined);
      return this.patterns.get(file);
    }])));
  }

  get isWaiting(): boolean { return this.faces.some((face) => face.listsWanted().length > 0 || face.wanted().length > 0); }

  async load(): Promise<boolean> {
    const lists = new Set(this.faces.flatMap((face) => face.listsWanted()));
    await Promise.all([...lists].map((name) => this.get(slicesFile(this.pack, name), (data) => {
      this.lists.set(name, readSlices(json(data), entryOf(this.pack.slices, name)!));
    })));
    const [fonts, words] = await Promise.all([
      Promise.all(this.faces.flatMap((face) => face.wanted()).map((part) => this.get(part.path, async (data) => {
        // Layout and painting must switch together. While FontFace.load is
        // pending, another view or a resize can ask whether it may paint.
        const font = readFonts(data)[0];
        await this.register({ ...part, font }, data);
        part.font = font;
      }))),
      Promise.all([...this.patterns].filter(([, patterns]) => !patterns).map(([file]) => this.get(hyphensFile(this.pack, file), (data) => {
        this.patterns.set(file, { patterns: textOf(data) });
      }))),
      Promise.all(missingExtras().map((name) => this.once(`extra ${name}`, () => loadExtra(name)))),
    ]);
    const extras = countExtras(), hasMore = fonts.includes(true) || extras > this.extras; // another loader may have brought them
    if (hasMore) [this.fonts, this.extras] = [fileFonts(this.faces, this.options), extras];
    if (words.includes(true)) this.hyphenate = (word, language) => this.divide(word, language);
    return hasMore || words.includes(true);
  }

  names(): Promise<DrawnNames> {
    return (this.drawn ??= !this.pack.names ? Promise.resolve({}) : this.read(namesFile(this.pack)).then(json, () => {
      this.drawn = undefined;              // asked for again when the menu is opened again
      return {};
    }));
  }

  // Whether it has come. What is on its way is not asked for twice.
  private get(path: string, use: (data: Uint8Array<ArrayBuffer>) => void | Promise<void>): Promise<boolean> {
    return this.once(path, () => this.read(path).then(use));
  }
  private once(path: string, load: () => Promise<void>): Promise<boolean> {
    if (Date.now() - (this.failed.get(path) ?? -Infinity) < PATIENCE) return Promise.resolve(false);
    let coming = this.coming.get(path);
    if (!coming) {
      coming = load().then(() => true, (error: unknown) => {
        this.failed.set(path, Date.now());
        console.warn('Fonts or patterns for hyphens did not load; it goes on without them.', error);
        return false;
      }).finally(() => { this.coming.delete(path); });
      this.coming.set(path, coming);
    }
    return coming;
  }

  // With what it really has, or the browser would put š together from s and its accent where we take it from another font.
  private async register({ face: { families: [family], weight, italic }, font }: Part, data: Uint8Array<ArrayBuffer>): Promise<void> {
    const set = this.options.faces ?? facesHere(), codes = Array.from(font?.characters() ?? [], ([code]) => code);
    if (set && codes.length) await addFace(set, family!, data, { weight: String(weight), style: italic ? 'italic' : 'normal', unicodeRange: unicodeRange(codes) });
  }
}

// ---- what there is of a font ----

interface Shared {
  readonly pack: FontPack;
  readonly sets: readonly CharacterSet[];
  readonly proportions: ReadonlyMap<string, number>;
  readonly lists: ReadonlyMap<string, readonly CharacterSet[]>;
}

// One file of a font.
interface Part {
  readonly face: Face;
  readonly path: string;
  readonly characters: CharacterSet;
  readonly sketch: Sketch;
  font?: FontFile | undefined;
}

// Fonts that have the letters of one of Office as close as that one.
const MADE_AFTER: Readonly<Record<string, string>> = { Carlito: 'calibri', 'Liberation Sans': 'arial', 'Liberation Serif': 'times new roman' };

class Face implements FaceSource {
  readonly families: readonly [string];
  readonly weight: number;
  readonly italic: boolean;
  private readonly shared: Shared;
  private readonly packed: PackedFace;
  private readonly style: FaceStyle;
  private readonly parts: Part[];
  private readonly sliced: { readonly name: string; readonly sketch: Sketch; parts?: ReadonlyMap<string, Part> } | undefined;

  constructor(shared: Shared, family: string, style: FaceStyle, packed: PackedFace) {
    this.families = [family];
    this.weight = style === 'b' || style === 'z' ? 700 : 400;
    this.italic = style === 'i' || style === 'z';
    this.shared = shared;
    this.packed = packed;
    this.style = style;
    const cover = Object.entries(shared.pack.covers[packed[0]]!), cut = cover.find(([name]) => Object.hasOwn(shared.pack.slices, name));
    this.parts = cover.filter((piece) => piece !== cut).map(([name, set]) => this.partOf(name, shared.sets[set]!));
    this.sliced = cut && { name: cut[0], sketch: this.sketchOf(shared.sets[cut[1]]!) };
  }

  private sketchOf(characters: CharacterSet): Sketch {
    const like = entryOf(MADE_AFTER, this.families[0]);
    return new Sketch(this.packed, characters, this.shared.proportions, like ? kerningOf({ family: like, bold: this.weight > 400, italic: this.italic }) : undefined);
  }
  private partOf(name: string, characters: CharacterSet, slice?: number): Part {
    return { face: this, path: fileOf(this.shared.pack, this.families[0], this.style, name, slice), characters, sketch: this.sketchOf(characters) };
  }

  // The first, or one that has all of its characters and more.
  load(): FaceFile {
    const [first] = this.parts, there = this.parts.find(({ font, characters }) => font && characters.includes(first!.characters));
    return there?.font ?? first?.sketch ?? this.sliced!.sketch;
  }

  part(text: string): FaceFile | undefined { return this.having(text, hasWhole) ?? this.having(text, hasAll); }

  private having(text: string, hasIt: typeof hasAll): FaceFile | undefined {
    // One that is part of a file that is there would have come with it: its set only says that it might have these.
    const isKnown = ({ characters }: Part): boolean => this.parts.some(({ font, characters: all }) => font && all.includes(characters));
    const having = this.parts.filter((part) => hasIt(part.font ?? part.sketch, text) && (part.font || !isKnown(part))), part = having.find(({ font }) => font) ?? having[0];
    if (part) return part.font ?? part.sketch;
    if (!this.sliced || !hasIt(this.sliced.sketch, text)) return undefined;
    const slices = this.slices();
    if (!slices) return this.sliced.sketch;
    const slice = slices.get(String.fromCodePoint(text.codePointAt(0)!));
    return slice && hasIt(slice.font ?? slice.sketch, text) ? slice.font ?? slice.sketch : undefined;
  }

  // By character, once it is known in which each is.
  private slices(): ReadonlyMap<string, Part> | undefined {
    const { name, parts } = this.sliced!, list = this.shared.lists.get(name);
    if (parts || !list) return parts;
    return (this.sliced!.parts = new Map(list.flatMap((characters, i) => {
      const part = this.partOf(name, characters, i);
      return [...characters].map((code) => [String.fromCodePoint(code), part] as const);
    })));
  }

  listsWanted(): string[] { return this.sliced?.sketch.wanted.size && !this.slices() ? [this.sliced.name] : []; }

  // Of files that include each other the largest is enough.
  wanted(): Part[] {
    const slices = this.sliced && this.slices(), asked = this.parts.filter(({ sketch, font }) => font || sketch.wanted.size);
    if (slices) for (const char of this.sliced!.sketch.wanted) slices.get(char)?.sketch.needed(char);
    return [...asked.filter((part) => !part.font && !asked.some((other) => other !== part && other.characters.includes(part.characters))),
      ...new Set([...slices?.values() ?? []].filter(({ sketch, font }) => !font && sketch.wanted.size))];
  }
}

// ---- before it is there ----

// How wide letters are in most fonts, in parts of the average.
function proportionsIn({ families }: FontPack): ReadonlyMap<string, number> {
  for (const { r } of Object.values(families)) {
    if (typeof r?.[2] !== 'string') continue;
    const widths = readWidths(r[2], 1);
    if (widths.size) return new Map(Array.from(widths, ([char, width]) => [char, width / averageOf(widths)]));
  }
  return new Map();
}
const LETTERS = 'abcdefghijklmnopqrstuvwxyz';
const averageOf = (widths: ReadonlyMap<string, number>): number => Array.from(LETTERS).reduce((sum, char) => sum + (widths.get(char) ?? 0), 0) / LETTERS.length;

// Stands for a font file by what the index says. Its glyphs are the characters, and nothing can be drawn with them.
class Sketch implements FaceFile {
  readonly kind = 'truetype';
  readonly names = { family: '', typographicFamily: '', style: '', full: '', postscript: 'Font' };
  readonly glyphCount = 0;
  readonly measures: Measures;
  readonly wanted = new Set<string>();     // characters that are to be drawn with it
  private readonly characters: CharacterSet;
  private readonly widths: ReadonlyMap<string, number>;
  private readonly average: number;
  private readonly proportions: ReadonlyMap<string, number>;
  private readonly closer: Closer | undefined;

  constructor([, measures, widths]: PackedFace, characters: CharacterSet, proportions: ReadonlyMap<string, number>, closer?: Closer) {
    this.closer = closer;
    this.measures = readMeasures(measures);
    this.characters = characters;
    this.widths = typeof widths === 'string' ? readWidths(widths, 1) : NO_WIDTHS;
    this.average = typeof widths === 'string' ? averageOf(this.widths) : widths;
    this.proportions = proportions;
  }

  glyph(code: number): number { return this.characters.has(code) || code === 0xa0 ? code : 0; }

  readonly advance = (glyph: number): number => {
    const char = baseLetter(String.fromCodePoint(glyph)), known = this.widths.get(char);
    if (known !== undefined) return known;
    if (/^\p{M}$/u.test(char)) return 0;
    return isSquare(char) ? this.measures.unitsPerEm : this.average * (this.proportions.get(char) ?? 1.1);
  };

  shape(text: string, options?: { readonly rtl?: boolean; readonly features?: readonly string[] }): Glyph[] {
    this.needed(text);
    const closer = options?.features?.includes('-kern') ? undefined : this.closer;
    let cluster = 0;
    const glyphs = Array.from(text, (char): Glyph => {
      const code = char.codePointAt(0)!, next = cluster + char.length;
      const between = closer && next < text.length ? closer(char + String.fromCodePoint(text.codePointAt(next)!)) * this.measures.unitsPerEm : 0;
      const glyph = { glyph: code, code, advance: this.advance(code) - between, x: 0, y: 0, cluster };
      cluster = next;
      return glyph;
    });
    return options?.rtl ? glyphs.reverse() : glyphs;
  }

  needed(text: string): void {
    for (const char of text) this.wanted.add(char);
    if (hasSyllables(text)) extra('syllables');  // along with the font, which will need it
  }

  outline(): [] { return []; }
  subset(): never { throw new Error('This font has not been loaded yet'); }
  table(): undefined { return undefined; }
}
const NO_WIDTHS: ReadonlyMap<string, number> = new Map();

function readMeasures(text: string): Measures {
  const [unitsPerEm, ascent, descent, lineGap, acrossAscent, acrossDescent, acrossLineGap, underlinePosition, underlineThickness, strikePosition, xHeight, capHeight,
    eastAsian] = text.split(' ').map(Number) as Numbers;
  return { unitsPerEm, ascent, descent, lineGap, across: { ascent: acrossAscent, descent: acrossDescent, lineGap: acrossLineGap }, eastAsian: eastAsian === 1,
    underlinePosition, underlineThickness, strikePosition, xHeight, capHeight, ...UNKNOWN };
}
type Numbers = [number, number, number, number, number, number, number, number, number, number, number, number, number];
const UNKNOWN = { bounds: [0, 0, 0, 0], averageWidth: 0, weight: 400, stretch: 5, bold: false, italic: false, italicAngle: 0, monospace: false, familyClass: 0,
  panose: [], embeddable: true } as const;
