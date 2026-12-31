// Any paragraph in any width: whatever is in it, no text is lost, lines follow each other, a caret finds its way back,
// and laying out ends.
import { expect, test } from 'vitest';
import { dice, pick, type Dice } from '../../../../test/dice.ts';
import { fixedFonts } from '../../fonts/fixed-fonts.ts';
import { solid } from '../../paint/scene.ts';
import { caretAt, layoutParagraph, moveVisually, nextLetter, offsetAt, paintLines, selectionRects, type LayoutInline,
  type LayoutOptions,
  type LayoutParagraph, type LineRegion, type TextStyle } from '../layout.ts';
import { measureParagraph } from './paragraph.ts';

const RUNS = Number(process.env['FUZZ'] ?? 400), FIRST = Number(process.env['SEED'] ?? 1);
const fonts = fixedFonts();
const WORDS = ['a', 'word', 'hyphen-ated', 'in\u00advis\u00adible', 'no\u00a0break', 'averyverylongwordthatfitsnowhere', '12.5',
  '(x)', '“q”',
  'שלום', 'العربية', '12', '日本語', '「中」、', '한국어', 'ไทย', 'e\u0301', '👍🏽', '\u200b', '\u200d', '\ufeff', 'क्षत्रि'];
const GAPS = [' ', ' ', ' ', '  ', '', '\t', '\n', '\f', '\x0e', '\u3000', ' \t '];
const ALIGN = ['start', 'end', 'left', 'right', 'center', 'justify', 'distribute'] as const;
const base: TextStyle = { font: { latin: 'Test' }, size: 10, fill: solid([0, 0, 0, 1]) };

const maybe = <T>(roll: Dice, value: () => T): T | undefined => (roll(3) === 0 ? value() : undefined);
const styleOf = (roll: Dice): TextStyle => ({
  ...base, size: pick(roll, [8, 10, 10, 10, 20]), ...(maybe(roll, () => ({ spacing: pick(roll, [-0.5, 0.5, 3]) }))),
  ...maybe(roll, () => ({ scale: pick(roll, [0.5, 2]) })), ...maybe(roll, () => ({ caps: pick(roll, ['small', 'all'] as const) })),
  ...maybe(roll, () => ({ shift: { raise: pick(roll, [-3, 4]), scale: 0.6 } })), ...maybe(roll, () => ({ rtl: true })),
  ...maybe(roll, () => ({ underline: { style: 'single' as const } })),
});
const textOf = (roll: Dice): string => Array.from({ length: roll(8) }, () => pick(roll, WORDS) + pick(roll, GAPS)).join('');
function inlineOf(roll: Dice): LayoutInline {
  const style = styleOf(roll), embed = { type: 'bookmark' } as never;
  switch (roll(10)) {
    case 0: return { embed, style };
    case 1: return { embed, style, width: pick(roll, [0, 15, 400]), ascent: pick(roll, [5, 60]), descent: 2 };
    case 2: return { embed, style, shows: pick(roll, ['12', 'a field', 'שלום']) };
    case 3: return { embed, style, tab: { at: pick(roll, [0, 50, 300]), align: pick(roll, ['start', 'center', 'end']) } };
    case 4: return { text: textOf(roll), style, hidden: true };
    case 5: {
      const pieces = Array.from({ length: 1 + roll(5) }, (_, i) => ({ width: pick(roll, [5, 30, 90]), ascent: 8, descent: 2, gap: i && roll(3),
        ...maybe(roll, () => ({ breaks: true })) }));
      return { embed, style, width: 300, ascent: 8, descent: 2, pieces, ...maybe(roll, () => ({ rtl: true })) };
    }
    default: return { text: textOf(roll), style };
  }
}
const paragraphOf = (roll: Dice): LayoutParagraph => ({
  inlines: Array.from({ length: roll(6) }, () => inlineOf(roll)), mark: base, align: pick(roll, ALIGN), rtl: roll(3) === 0,
  indentStart: pick(roll, [0, 0, 20, -10]), indentEnd: pick(roll, [0, 0, 15, -5]), indentFirst: pick(roll, [0, 0, 18, -18]),
  ...maybe(roll, () => ({ tabs: [{ at: 40 }, { at: 90, align: 'center' as const },
    { at: 130, align: 'end' as const, leader: 'dot' as const }] })),
  ...maybe(roll, () => ({ label: { text: '1.', style: base, follow: pick(roll, ['tab', 'space', 'nothing'] as const) } })),
  ...maybe(roll, () => ({ lineSpacing: pick(roll, [{ multiple: 1.5 }, { atLeast: 14 }, { exactly: 9 }]) })),
  ...maybe(roll, () => ({ wordWrap: false })),
  ...maybe(roll, () => ({ hangingPunctuation: true, compressPunctuation: true, autoSpaceLatin: true, autoSpaceNumbers: true })),
  ...maybe(roll, () => ({ hyphenate: (word: string) => Array.from({ length: Math.max(0, word.length - 3) }, (_, i) => i + 2) })),
  ...(roll(8) === 0 && { wrap: false }),
  ...maybe(roll, () => ({ compatibility: { lineHeight: pick(roll, ['word', 'slides', 'cells'] as const),
    shrinkSpaces: roll(2) === 0,
    tabsPastMargin: roll(2) === 0, expandBrokenLines: roll(2) === 0, trailingSpaces: pick(roll, ['hang', 'count'] as const) } })),
});
// Something floats in the middle, or takes the whole width for a while.
const region = (width: number): LineRegion => (top, height) => (top + height > 20 && top < 45
  ? { spans: width > 60 ? [{ x: 0, width: width / 2 - 10 }, { x: width / 2 + 10, width: width / 2 - 10 }] : [], next: 45 }
  : { spans: [{ x: 0, width }] });

function problems(paragraph: LayoutParagraph, options: LayoutOptions): string[] {
  const found: string[] = [], layout = layoutParagraph(paragraph, options), { lines } = layout;
  const length = paragraph.inlines.reduce((sum, inline) => sum + ('text' in inline ? inline.text.length : 1), 0);
  if (lines[0]!.start !== 0 || lines.at(-1)!.end !== length)
    found.push(`covers ${lines[0]!.start} to ${lines.at(-1)!.end} of ${length}`);
  for (const [i, line] of lines.entries()) {
    const before = lines[i - 1];
    if (before && before.end !== line.start) found.push(`line ${i} starts at ${line.start}, the one before ends at ${before.end}`);
    if (before && line.top < before.top + before.height - 0.01) found.push(`line ${i} is over the one before`);
    if (i && line.start === line.end && !before!.ends) found.push(`line ${i} is empty`);
    if (![line.x, line.width, line.top, line.height, line.baseline].every(Number.isFinite)) found.push(`line ${i} is nowhere`);
    let at = line.start;
    for (const { kind, start, end, x, width } of line.fragments.toSorted((a, b) => a.start - b.start || a.end - b.end)) {
      if (![x, width].every(Number.isFinite) || width < -0.01) found.push(`a fragment at ${start} is ${width} wide at ${x}`);
      if (kind === 'label' || start === end) continue;
      if (start !== at) found.push(`line ${i} has nothing from ${at} to ${start}`);
      at = end;
    }
    const isTight = paragraph.compressPunctuation || paragraph.inlines.some(({ style: { spacing = 0 } }) => spacing < 0);
    for (const [j, { x, width, start, hangs }] of line.fragments.entries()) {
      if (hangs && options.region) continue; // under the text behind what floats, see below
      const next = line.fragments.slice(j + 1).find((other) => other.width > 0);
      if (!isTight && next && next.x < x + width - 0.01)
        found.push(`line ${i} has ${next.start} at ${next.x} over ${start}, which ends at ${x + width}`);
    }
    if (at !== line.end) found.push(`line ${i} has nothing from ${at} to its end, ${line.end}`);
  }
  const all = paragraph.inlines.map((inline) => ('text' in inline ? inline.text : '\ufffc')).join('');
  for (let offset = 0, next = 0; offset <= length; offset = next) {
    next = offset < length ? nextLetter(all, offset) : length + 1;
    for (const side of [-1, 1] as const) {
      const caret = caretAt(layout, offset, fonts, side);
      if (![caret.x, caret.y, caret.height].every(Number.isFinite)) { found.push(`no caret at ${offset}`); continue; }
      const back = offsetAt(layout, caret.x, lines[caret.line]!.top + 0.001, fonts),
        again = caretAt(layout, back.offset, fonts, back.side);
      // Beside text of the other direction there may be the inner edge of an object in pieces, where the caret never is.
      const { fragments } = lines[caret.line]!, isInner = fragments.some(({ start, end }) => !Number.isInteger(start + end))
        && new Set(fragments.map(({ rtl = false }) => rtl)).size > 1;
      // And spaces that hang out of what is before something that floats may reach under the text behind it, which is what one meets.
      const isUnder = fragments.some(({ hangs, start, end }) => hangs && start <= offset && offset <= end)
        && fragments.some(({ hangs, x, width }) => !hangs && x < caret.x && caret.x < x + width);
      if (!paragraph.compressPunctuation && !isInner && !isUnder && Math.abs(again.x - caret.x) > 0.02)
        found.push(`the caret at ${offset} (${side}), at ${caret.x}, is found at ${back.offset} (${back.side}), at ${again.x}`);
    }
  }
  for (const { x, y, width, height } of selectionRects(layout, 0, length, fonts))
    if (![x, y, width, height].every(Number.isFinite) || width < 0) found.push('a bad selection');
  paintLines(layout, 0, 0);
  for (const line of lines.slice(1)) { // the rest of it as on the next page
    if (options.region) break;
    const rest = layoutParagraph(paragraph, { ...options, from: line.start }).lines.map(({ start }) => start);
    if (rest.join() !== lines.filter(({ start }) => start >= line.start).map(({ start }) => start).join())
      found.push(`from ${line.start} it is broken at ${rest.join()}`);
  }
  let point: ReturnType<typeof moveVisually> = { offset: 0, side: 1 }, steps = 0; // on through the text, to its end
  while (point && steps++ <= 2 * length + 5) point = moveVisually(layout, point, paragraph.rtl ? 'left' : 'right', fonts);
  if (point) found.push('the caret goes around in circles');
  return found;
}

test('size formulas break the same lines as painted labels', () => {
  for (let seed = FIRST; seed < FIRST + RUNS; seed++) {
    const roll = dice(seed), input = paragraphOf(roll);
    const paragraph: LayoutParagraph = { ...input, compatibility: { ...input.compatibility, lineHeight: 'visio' } };
    const options: LayoutOptions = { fonts, width: pick(roll, [1, 5, 30, 80, 150, 300]), ...(roll(2) && { vertical: 'eastAsian' as const }) };
    const { width, height } = layoutParagraph(paragraph, options);
    expect(measureParagraph(paragraph, options), `seed ${seed}`).toEqual({ width, height });
  }
}, 20_000 + 10 * RUNS);

test('any paragraph in any width', () => {
  const failures: string[] = [];
  for (let seed = FIRST; seed < FIRST + RUNS; seed++) {
    const roll = dice(seed), paragraph = paragraphOf(roll), width = pick(roll, [0, 5, 30, 80, 150, 300]);
    const options: LayoutOptions = { fonts, width, ...(roll(3) === 0 && { region: region(width) }) };
    let found: string[];
    try { found = problems(paragraph, options); } catch (error) { found = [String(error)]; }
    const text = paragraph.inlines.map((inline) => ('text' in inline ? inline.text : '\ufffc')).join('|');
    const where = `seed ${seed}, width ${width}${options.region ? ' with a region' : ''}`;
    if (found.length) failures.push(`${where}: ${JSON.stringify(text)}\n${found.slice(0, 3).join('\n')}`);
  }
  expect(failures.length, failures.slice(0, 8).join('\n\n')).toBe(0);
}, 60_000 + 20 * RUNS);
