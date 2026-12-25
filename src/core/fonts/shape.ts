// From characters to glyphs in their places, by the rules in the font: what HarfBuzz does for browsers. Covers what
// office documents ask for: features, kerning, marks, joined scripts, and the scripts of India and around it in syllables.
import { mirrored } from '../text/unicode/bidi.ts';
import { JOINED_FORMS, joinedForms } from './arabic.ts';
import type { Positioning } from './gpos.ts';
import { shapeIndic, splitMatra, SYLLABLE_FORMS } from './indic.ts';
import type { Substitution } from './gsub.ts';
import { shapeKhmer, shapeMyanmar, splitKhmer } from './khmer-myanmar.ts';
import type { FeatureLookups, GlyphClasses, LookupTable, ShapedGlyph } from './lookups.ts';
import { MARK } from './lookups.ts';
import { shapeUniversal, splitVowel } from './universal.ts';
import { languageTag, scriptRuns, type Script } from './scripts.ts';

// A glyph where it is to be drawn, in the units of the font. `x` and `y` move it from where the pen is, `advance` moves
// the pen. The list is from left to right, whichever way the text runs.
export interface Glyph {
  readonly glyph: number;
  readonly advance: number;
  readonly x: number;
  readonly y: number;
  readonly cluster: number;                // where the character it comes from is in the text
  readonly code: number;
}

export interface ShapeOptions {
  readonly rtl?: boolean;
  readonly features?: readonly string[];
  readonly language?: string;
}

// What shaping needs of a font.
export interface Shapeable {
  glyph(code: number): number;
  variation(code: number, selector: number): number | undefined;
  advance(glyph: number): number;
  kerning(): ((left: number, right: number) => number) | undefined;
  readonly classes: GlyphClasses;
  readonly substitution: { readonly table: LookupTable; readonly applier: Substitution } | undefined;
  readonly positioning: { readonly table: LookupTable; readonly applier: Positioning } | undefined;
}

// Features that are applied together. What that means for a font is remembered by these very lists.
const SUBSTITUTIONS = ['ccmp', 'locl', 'rlig', 'rclt', 'calt', 'clig', 'liga'], POSITIONS = ['abvm', 'blwm', 'curs', 'dist', 'kern', 'mark', 'mkmk'];
const FIRST = ['ccmp', 'locl'], REQUIRED = ['rlig'], AFTER_JOINING = ['rclt', 'calt', 'clig', 'liga'], AFTER_SYLLABLES = ['rlig', 'rclt', 'calt', 'clig'];
const FORMS = [['isol'], ['fina'], ['medi'], ['init']];

// Characters that are not seen but may change what is around them.
export const isIgnorable = (code: number): boolean =>
  code === 0xad || code === 0x34f || code === 0x61c || (code >= 0x17b4 && code <= 0x17b5) || (code >= 0x180b && code <= 0x180f)
    || (code >= 0x200b && code <= 0x200f)
  || (code >= 0x202a && code <= 0x202e) || (code >= 0x2060 && code <= 0x206f) || (code >= 0xfe00 && code <= 0xfe0f)
    || code === 0xfeff || (code >= 0xe0000 && code <= 0xe0fff);

export function shape(font: Shapeable, text: string, options: ShapeOptions = {}): Glyph[] {
  const runs = scriptRuns(text).map(({ start, end, script }) => shapeRun(font, text.slice(start, end), start, script, options));
  if (runs.length === 1) return runs[0]!;
  return (options.rtl ? runs.reverse() : runs).flat();
}

function shapeRun(font: Shapeable, text: string, start: number, script: Script,
  { rtl = false, features = [], language }: ShapeOptions): Glyph[] {
  const glyphs = toGlyphs(font, text, start, script, rtl);
  if (script.tags[0] === 'arab' || script.tags[0] === 'hebr') orderMarks(glyphs);
  const wanted = (names: readonly string[]): readonly string[] => (features.length ? withFeatures(names, features) : names);

  const { substitution, positioning } = font, tag = languageTag(language);
  if (substitution) {
    const { table, applier } = substitution, found = table.featuresFor(script.tags, tag);
    applier.start(glyphs);
    const stage = (names: readonly string[], required = false): void =>
      applyStage(found, names, required, (index, feature) => applier.apply(index, glyphs, feature));
    if (script.rules === 'arabic') {
      const forms = joinedForms(glyphs.map(({ code }) => code));
      glyphs.forEach((glyph, i) => { glyph.features = forms[i]; });
      stage(FIRST, true);
      for (const form of FORMS) stage(form);
      stage(REQUIRED);
      stage(wanted(AFTER_JOINING));
    } else if (script.rules && script.rules !== 'thai') {
      stage(FIRST, true);
      const asked = new Map<string, boolean>();
      const shapers = { indic: shapeIndic, khmer: shapeKhmer, myanmar: shapeMyanmar, universal: shapeUniversal };
      const shaped = shapers[script.rules](glyphs, {
        apply: (names, some) => applyStage(found, names, false, (index, feature) => applier.apply(index, some, feature)),
        would: (feature, some) => {
          const key = `${feature} ${some.map(({ glyph }) => glyph).join()}`;
          let would = asked.get(key);
          if (would === undefined) {
            const copy = some.map((glyph): ShapedGlyph => ({ ...glyph, ligature: 0, component: 0 }));
            for (const index of found.features.get(feature) ?? []) applier.apply(index, copy);
            asked.set(key, (would = copy.length < some.length));
          }
          return would;
        },
      }, script.tags[0]!);
      glyphs.splice(0, glyphs.length, ...shaped);
      stage(wanted(AFTER_SYLLABLES));
    } else stage(wanted(SUBSTITUTIONS), true);
  }

  // they are not to come between letters that kern
  for (let i = glyphs.length - 1; i >= 0; i--) if (isIgnorable(glyphs[i]!.code)) glyphs.splice(i, 1);
  for (const glyph of glyphs) glyph.advance = font.advance(glyph.glyph);
  const { classes } = font, isMark = ({ glyph, code }: ShapedGlyph): boolean =>
    (classes.known ? classes.classOf(glyph) === MARK : code >= 0x300 && /\p{Mn}/u.test(String.fromCodePoint(code)));
  // The font may move letters after a sign closer by making the sign less than nothing wide, in some scripts.
  const isEarly = script.rules === 'universal' || script.rules === 'myanmar';
  if (isEarly) stand(glyphs, isMark);
  let kerned = features.includes('-kern');
  if (positioning) {
    const { table, applier } = positioning, found = table.featuresFor(script.tags, tag);
    kerned ||= found.features.has('kern');
    applier.rtl = rtl;
    applier.start(glyphs);
    applyStage(found, wanted(POSITIONS), true, (index) => applier.apply(index, glyphs));
  }
  const pairs = kerned ? undefined : font.kerning();
  if (pairs) kern(glyphs, pairs, isMark);
  if (!KEEP_WIDTHS.has(script.rules) && !isEarly) stand(glyphs, isMark);
  return place(glyphs, rtl);
}

// Those that go without saying, with those that were asked for, and without those that are not wanted ('-liga').
function withFeatures(names: readonly string[], features: readonly string[]): readonly string[] {
  let known = chosen.get(features);                          // mostly the very list of the word before
  if (!known) chosen.set(features, (known = new Map()));
  let found = known.get(names);
  if (!found) {
    const key = `${names.join()} ${features.join()}`;
    found = lists.get(key) ?? [...names, ...features.filter((name) => !name.startsWith('-') && !names.includes(name))].filter((name) => !features.includes(`-${name}`));
    if (lists.size > 1000) lists.clear();
    lists.set(key, found);
    known.set(names, found);
  }
  return found;
}
const chosen = new WeakMap<readonly string[], Map<readonly string[], readonly string[]>>(), lists = new Map<string, readonly string[]>();

function stand(glyphs: readonly ShapedGlyph[], isMark: (glyph: ShapedGlyph) => boolean): void {
  for (const glyph of glyphs) if (isMark(glyph)) glyph.advance = 0;
}

// Scripts whose signs may take room though the font calls them marks.
const KEEP_WIDTHS: ReadonlySet<string | undefined> = new Set(['indic', 'khmer']);

// Features that only the glyphs which have them set take.
const FOR_SOME: ReadonlySet<string> = new Set([...JOINED_FORMS, ...SYLLABLE_FORMS]);

type Stage = readonly (readonly [lookup: number, feature: string | undefined])[];
const stages = new WeakMap<FeatureLookups, WeakMap<readonly string[], Stage>>();

function applyStage(found: FeatureLookups, names: readonly string[], withRequired: boolean,
  apply: (index: number, feature: string | undefined) => void): void {
  let known = stages.get(found);
  if (!known) stages.set(found, (known = new WeakMap()));
  let stage = known.get(names);
  if (!stage) known.set(names, (stage = stageOf(found, names, withRequired)));
  for (const [index, feature] of stage) apply(index, feature);
}

// The lookups of some features, each once, in the order the font has them in.
function stageOf({ required, features }: FeatureLookups, names: readonly string[], withRequired: boolean): Stage {
  const lookups = new Map<number, string | undefined>();
  for (const name of names) for (const index of features.get(name) ?? []) if (!lookups.has(index))
    lookups.set(index, FOR_SOME.has(name) ? name : undefined);
  if (withRequired) for (const index of required) lookups.set(index, undefined);
  return [...lookups].sort((a, b) => a[0] - b[0]);
}

// ---- characters ----

const isMarkCode = (code: number): boolean => {
  if (code < 0x300) return false;
  let is = marks.get(code);
  if (is === undefined) marks.set(code, (is = /\p{M}/u.test(String.fromCodePoint(code))));
  return is;
};
const marks = new Map<number, boolean>();
// Whether a character may become one with the one before it: a mark, or a vowel or an end of a Korean syllable.
const mayCompose = (code: number): boolean => code >= 0x300 && ((code >= 0x1161 && code < 0x11c3) || isMarkCode(code));

function toGlyphs(font: Shapeable, text: string, start: number, { rules }: Script, rtl: boolean): ShapedGlyph[] {
  const glyphs: ShapedGlyph[] = [];
  const add = (code: number, cluster: number, glyph = font.glyph(code)): void => {
    glyphs.push({ glyph, code, cluster, features: undefined, ligature: 0, component: 0, parts: 1, advance: 0, x: 0, y: 0,
      attached: 0, hangs: 0 });
  };
  for (let i = 0; i < text.length; i++) {
    let code = text.codePointAt(i)!;
    const cluster = start + i;
    if (code > 0xffff) i++;
    if (code < 0x300 && !(text.charCodeAt(i + 1) >= 0x300) && (code < 0xc0 || font.glyph(code))) {  // by far the most
      if (rtl) { const mirror = mirrored(code); if (mirror !== code && font.glyph(mirror)) code = mirror; }
      add(code, cluster);
      continue;
    }
    const last = glyphs.at(-1);
    if (code >= 0xfe00 && last) {
      const special = (code <= 0xfe0f || code >= 0xe0100) && font.variation(last.code, code);
      if (special) { last.glyph = special; continue; }
    }
    const split = rules === 'indic' ? splitMatra(code) : rules === 'khmer' ? splitKhmer(code) : rules === 'universal' ? splitVowel(code) : undefined;
    if (split?.every((part) => font.glyph(part))) { for (const part of split) add(part, cluster); continue; }
    // one glyph for a letter and its accent, if there is
    if (last && mayCompose(code) && !isIgnorable(code) && !(rules === 'indic' && isMarkCode(last.code))) {
      const composed = String.fromCodePoint(last.code, code).normalize('NFC'), whole = composed.codePointAt(0)!;
      if (composed.length === (whole > 0xffff ? 2 : 1) && font.glyph(whole)) {
        const { cluster: first } = glyphs.pop()!;
        add(whole, first);
        continue;
      }
    }
    if (rtl) { const mirror = mirrored(code); if (mirror !== code && font.glyph(mirror)) code = mirror; }
    if (rules === 'thai' && (code === 0xe33 || code === 0xeb3)) { // the vowel AM: its circle goes below the tone mark
      let at = glyphs.length;
      while (at > 0 && /[\u0e34-\u0e37\u0e47-\u0e4e\u0eb4-\u0eb7\u0ec8-\u0ecd]/.test(String.fromCodePoint(glyphs[at - 1]!.code)))
        at--;
      add(code + 0x1a, cluster);
      glyphs.splice(at, 0, glyphs.pop()!);
      add(code - 1, cluster);
      continue;
    }
    const glyph = font.glyph(code), parts = glyph ? undefined : [...String.fromCodePoint(code).normalize('NFD')];
    if (parts && parts.length > 1 && parts.every((part) => font.glyph(part.codePointAt(0)!))) for (const part of parts)
      add(part.codePointAt(0)!, cluster);
    else add(code, cluster, glyph);
  }
  return glyphs;
}

// Marks on one letter may be typed in any order. Fonts expect them as here: in Hebrew the dots that make another letter
// of it and then the vowels, in Arabic the doubling first.
const MARK_ORDER: readonly (readonly [first: number, last: number, rank: number])[] = [
  [0x5c1, 0x5c2, 1], [0x5bc, 0x5bc, 2], [0x5bf, 0x5bf, 3], [0x5b0, 0x5bb, 4], [0x5c7, 0x5c7, 4], [0x5bd, 0x5bd, 5],
  [0x591, 0x5af, 6],
  [0x654, 0x655, 1], [0x651, 0x651, 2], [0x64b, 0x650, 3], [0x652, 0x652, 4], [0x670, 0x670, 5], [0x610, 0x61a, 6],
  [0x6d6, 0x6dc, 6], [0x6df, 0x6e4, 6], [0x6e7, 0x6e8, 6], [0x6ea, 0x6ed, 6],
];
const orderOf = (code: number): number => (!isMarkCode(code) ? 0 : MARK_ORDER.find(([first, last]) => code >= first && code <= last)?.[2] ?? 0);

function orderMarks(glyphs: ShapedGlyph[]): void {
  for (let i = 1; i < glyphs.length; i++) {
    const glyph = glyphs[i]!, order = orderOf(glyph.code);
    let at = i;
    while (order && at > 0 && orderOf(glyphs[at - 1]!.code) > order) at--;
    if (at < i) { glyphs.splice(i, 1); glyphs.splice(at, 0, glyph); }
  }
}

// ---- places ----

function kern(glyphs: readonly ShapedGlyph[], pairs: (left: number, right: number) => number,
  isMark: (glyph: ShapedGlyph) => boolean): void {
  let previous: ShapedGlyph | undefined;
  for (const glyph of glyphs) {
    if (isMark(glyph)) continue;
    if (previous) previous.advance += pairs(previous.glyph, glyph.glyph);
    previous = glyph;
  }
}

// From the order of the text to that on the page, and marks from their letters to the pen.
function place(glyphs: readonly ShapedGlyph[], rtl: boolean): Glyph[] {
  const count = glyphs.length, pens = new Array<number>(count);
  let pen = 0;
  for (let k = 0; k < count; k++) {
    const i = rtl ? count - 1 - k : k;
    pens[i] = pen;
    pen += glyphs[i]!.advance;
  }
  // Chains of letters of which each is at the height of the next, or of the one before.
  for (let i = count - 1; i >= 0; i--) if (glyphs[i]!.hangs > 0) glyphs[i]!.y += glyphs[i + glyphs[i]!.hangs]?.y ?? 0;
  for (let i = 0; i < count; i++) if (glyphs[i]!.hangs < 0) glyphs[i]!.y += glyphs[i + glyphs[i]!.hangs]?.y ?? 0;
  for (let i = 0; i < count; i++) {
    const glyph = glyphs[i]!, base = glyph.attached ? glyphs[i + glyph.attached] : undefined;
    if (!base) continue;
    glyph.x += base.x + pens[i + glyph.attached]! - pens[i]!;
    glyph.y += base.y;
  }
  const placed: Glyph[] = [];
  for (let k = 0; k < count; k++) {
    const { glyph, advance, x, y, cluster, code } = glyphs[rtl ? count - 1 - k : k]!;
    placed.push({ glyph, advance, x, y, cluster, code });
  }
  return placed;
}
