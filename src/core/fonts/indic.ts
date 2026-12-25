// Shaping the scripts of India and Sri Lanka. A syllable is typed in the order it is spoken, and shown with parts of it
// before, above and below its main consonant: the letters are put in the order they are seen in, the font makes the
// forms, and then some move again. This follows the rules Microsoft has published for these scripts, which their fonts
// are made for ("Developing OpenType Fonts for Devanagari Script" and its siblings).
import { entryOf } from '../entries.ts';
import type { ShapedGlyph } from './lookups.ts';

// Applies features to a syllable, one after another. Of `MASKED` only letters that have them take part.
export type ApplyFeatures = (names: readonly string[], glyphs: ShapedGlyph[]) => void;

export interface SyllableShaper {
  readonly apply: ApplyFeatures;
  // Whether a feature would do something to these glyphs on their own.
  would(feature: string, glyphs: readonly ShapedGlyph[]): boolean;
}

export const SYLLABLE_FORMS: ReadonlySet<string> = new Set(['rphf', 'pref', 'blwf', 'abvf', 'half', 'pstf', 'cfar', 'init']);

// Where a letter goes, in the order in which they are seen.
const REPH = 1, PRE_MATRA = 2, PRE = 3, BASE = 4, AFTER_MAIN = 5, BEFORE_SUB = 7, BELOW = 8, AFTER_SUB = 9, BEFORE_POST = 10,
  POST = 11, AFTER_POST = 12, SIGNS = 13;

interface Rules {
  readonly ra: number;
  readonly left: readonly number[];        // vowel signs that go before
  readonly right: number;                  // where signs to the right, above and below go
  readonly top: number;
  readonly bottom: number;
  readonly tops?: readonly number[];
  readonly bottoms?: readonly number[];
  readonly reph: number;
  readonly rephMode?: 'explicit' | 'letter' | 'none';
  readonly belowOnlyAfter?: true;          // forms below the base are made only of what comes after it
  readonly leftStays?: true;               // signs that go before do so before the whole cluster
}

const RULES: Readonly<Record<string, Rules>> = {
  dev2: { ra: 0x930, left: [0x93f, 0x94e], right: AFTER_SUB, top: AFTER_SUB, bottom: AFTER_SUB, reph: BEFORE_POST },
  bng2: { ra: 0x9b0, left: [0x9bf, 0x9c7, 0x9c8], right: AFTER_POST, top: AFTER_SUB, bottom: AFTER_SUB,
    bottoms: [0x9c1, 0x9c2, 0x9c3, 0x9c4, 0x9e2, 0x9e3], reph: AFTER_SUB },
  gur2: { ra: 0xa30, left: [0xa3f], right: AFTER_POST, top: AFTER_POST, bottom: AFTER_POST, reph: BEFORE_SUB },
  gjr2: { ra: 0xab0, left: [0xabf], right: AFTER_POST, top: AFTER_SUB, bottom: AFTER_POST, tops: [0xac5, 0xac7, 0xac8],
    reph: BEFORE_POST },
  ory2: { ra: 0xb30, left: [0xb47], right: AFTER_POST, top: AFTER_MAIN, bottom: AFTER_SUB, tops: [0xb3f, 0xb56],
    bottoms: [0xb41, 0xb42, 0xb43, 0xb44, 0xb62, 0xb63], reph: AFTER_MAIN },
  tml2: { ra: 0xbb0, left: [0xbc6, 0xbc7, 0xbc8], right: AFTER_POST, top: AFTER_SUB, bottom: AFTER_POST, tops: [0xbc0],
    reph: AFTER_POST, leftStays: true },
  tel2: { ra: 0xc30, left: [], right: AFTER_SUB, top: BEFORE_SUB, bottom: BEFORE_SUB,
    tops: [0xc3e, 0xc3f, 0xc40, 0xc41, 0xc42, 0xc46, 0xc47, 0xc48, 0xc4a, 0xc4b, 0xc4c, 0xc55, 0xc56, 0xc62, 0xc63],
    reph: AFTER_POST, rephMode: 'explicit', belowOnlyAfter: true },
  knd2: { ra: 0xcb0, left: [], right: AFTER_SUB, top: BEFORE_SUB, bottom: BEFORE_SUB,
    tops: [0xcbe, 0xcbf, 0xcc0, 0xcc1, 0xcc2, 0xcc6, 0xccc, 0xce2, 0xce3], reph: AFTER_POST, belowOnlyAfter: true },
  mlm2: { ra: 0xd30, left: [0xd46, 0xd47, 0xd48], right: AFTER_POST, top: AFTER_SUB, bottom: AFTER_POST, reph: AFTER_MAIN,
    rephMode: 'letter', leftStays: true },
  sinh: { ra: 0xdbb, left: [0xdd9, 0xdda, 0xddb], right: AFTER_SUB, top: AFTER_SUB, bottom: AFTER_SUB, reph: AFTER_POST,
    rephMode: 'explicit' },
};

// ---- kinds of letters ----

// The blocks of the scripts of India are laid out alike, as their common standard ISCII was. A letter for each kind:
// Consonant, Vowel, Nukta, Halant, Matra (vowel sign), Sign, Accent, joiners J and Z, F a reph of its own, X anything else.
const ALIKE = [[0x00, 0x03, 'S'], [0x04, 0x14, 'V'], [0x15, 0x39, 'C'], [0x3c, 0x3c, 'N'], [0x3d, 0x3d, 'X'], [0x3a, 0x4c, 'M'],
  [0x4d, 0x4d, 'H'], [0x4e, 0x4f, 'M'], [0x51, 0x54, 'A'], [0x55, 0x57, 'M'], [0x58, 0x5f, 'C'], [0x60, 0x61, 'V'],
  [0x62, 0x63, 'M']] as const;
const SINHALA = [[0x01, 0x03, 'S'], [0x05, 0x16, 'V'], [0x1a, 0x46, 'C'], [0x4a, 0x4a, 'H'], [0x4f, 0x5f, 'M'],
  [0x72, 0x73, 'M']] as const;
const SPECIAL = new Map<number, string>([
  [0x200c, 'Z'], [0x200d, 'J'], [0xa0, 'C'], [0x25cc, 'C'], [0x2d, 'C'], [0x2013, 'C'], [0xd7, 'C'], [0x9ce, 'C'], [0x9f0, 'C'],
  [0x9f1, 'C'], [0x9fc, 'C'], [0x9fe, 'S'], [0xa70, 'S'], [0xa71, 'S'], [0xa72, 'C'], [0xa73, 'C'], [0xa75, 'M'],
  [0xb71, 'C'], [0xd4e, 'F'], [0xd54, 'C'], [0xd55, 'C'], [0xd56, 'C'], [0xd57, 'M'], [0xd7a, 'C'], [0xd7b, 'C'], [0xd7c, 'C'],
  [0xd7d, 'C'], [0xd7e, 'C'], [0xd7f, 'C'], [0x978, 'C'], [0x979, 'C'], [0x97a, 'C'], [0x97b, 'C'], [0x97c, 'C'], [0x97e, 'C'],
  [0x97f, 'C'],
  [0x972, 'V'], [0x973, 'V'], [0x974, 'V'], [0x975, 'V'], [0x976, 'V'], [0x977, 'V'], [0xcde, 'C'], [0xcf1, 'X'], [0xcf2, 'X'],
  [0xafa, 'A'], [0xafb, 'A'], [0xafc, 'A'], [0xafd, 'N'], [0xafe, 'N'], [0xaff, 'N'],
]);

function kindOf(code: number): string {
  const special = SPECIAL.get(code);
  if (special) return special;
  if (code < 0x900 || code > 0xdff) return 'X';
  const at = code & 0x7f;
  for (const [first, last, kind] of code >= 0xd80 ? SINHALA : ALIKE) if (at >= first && at <= last) return kind;
  return 'X';
}

const TAIL = '(?:[ZJ]?H(?:JN?)?CJ?N?)*(?:HZ|[ZJ]?HJ?N?|(?:[ZJ]*MN?H?)*)(?:[ZJ]?SS?Z?)?A*';
const SYLLABLE = new RegExp(`F?CJ?N?${TAIL}|(?:CH)?VN?(?:J|${TAIL})|[^CV]${TAIL}`, 'y');

// Vowel signs of two or three parts, on several sides of the letter. (What Unicode divides them into; two differ.)
const PARTS = new Map<number, readonly number[]>([[0xdda, [0xdd9, 0xdca]], [0xc48, [0xc46, 0xc56]]]);
export function splitMatra(code: number): readonly number[] | undefined {
  if (code < 0x9cb || code > 0xdde || kindOf(code) !== 'M') return undefined;
  const parts = PARTS.get(code) ?? Array.from(String.fromCodePoint(code).normalize('NFD'), (char) => char.codePointAt(0)!);
  return parts.length > 1 ? parts : undefined;
}

// ---- a run of text ----

interface Letter { readonly glyph: ShapedGlyph; kind: string; place: number; formed?: boolean } // `formed`: of several, by the font

export function shapeIndic(glyphs: readonly ShapedGlyph[], shaper: SyllableShaper, tag: string): ShapedGlyph[] {
  const rules = entryOf(RULES, tag) ?? RULES.dev2!, kinds = glyphs.map(({ code }) => kindOf(code)).join(''), result: ShapedGlyph[] = [];
  for (let start = 0; start < glyphs.length; ) {
    SYLLABLE.lastIndex = start;
    const length = Math.max(1, SYLLABLE.exec(kinds)?.[0].length ?? 1);
    const letters = glyphs.slice(start, start + length)
      .map((glyph, i): Letter => ({ glyph, kind: kinds[start + i]!, place: SIGNS }));
    result.push(...(/[CV]/.test(kinds.slice(start, start + length))
      ? new Syllable(letters, rules, shaper).run(start === 0 || kinds[start - 1] === 'X') : letters.map(({ glyph }) => glyph)));
    start += length;
  }
  return result;
}

const BASIC = [['nukt'], ['akhn'], ['rphf'], ['rkrf'], ['pref'], ['blwf'], ['abvf'], ['half'], ['pstf'], ['vatu'], ['cjct']], // one after the other
  FINAL = ['init', 'pres', 'abvs', 'blws', 'psts', 'haln'];
const isJoiner = (letter: Letter | undefined): boolean => letter?.kind === 'J' || letter?.kind === 'Z';
const isLetter = (letter: Letter | undefined): boolean => letter?.kind === 'C' || letter?.kind === 'V';

class Syllable {
  private letters: Letter[];
  private readonly rules: Rules;
  private readonly shaper: SyllableShaper;
  private base = 0;
  private readonly masks = new Map<ShapedGlyph, Set<string>>();

  constructor(letters: Letter[], rules: Rules, shaper: SyllableShaper) {
    this.letters = letters;
    this.rules = rules;
    this.shaper = shaper;
  }

  run(startsWord: boolean): ShapedGlyph[] {
    const reph = this.findBase();
    this.order(reph);
    this.chooseForms(reph);
    for (const { glyph } of this.letters) glyph.features = this.masks.get(glyph);
    for (const names of BASIC) this.apply(names);
    this.orderAgain();
    const [first] = this.letters;
    if (first?.place === PRE_MATRA && startsWord) first.glyph.features = new Set(['init']);
    this.apply(FINAL);
    return this.letters.map(({ glyph }) => glyph);
  }

  // The font may join and divide glyphs; what we know of them stays with those that are left.
  private apply(names: readonly string[]): void {
    const glyphs = this.letters.map(({ glyph }) => glyph), known = new Map(this.letters.map((letter) => [letter.glyph, letter]));
    this.shaper.apply(names, glyphs);
    const left = new Set(glyphs);
    this.letters.forEach((letter, i) => {
      const next = this.letters[i + 1];
      if (next && left.has(letter.glyph) && !left.has(next.glyph)) letter.formed = true;
    });
    let last = this.letters[0]!;
    this.letters = glyphs.map((glyph) => { const letter = known.get(glyph) ?? { ...last, glyph }; last = letter; return letter; });
  }

  // The main consonant is the last that has no form below or after another. Says how many letters make a reph, the Ra that
  // goes on top of what follows it.
  private findBase(): number {
    const { letters, rules, shaper } = this, [first, second, third] = letters, end = letters.length;
    const virama = letters.find(({ kind }) => kind === 'H');
    for (const letter of letters) {
      if (!isLetter(letter)) continue;
      letter.place = BASE;
      if (letter.kind !== 'C' || !virama) continue;
      const joined = [virama.glyph, letter.glyph], turned = [letter.glyph, virama.glyph];
      const has = (feature: string): boolean => shaper.would(feature, joined) || shaper.would(feature, turned);
      if (has('blwf') || has('vatu')) letter.place = BELOW;
      else if (has('pstf') || has('pref')) letter.place = POST;
    }
    let reph = 0;
    if (rules.rephMode === 'letter') reph = first?.kind === 'F' ? 1 : 0;
    else if (rules.rephMode !== 'none' && end >= 3 && first!.glyph.code === rules.ra && second!.kind === 'H'
      && (rules.rephMode === 'explicit' ? third!.kind === 'J' : !isJoiner(third))) {
      reph = shaper.would('rphf', [first!.glyph, second!.glyph])
        || (rules.rephMode === 'explicit' && shaper.would('rphf', [first!.glyph, second!.glyph, third!.glyph])) ? 2 : 0;
    }
    let limit = reph;
    while (reph && isJoiner(letters[limit])) limit++;
    let below = false;
    this.base = reph ? 0 : end;
    for (let i = end - 1; i >= limit; i--) {
      const { kind, place } = letters[i]!;
      if (isLetter(letters[i])) {
        this.base = i;
        if (place !== BELOW && (place !== POST || below)) break;
        below ||= place === BELOW;
      } else if (i > 0 && kind === 'J' && letters[i - 1]!.kind === 'H') break;
    }
    if (reph && this.base === 0 && limit <= 2) reph = 0;     // Ra and halant alone
    return reph;
  }

  private placeOfMatra(code: number): number {
    const { left, tops, bottoms, right, top, bottom } = this.rules;
    return left.includes(code) ? PRE_MATRA : tops?.includes(code) ? top : bottoms?.includes(code) ? bottom : right;
  }

  private order(reph: number): void {
    const { letters, base } = this, end = letters.length;
    for (const letter of letters) if (letter.kind === 'M') letter.place = this.placeOfMatra(letter.glyph.code);
    for (let i = 0; i < base; i++) letters[i]!.place = Math.min(PRE, letters[i]!.place);
    if (base < end) letters[base]!.place = BASE;
    if (reph) letters[0]!.place = REPH;
    let last = 0;
    for (const [i, letter] of letters.entries()) {            // what belongs to a letter moves along with it
      if (/[NHJZ]/.test(letter.kind)) {
        letter.place = last;
        if (letter.kind === 'H' && last === PRE_MATRA)
          letter.place = letters.slice(0, i).findLast(({ place }) => place !== PRE_MATRA)?.place ?? last;
      } else if (letter.place !== SIGNS) last = letter.place;
    }
    for (let i = base + 1, from = base; i < end; i++) {       // and before a consonant after the main one, its halant
      if (isLetter(letters[i])) {
        for (let j = from + 1; j < i; j++) if (letters[j]!.place < SIGNS) letters[j]!.place = letters[i]!.place;
        from = i;
      } else if (letters[i]!.kind === 'M') from = i;
    }
    const main = letters[base];
    this.letters = letters.toSorted((a, b) => a.place - b.place);
    this.base = main ? this.letters.indexOf(main) : end;
  }

  private chooseForms(reph: number): void {
    const { letters, base, rules, shaper } = this;
    const add = (letter: Letter, ...names: string[]): void => {
      this.masks.set(letter.glyph, new Set([...(this.masks.get(letter.glyph) ?? []), ...names]));
    };
    for (const [i, letter] of letters.entries()) {
      if (reph && letter.place === REPH) add(letter, 'rphf');
      if (i < base) add(letter, 'half', ...(rules.belowOnlyAfter ? [] : ['blwf']));
      else if (i > base) add(letter, 'blwf', 'abvf', 'pstf');
    }
    for (let i = base + 1; i + 1 < letters.length; i++) {
      if (shaper.would('pref', [letters[i]!.glyph, letters[i + 1]!.glyph])) {
        add(letters[i]!, 'pref');
        add(letters[i + 1]!, 'pref');
        break;
      }
    }
    for (const [i, { kind }] of letters.entries()) {          // a non-joiner forbids half forms
      if (kind === 'Z') for (let j = i - 1; j >= 0; j--) {
        this.masks.get(letters[j]!.glyph)?.delete('half');
        if (isLetter(letters[j])) break;
      }
    }
  }

  private move(from: number, to: number): void {
    const [letter] = this.letters.splice(from, 1);
    this.letters.splice(to, 0, letter!);
    if (from < this.base && to >= this.base) this.base--;
    else if (from > this.base && to <= this.base) this.base++;
  }

  private orderAgain(): void {
    const { rules } = this, { letters } = this, end = letters.length;
    const isHalant = (letter: Letter | undefined): boolean => letter?.kind === 'H' && !letter.formed;
    let base = letters.findIndex(({ place }) => place >= BASE);
    if (base < 0) base = end;
    const pref = letters.findIndex((letter, i) => i > base && this.masks.get(letter.glyph)?.has('pref'));
    if (pref >= 0 && !letters[pref]!.formed) {             // the form was not made, so this is the main consonant
      base = pref;
      while (base < end && isHalant(letters[base])) base++;
      if (base < end) letters[base]!.place = BASE;
    } else if (base < end && base > 0 && letters[base]!.place > BASE) base--;
    if (base === end && base > 0 && letters[base - 1]!.kind === 'J') base--;
    if (base < end) while (base > 0 && (letters[base]!.kind === 'N' || isHalant(letters[base]))) base--;
    this.base = base;

    // Vowel signs that go before stand after half forms that did not come about.
    if (end > 1 && base > 0) {
      let to = base === end ? base - 2 : base - 1;
      if (!rules.leftStays) {
        for (;;) {
          while (to > 0 && letters[to]!.kind !== 'M' && !isHalant(letters[to])) to--;
          if (to > 0 && isHalant(letters[to]) && letters[to]!.place !== PRE_MATRA) {
            if (letters[to + 1]?.kind === 'J') { to--; continue; }
            if (letters[to + 1]?.kind === 'Z') to++;
          } else to = 0;
          break;
        }
      }
      if (to > 0 && letters[to]!.place !== PRE_MATRA) for (let i = to; i > 0; i--) if (letters[i - 1]!.place === PRE_MATRA)
        this.move(i - 1, to--);
    }

    const [first] = letters;
    if (end > 1 && first!.place === REPH && (first!.kind === 'F') !== (first!.formed ?? false))
      this.move(0, this.placeOfReph(isHalant));

    if (pref >= 0) {
      const at = letters.findIndex((letter, i) => i > this.base && this.masks.get(letter.glyph)?.has('pref') && letter.formed);
      if (at >= 0) {
        let to = this.base;
        if (!rules.leftStays) while (to > 0 && letters[to - 1]!.kind !== 'M' && !isHalant(letters[to - 1])) to--;
        if (to > 0 && isHalant(letters[to - 1]) && isJoiner(letters[to])) to++;
        this.move(at, to);
      }
    }
  }

  private placeOfReph(isHalant: (letter: Letter | undefined) => boolean): number {
    const { letters, base, rules: { reph } } = this, end = letters.length;
    let to = 1;
    while (to < base && !isHalant(letters[to])) to++;
    if (to < base) return to + 1 < base && isJoiner(letters[to + 1]) ? to + 1 : to;
    if (reph !== AFTER_POST) {
      const passes: (place: number) => boolean = reph === AFTER_MAIN ? (place) => place <= AFTER_MAIN : reph === BEFORE_SUB
        ? (place) => place < BEFORE_SUB : (place) => place !== POST && place !== AFTER_POST && place !== SIGNS;
      if (reph === AFTER_MAIN || reph === AFTER_SUB) {
        to = base;
        while (to + 1 < end && passes(letters[to + 1]!.place)) to++;
        if (to < end) return to;
      }
    }
    to = end - 1;
    while (to > 0 && letters[to]!.place === SIGNS) to--;
    if (isHalant(letters[to]) && letters.slice(base + 1, to).some(({ kind }) => kind === 'M')) to--;
    return to;
  }
}
