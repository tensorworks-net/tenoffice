// `Fonts` that measures with a canvas, and so with the fonts the browser has: the computer's and those the page loaded.
// Works in a window, in a worker (OffscreenCanvas), and in Node with a canvas package. The canvas is set up as the
// painter sets it up, so that what is drawn is as wide as what was measured.
import { entryOf } from '../entries.ts';
import type { Font } from '../paint/scene.ts';
import { cssName } from './css.ts';
import type { DocumentFonts, EmbeddedFace } from './document-fonts.ts';
import type { FontFile } from './font-file.ts';
import type { FontMetrics, Fonts } from './fonts.ts';
import { acrossOf, EAST_ASIAN_GAP, heightsOf, MAY_JOIN, scaled } from './file-fonts.ts';
import { KnownWidths, type WordWidths } from './known-widths.ts';
import { provide } from './extras.ts';
import { OFFICE_DATA_MORE } from './office-data-more.ts';
import { OFFICE_PAIRS_MORE } from './office-pairs-more.ts';
import { slideKerning } from './slide-kerning.ts';
import { averageOfOffice, officeFont, type OfficeFont } from './office-fonts.ts';
import { hasLetters, partialTahoma, widthWith } from './letterings.ts';
import { type Letters, lettersOf } from './office-letters.ts';
import { FontError, openFonts } from './sfnt.ts';
import { canonicalName, Substitutes, type SubstituteOptions } from './substitutes.ts';
import { type Measures, readCharacterMap, readMeasures } from './tables.ts';

type Context = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

export interface CanvasFontsOptions extends SubstituteOptions {
  readonly likeOffice?: boolean;           // as for fileFonts
  // Families the page has loaded and has the files of, for what a canvas does not tell: the gap between lines, the place
  // of underlines.
  readonly files?: Iterable<FontFile>;
  // Whether there is a family. Found out by measuring if not given.
  isThere?(family: string): boolean;
}

const SIZE = 1000;           // large, so that nothing is rounded to pixels
const GENERIC = ['monospace', 'serif', 'sans-serif'] as const;
const PROBE = 'mmmmmmmmmmlliWÅgß&0123';
// Fonts without Latin letters, which mostly say in their name what they have. Trying every script with every family would
// have the browser look for fonts for all of them, which takes long.
const PROBES: readonly (readonly [RegExp, string])[] = [
  [/thai/i, 'กษไ'], [/lao/i, 'ກຂ'], [/khmer/i, 'កខ'], [/myanmar/i, 'ကခ'], [/arab|naskh|nasta|kufi|urdu|quran/i, 'ابج'],
  [/hebrew/i, 'אבש'], [/syriac/i, 'ܐܒ'], [/devanagari/i, 'कखघ'], [/bengali|bangla/i, 'কখ'], [/gurmukhi/i, 'ਕਖ'],
  [/gujarati/i, 'કખ'], [/oriya|odia/i, 'କଖ'], [/tamil/i, 'கஙச'], [/telugu/i, 'కఖ'], [/kannada/i, 'ಕಖ'], [/malayalam/i, 'കഖ'],
  [/sinhala/i, 'කඛ'], [/tibetan/i, 'ཀཁ'], [/georgian/i, 'აბ'], [/armenian/i, 'աբ'], [/ethiopic/i, 'አቡ'],
  [/symbol|ding|emoji|icon|awesome|marlett|math|music/i, '\uf041\uf04a\uf0b7☎✈♠∑😀𝄞'],
];
// The room between lines of the usual fonts of Linux that have any, in which most documents of LibreOffice are written.
const GAPS: Readonly<Record<string, number>> = { 'liberation sans': 0.0327, arimo: 0.0327, 'liberation serif': 0.0425, tinos: 0.0425, opensymbol: 0.15, 'stix two text': 0.25 };
const NO_LIGATURES = '0.0001px';
// Firefox and WebKit join some letters all the same. Those that a font may join, and a sample to ask whether it joins any.
const PAIRS = /[fFtTcsgjQ](?=([a-zA-Z]))/g, SAMPLE = 'ffifflfjftttti', APART = ['-kern', '-liga', '-clig'], NEARLY = 0.5;
// A hyphen where no line ends, which few fonts have: WebKit takes it from another one.
const FIRM_HYPHEN = /\u2011/g;
// families for whom nothing else says so
const EAST_ASIAN = /CJK|hiragino|pingfang|songti|heiti|kaiti|source han|\b(SC|TC|JP|KR|HK)$|[\u3040-\u30ff\u4e00-\u9fff\uac00-\ud7a3]/i;

// The context is for this alone: one of a canvas that nobody draws on. A browser has one without being given it.
export function canvasFonts(context: Context = new OffscreenCanvas(1, 1).getContext('2d')!, options: CanvasFontsOptions = {}): Fonts {
  provide({ office: OFFICE_DATA_MORE, pairs: OFFICE_PAIRS_MORE, slideKerning });
  const files = new Map<string, FontFile[]>();
  for (const file of options.files ?? []) for (const name of new Set([...file.families, file.names.typographicFamily]))
    files.set(name.toLowerCase(), [...(files.get(name.toLowerCase()) ?? []), file]);

  let current = '';
  const setFont = (css: string): void => { if (css !== current) context.font = current = css; };
  const measured = (css: string, text: string): number => { setFont(css); return context.measureText(text).width; };

  // A family is there if naming it before a generic one makes a difference, to any of them: it may be one of them itself.
  const generic = new Map<string, readonly number[]>();
  const differs = (family: string, probe: string): boolean => {
    let without = generic.get(probe);
    if (!without) generic.set(probe, (without = GENERIC.map((name) => measured(`${SIZE}px ${name}`, probe))));
    return GENERIC.some((name, i) => measured(`${SIZE}px ${cssName(family)}, ${name}`, probe) !== without[i]);
  };
  const isThere = options.isThere?.bind(options) ?? ((family: string): boolean => {
    setMode([], false);                                      // the widths have to be of the same kind
    return differs(family, PROBE) || PROBES.some(([names, probe]) => names.test(family) && differs(family, probe));
  });
  const spaced = 'letterSpacing' in context;
  let mode = '';
  const setMode = (features: readonly string[], rtl: boolean): void => {
    const next = `${rtl}${features.join()}`;
    if (next === mode) return;
    mode = next;
    context.direction = rtl ? 'rtl' : 'ltr';
    if (!spaced) return;
    context.letterSpacing = features.includes('-liga') ? NO_LIGATURES : '0px';
    context.fontKerning = features.includes('-kern') ? 'none' : 'normal';
    context.fontVariantCaps = features.includes('smcp')
      ? (features.includes('c2sc') ? 'all-small-caps' : 'small-caps')
      : 'normal';
    context.textRendering = 'geometricPrecision';
  };

  type Heights = Pick<OfficeFont, 'heights' | 'eastAsian' | 'across'>;
  interface Face {
    readonly css: string;
    readonly office: ReturnType<typeof officeFont>;
    readonly slideOffice: ReturnType<typeof officeFont>;
    readonly letters: Letters | undefined;
    ratio: number | undefined;
    joined: Map<string, number> | false | undefined; // by how much the pairs that it joins are narrower
    readonly words: WordWidths;
    measures: Heights | undefined;
  }
  const measure = (face: Face, text: string, features: readonly string[], rtl: boolean, steps?: number): number => {
    const own = features.includes('smcp') ? undefined : (steps ? face.slideOffice : face.office)?.width(text, features, steps);
    if (own !== undefined) return own;
    if (face.letters && hasLetters(text)) return widthWith(face.letters, text, (part) => measure({ ...face, letters: undefined }, part, features, rtl, steps));
    if (face.ratio === undefined) {
      setMode([], false);
      face.ratio = face.office?.average
        ? (face.office.average * 26 * SIZE) / measured(face.css, 'abcdefghijklmnopqrstuvwxyz')
        : 1;
    }
    setMode(features, rtl);
    const width = measured(face.css, text) + (features.includes('-liga') ? lostIn(face, text) : 0);
    return (width * face.ratio) / SIZE;
  };

  // How much narrower a text is because letters were joined in it that should not be.
  const lostIn = (face: Face, text: string): number => {
    if (face.joined === false || !MAY_JOIN.test(text)) return 0;
    setMode(APART, false);
    const lostBy = (letters: string): number => {
      const lost = [...letters].reduce((sum, letter) => sum + measured(face.css, letter), 0) - measured(face.css, letters);
      return Math.abs(lost) > NEARLY ? lost : 0;
    };
    if (face.joined === undefined) face.joined = lostBy(SAMPLE) ? new Map() : false;
    if (!face.joined) return 0;
    let sum = 0;
    for (const [first, next] of text.matchAll(PAIRS)) {
      const pair = first + next!;
      if (!face.joined.has(pair)) face.joined.set(pair, lostBy(pair));
      sum += face.joined.get(pair)!;
    }
    return sum;
  };

  // What a canvas knows of a font: how high it is, not how far apart its lines are, which for most is the same.
  const measuresOf = (font: Font, face: Face, resolved: string, file: Pick<FontFile, 'measures'> | undefined): Heights => {
    if (face.office) return face.office;
    if (file) return { heights: heightsOf(file), eastAsian: file.measures.eastAsian, across: acrossOf(file) };
    const known = officeFont({ ...font, family: canonicalName(resolved) });
    if (known) return known;
    setMode([], false);
    setFont(face.css);
    const x = context.measureText('x'), capital = context.measureText('H');
    const ascent = x.fontBoundingBoxAscent / SIZE || 0.9, descent = x.fontBoundingBoxDescent / SIZE || 0.22,
      xHeight = x.actualBoundingBoxAscent / SIZE || 0.5;
    return { heights: [ascent, descent, entryOf(GAPS, resolved.toLowerCase()) ?? 0, 0.11, 0.05, xHeight / 2, xHeight, capital.actualBoundingBoxAscent / SIZE || 0.7],
      eastAsian: EAST_ASIAN.test(resolved) };
  };

  interface Shared {
    readonly names: Substitutes; faceOf(font: Font): Face; fileOf(font: Font): Pick<FontFile, 'measures'> | undefined,
  }

  // The fonts for every document, or, sharing what those have measured, for one with fonts of its own.
  const make = (shared?: Shared, own?: DocumentFonts): Fonts => {
    const brought = own && broughtBy(own);
    const isLoaded = (family: string): boolean => {
      setMode([], false);
      return differs(family, brought?.(family)?.probe ?? '');
    };
    const names = new Substitutes(own ? isLoaded : (family) => files.has(family.toLowerCase()) || isThere(family), options,
      shared?.names, own);
    const { resolve } = names;

    const faces = new Map<string, Face>();
    const faceOf = (font: Font): Face => {
      const { family, bold, italic } = font, key = `${bold ? 1 : 0}${italic ? 1 : 0}${family}`;
      if (shared && !names.isOwn(family)) return shared.faceOf(font);
      let face = faces.get(key);
      if (!face) {
        const css = `${italic ? 'italic ' : ''}${bold ? 'bold ' : ''}${SIZE}px ${cssName(resolve(family))}, sans-serif`;
        const measured = !names.isItself(family) && options.likeOffice !== false ? { ...font, family: names.measuredAs(family) } : undefined;
        const office = measured && officeFont(measured);
        const script = office ? measured : options.likeOffice !== false && partialTahoma(family, listed(font)) ? font : undefined;
        const slideOffice = office ?? (script && !names.isOwn(family) ? officeFont(script) : undefined);
        const letters = script && lettersOf(script, names.kindOf(family) === 'serif');
        faces.set(key, (face = { css, office, slideOffice, letters, ratio: undefined, joined: undefined, words: new Map(), measures: undefined }));
      }
      return face;
    };

    const listed = ({ family, bold = false, italic = false }: Font): FontFile | undefined => {
      const all = files.get(resolve(family).toLowerCase());
      return all?.find(({ measures }) => measures.bold === bold && measures.italic === italic) ?? all?.[0];
    };
    const fileOf = (font: Font): Pick<FontFile, 'measures'> | undefined => {
      const faces = brought?.(resolve(font.family))?.faces;
      return faces?.find(({ bold, italic }) => bold === (font.bold ?? false) && italic === (font.italic ?? false)) ?? faces?.[0]
        ?? listed(font);
    };

    const known = new KnownWidths((font) => faceOf(font).words, (text, font, { features = [], rtl = false, advanceSteps }) => measure(faceOf(font), text.replace(FIRM_HYPHEN, '-'), features, rtl, advanceSteps));
    const ofDocuments = new WeakMap<DocumentFonts, Fonts>();
    const fonts: Fonts = {
      resolve,
      file: listed,
      knows: (font) => names.isItself(font.family) || faceOf(font).office !== undefined,
      width: (text, font, options) => known.width(text, font, options),
      written(text, font, { features = [] } = {}) {
        const face = faceOf(font), plain = text.replace(FIRM_HYPHEN, '-');
        if (!features.includes('-liga') || !lostIn(face, plain)) return plain;
        return plain.replace(PAIRS, (first, next: string) => (face.joined && face.joined.get(first + next) ? `${first}\u200c` : first));
      },
      metrics(font: Font, text?: string): FontMetrics {
        const face = faceOf(font);
        face.measures ??= measuresOf(font, face, resolve(font.family), fileOf(font));
        const borrowed = text ? face.office?.borrowedLine?.(text) : undefined;
        const asian = borrowed?.eastAsian ?? face.measures.eastAsian;
        return scaled(face.measures.heights, font.size, asian ? EAST_ASIAN_GAP : 0, borrowed?.heights ?? face.measures.across);
      },
      averageWidth(font) {
        const measures = fileOf(font)?.measures, width = averageOfOffice({ ...font, family: names.measuredAs(font.family) }) ?? (measures && measures.averageWidth / measures.unitsPerEm);
        return width && width * font.size;
      },
      ink(text, font) {
        setMode([], false);
        setFont(faceOf(font).css);
        const { actualBoundingBoxAscent: above = 0, actualBoundingBoxDescent: below = 0 } = context.measureText(text);
        return { above: (above * font.size) / SIZE, below: (below * font.size) / SIZE };
      },
      with(document: DocumentFonts): Fonts {
        if (shared) return forAll.with!(document);
        let made = ofDocuments.get(document);
        if (!made) ofDocuments.set(document, (made = make({ names, faceOf, fileOf }, document)));
        return made;
      },
    };
    return fonts;
  };
  const forAll = make();
  return forAll;
}

interface Brought {
  readonly probe: string;                  // some of its characters: a part of a font may lack all others
  readonly faces: readonly { readonly bold: boolean; readonly italic: boolean; readonly measures: Measures }[];
}

// What a canvas does not tell of the fonts in a document's file, by the names they are to be loaded under.
function broughtBy({ embedded }: DocumentFonts): (family: string) => Brought | undefined {
  const faces = new Map([...embedded.values()].map((each) => [each[0]!.family, each])), known = new Map<string, Brought | undefined>();
  return (family) => {
    const own = faces.get(family);
    if (own && !known.has(family)) known.set(family, readBrought(own));
    return known.get(family);
  };
}

function readBrought(faces: readonly EmbeddedFace[]): Brought | undefined {
  try {
    const fonts = faces.map(({ data, weight, style }) =>
      ({ sfnt: openFonts(data)[0]!, bold: weight === 'bold', italic: style === 'italic' }));
    let probe = '';
    for (const [code, glyph] of readCharacterMap(fonts[0]!.sfnt).characters()) {
      if (glyph && code > 0x20) probe += String.fromCodePoint(code);
      if (probe.length > 20) break;
    }
    return { probe, faces: fonts.map(({ sfnt, ...rest }) => ({ ...rest, measures: readMeasures(sfnt, true) })) };
  } catch (error) {
    if (error instanceof FontError || error instanceof RangeError) return undefined; // damaged: as if it were not there
    throw error;
  }
}
