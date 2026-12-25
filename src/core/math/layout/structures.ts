// The structures of a formula as boxes: fractions, roots, brackets, accents, frames… Scripts and limits are in scripts.ts,
// matrices in tables.ts. The distances are the font's (constants.ts); where Word and TeX differ it is done as in Word.
import { mathForm } from '../../fonts/math.ts';
import type { PathCommand, PathItem } from '../../paint/scene.ts';
import { classOf } from '../characters.ts';
import { isHiddenPart, partsOf, type Accent, type Bar, type BorderBox, type Box as BoxStructure, type Delimiter, type Fraction, type MathFunction, type Phantom,
  type Radical, type RowPath, type Structure } from '../model.ts';
import { assemble, at, bar, type Box, type Part } from './box.ts';
import { accentBox, growUp, letterBox, rootSign } from './glyphs.ts';
import { argumentSize, constant, controlLook, cramped, inScript, levelled, sizeOf, type Setting } from './setting.ts';
import { atomsOf, edgeClasses, join, layRow, type Atom } from './row.ts';
import { layGroup, layLimit, layNary, layPreScript, layScript } from './scripts.ts';
import { layArray, layMatrix } from './tables.ts';

// A structure, and what it is to what is next to it.
export type Built = Omit<Atom, 'start' | 'end'>;
export type Lay<S extends Structure> = (structure: S, setting: Setting, path: RowPath) => Built;

const LAYS: { readonly [T in Structure['type']]: Lay<Extract<Structure, { type: T }>> } = {
  fraction: layFraction, radical: layRadical, delimiter: layDelimiter, accent: layAccent, bar: layBar, box: layBox, borderBox: layBorderBox,
  function: layFunction, phantom: layPhantom,
  script: layScript, preScript: layPreScript, nary: layNary, limit: layLimit, group: layGroup, matrix: layMatrix, array: layArray,
};
export const layStructure = <S extends Structure>(structure: S, setting: Setting, path: RowPath): Built =>
  (LAYS[structure.type] as Lay<Structure>)(structure, setting, path);

// The box of a part, by its number.
export const part = (structure: Structure, index: number, setting: Setting, path: RowPath): Box =>
  layRow(partsOf(structure)[index] ?? [], setting, [...path, index]);

export const ordinary = (box: Box): Built => ({ box, left: 'ordinary', right: 'ordinary' });

// A box moved so that its middle is on the axis, where the bars of fractions are.
export const onAxis = (box: Box, setting: Setting): number => (box.ascent - box.descent) / 2 - constant(setting, 'axisHeight');

// ---- fractions ----

function layFraction(fraction: Fraction, setting: Setting, path: RowPath): Built {
  const { env, level, display } = setting, { look } = controlLook(fraction, setting), { kind = 'bar' } = fraction;
  if (kind === 'linear') {
    const slash = letterBox(env.face, ['/'], sizeOf(setting), level, look).box;
    const [top, bottom] = [part(fraction, 0, setting, path), part(fraction, 1, setting, path)];
    return ordinary(assemble([at(top), at(slash, top.width), at(bottom, top.width + slash.width)]));
  }
  // In a line of its own only what is in a script is smaller. Elsewhere the parts of a fraction are.
  const whole = display || (env.display && !env.settings.smallFractions) || (env.display && level > 0);
  const inner = whole ? { ...setting, display: false } : inScript(setting);
  const top = part(fraction, 0, inner, path), bottom = part(fraction, 1, cramped(inner), path);
  const axis = constant(setting, 'axisHeight');
  if (kind === 'skewed') return ordinary(skewed(top, bottom, axis, setting, look));

  const width = Math.max(top.width, bottom.width), places = (up: number, down: number): Part[] =>
    [at(top, (width - top.width) / 2, -up), at(bottom, (width - bottom.width) / 2, down)];
  if (kind === 'noBar') {
    let up = constant(setting, display ? 'stackTopDisplayStyleShiftUp' : 'stackTopShiftUp');
    let down = constant(setting, display ? 'stackBottomDisplayStyleShiftDown' : 'stackBottomShiftDown');
    const lacking = constant(setting, display ? 'stackDisplayStyleGapMin' : 'stackGapMin') - (up - top.descent + down - bottom.ascent);
    if (lacking > 0) {
      up += lacking / 2;
      down += lacking / 2;
    }
    return { box: assemble(places(up, down)), left: 'inner', right: 'inner' };
  }
  const thickness = constant(setting, 'fractionRuleThickness');
  const up = Math.max(constant(setting, display ? 'fractionNumeratorDisplayStyleShiftUp' : 'fractionNumeratorShiftUp'),
    axis + thickness / 2 + constant(setting, display ? 'fractionNumDisplayStyleGapMin' : 'fractionNumeratorGapMin') + top.descent);
  const down = Math.max(constant(setting, display ? 'fractionDenominatorDisplayStyleShiftDown' : 'fractionDenominatorShiftDown'),
    bottom.ascent + constant(setting, display ? 'fractionDenomDisplayStyleGapMin' : 'fractionDenominatorGapMin') + thickness / 2 - axis);
  return { box: assemble([...places(up, down), at(bar(width, thickness, look.fill), 0, thickness / 2 - axis)]), left: 'inner', right: 'inner' };
}

// Side by side with a slash between, one a little higher than the other.
function skewed(top: Box, bottom: Box, axis: number, setting: Setting, look: Parameters<typeof letterBox>[4]): Box {
  const gap = constant(setting, 'skewedFractionHorizontalGap') * 0.6, apart = constant(setting, 'skewedFractionVerticalGap') / 2;
  const up = axis + apart + top.descent, down = bottom.ascent + apart - axis;
  const slash = growUp(setting.env.face, '⁄', sizeOf(setting), 0.8 * (up + top.ascent + down + bottom.descent), look);
  const middle = top.width + gap / 2;
  return assemble([at(top, 0, -up), at(slash, Math.max(0, middle - slash.width / 2), onAxis(slash, setting)), at(bottom, top.width + gap, down)]);
}

// ---- roots ----

function layRadical(radical: Radical, setting: Setting, path: RowPath): Built {
  const { look } = controlLook(radical, setting), { face } = setting.env, size = sizeOf(setting);
  const base = part(radical, 1, cramped(setting), path), thickness = constant(setting, 'radicalRuleThickness');
  // Word has the bar no lower over an x than over a t.
  const height = Math.max(base.ascent, 1.3 * constant(setting, 'accentBaseHeight')), least = constant(setting, 'radicalVerticalGap');
  const wanted = setting.display ? constant(setting, 'radicalDisplayStyleVerticalGap') : least;
  const sign = rootSign(face, size, height + base.descent + wanted + thickness, thickness, look);
  // What the sign is too high goes above and below in equal parts.
  const tall = sign.ascent + sign.descent, gap = Math.max(least, (tall - thickness - height - base.descent + least) / 2), top = height + gap + thickness;
  const extra = constant(setting, 'radicalExtraAscender');

  let x = 0;
  const parts: Part[] = [];
  if (!isHiddenPart(radical, 0)) {
    const degree = part(radical, 0, levelled(setting, 2), path);
    const before = constant(setting, 'radicalKernBeforeDegree'), after = constant(setting, 'radicalKernAfterDegree');
    x = Math.max(0, before + degree.width + after);
    const raise = tall - top - face.constants.radicalDegreeBottomRaise * tall; // of its foot, below the baseline
    parts.push(at(degree, x - after - degree.width, raise - degree.descent));
  }
  parts.push(at(sign, x, sign.ascent - top), at(base, x + sign.width), at(bar(base.width, thickness, look.fill), x + sign.width, thickness - top));
  const whole = assemble(parts);
  return ordinary({ ...whole, ascent: Math.max(whole.ascent, top + extra) });
}

// ---- brackets ----

// Brackets are not quite as high as what is in them; so much of it at least.
const COVERED = 0.85;

function layDelimiter(delimiter: Delimiter, setting: Setting, path: RowPath): Built {
  const { open = '(', close = ')', separator = '|', grow = true, shape = 'centered' } = delimiter;
  const { look, setting: own } = controlLook(delimiter, setting), { face } = setting.env, size = sizeOf(own), axis = constant(setting, 'axisHeight');
  const parts = delimiter.parts.map((_, i) => part(delimiter, i, setting, path));
  const ascent = Math.max(0, ...parts.map((box) => box.ascent)), descent = Math.max(0, ...parts.map((box) => box.descent));
  const match = grow && shape === 'match';
  const height = !grow ? 0 : match ? ascent + descent : 2 * COVERED * Math.max(ascent - axis, descent + axis);
  const sign = (character: string): Part | undefined => {
    if (!character) return undefined;
    const box = growUp(face, character, size, height, look);
    return at(box, 0, match ? descent - box.descent + (box.ascent + box.descent - height) / 2 : onAxis(box, setting));
  };

  const [begins, between, ends] = [sign(open), sign(separator), sign(close)], placed: Part[] = [];
  let x = 0;
  const put = (piece: Part | undefined): void => {
    if (!piece) return;
    placed.push({ ...piece, x });
    x += piece.box.width;
  };
  put(begins);
  parts.forEach((box, i) => {
    if (i) put(between);
    put(at(box));
  });
  put(ends);
  return { box: assemble(placed, { width: x }), left: open ? 'open' : 'ordinary', right: close ? 'close' : 'ordinary' };
}

// ---- functions, accents and bars ----

function layFunction(structure: MathFunction, setting: Setting, path: RowPath): Built {
  const name = part(structure, 0, setting, path), [, base = []] = partsOf(structure), own = argumentSize(base, setting), inner = [...path, 1];
  const atoms = atomsOf(base, own, inner), { left, right = 'ordinary' } = edgeClasses(atoms), box = join(atoms, own, inner);
  // f (x) has no room before its bracket, but sin x has.
  const gap = name.width && left !== 'open' ? (3 / 18) * sizeOf(setting) : 0;
  return { box: assemble([at(name), at(box, name.width + gap)]), left: name.width ? 'operator' : left ?? 'ordinary', right };
}

const UNDER = /^[\u0316-\u0319\u031c-\u0320\u0323-\u0326\u0329-\u0333\u0339-\u033c\u0347-\u0349\u034d\u034e\u20e8\u20ec-\u20ef]$/; // marks that go below

function layAccent(accent: Accent, setting: Setting, path: RowPath): Built {
  const { look } = controlLook(accent, setting), { env: { face } } = setting, size = sizeOf(setting), { mark = '\u0302' } = accent;
  const row = partsOf(accent)[0]!, under = UNDER.test(mark), [only] = row, isLetter = row.length === 1 && only?.type === 'run' && Array.from(only.text).length === 1;
  const inner: Setting = { ...cramped(argumentSize(row, setting)), ...(isLetter && !under && { dotless: true }) }, atoms = atomsOf(row, inner, [...path, 0]), base = join(atoms, inner, [...path, 0]);
  if (!mark) return { box: base, left: 'ordinary', right: 'ordinary' };
  const high = base.ascent > constant(setting, 'flattenedAccentBaseHeight');
  const flat = (glyph: number): number => (high && !under && face.file ? mathForm(face.file, glyph, 'flac') : glyph);
  const { box, middle } = accentBox(face, mark, size, base.width, flat, look);

  // Over the middle of a letter as the font sees it, or of all there is.
  const [atom] = atoms, letter = atoms.length === 1 && atom?.sign ? face.glyph(atom.sign) : undefined, attachment = letter === undefined ? undefined : face.math?.accentAttachment(letter);
  const over = attachment !== undefined && !under ? attachment * size : base.width / 2;
  const y = under ? base.descent : -Math.max(0, base.ascent - constant(setting, 'accentBaseHeight'));
  const x = over - middle, left = Math.max(0, -x - size * 0.1); // it may hang over the letter a little
  return ordinary(assemble([at(base, left), at(box, left + x, y)], { width: left + Math.max(base.width, x + box.width - size * 0.1) }));
}

function layBar({ position = 'bottom', ...structure }: Bar, setting: Setting, path: RowPath): Built {
  const { look } = controlLook(structure, setting), over = position === 'top', base = part(structure, 0, over ? cramped(setting) : setting, path);
  const [gap, thickness, extra] = over ? [constant(setting, 'overbarVerticalGap'), constant(setting, 'overbarRuleThickness'), constant(setting, 'overbarExtraAscender')]
    : [constant(setting, 'underbarVerticalGap'), constant(setting, 'underbarRuleThickness'), constant(setting, 'underbarExtraDescender')];
  const whole = assemble([at(base), at(bar(base.width, thickness, look.fill), 0, over ? -base.ascent - gap : base.descent + gap + thickness)]);
  return ordinary({ ...whole, ...(over ? { ascent: whole.ascent + extra } : { descent: whole.descent + extra }) });
}

// ---- boxes ----

function layBox(structure: BoxStructure, setting: Setting, path: RowPath): Built {
  const row = structure.base, own = argumentSize(row, setting), inner = [...path, 0], atoms = atomsOf(row, own, inner), box = join(atoms, own, inner);
  const { operator, differential, align, break: breaks } = structure;
  return {
    box, ...(operator ? { left: 'binary', right: 'binary', emulates: true } : differential ? { left: 'operator', right: 'ordinary' } : edgeClasses(atoms)),
    ...(align && { align }), ...(breaks !== undefined && { break: breaks }),
  };
}

function layBorderBox(structure: BorderBox, setting: Setting, path: RowPath): Built {
  const { look } = controlLook(structure, setting), base = part(structure, 0, setting, path), { fill } = look;
  const thickness = constant(setting, 'fractionRuleThickness'), pad = constant(setting, 'overbarVerticalGap') + thickness;
  const { hideTop, hideBottom, hideLeft, hideRight, strikeHorizontal, strikeVertical, strikeUp, strikeDown } = structure;
  const left = hideLeft ? 0 : pad, right = hideRight ? 0 : pad;
  const width = left + base.width + right, ascent = base.ascent + (hideTop ? 0 : pad), descent = base.descent + (hideBottom ? 0 : pad);
  const upright = { ...bar(thickness, ascent + descent, fill) }, across = bar(width, thickness, fill);
  const diagonal = (from: number, to: number): Part => {
    const path: PathCommand[] = [['M', 0, from], ['L', width, to]], item: PathItem = { type: 'path', path, stroke: { paint: fill, width: thickness } };
    return at({ width, ascent, descent, items: [item] });
  };
  return ordinary(assemble([
    at(base, left),
    ...(hideTop ? [] : [at(across, 0, thickness - ascent)]), ...(hideBottom ? [] : [at(across, 0, descent)]),
    ...(hideLeft ? [] : [at(upright, 0, descent)]), ...(hideRight ? [] : [at(upright, width - thickness, descent)]),
    ...(strikeHorizontal ? [at(across, 0, (descent - ascent + thickness) / 2)] : []), ...(strikeVertical ? [at(upright, (width - thickness) / 2, descent)] : []),
    ...(strikeUp ? [diagonal(descent, -ascent)] : []), ...(strikeDown ? [diagonal(-ascent, descent)] : []),
  ], { width, ascent, descent }));
}

// ---- phantoms ----

// Without what it shows; the caret can still be in it.
const unseen = ({ items: _, parts, ...box }: Box): Box => ({ ...box, ...(parts && { parts: parts.map((inner) => ({ ...inner, box: unseen(inner.box) })) }) });

function layPhantom(phantom: Phantom, setting: Setting, path: RowPath): Built {
  const own = argumentSize(phantom.base, setting), inner = [...path, 0], atoms = atomsOf(phantom.base, own, inner), box = join(atoms, own, inner);
  const { show = true, zeroWidth, zeroAscent, zeroDescent, transparent } = phantom, shown = show ? box : unseen(box);
  const sized: Box = { width: zeroWidth ? 0 : box.width, ascent: zeroAscent ? 0 : box.ascent, descent: zeroDescent ? 0 : box.descent, parts: [at(shown)] };
  return { box: sized, ...(transparent ? edgeClasses(atoms) : { left: 'ordinary', right: 'ordinary' }) };
}

export const isRelation = (character: string): boolean => classOf(character) === 'relation';
