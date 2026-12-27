// The number of a paragraph as a reference gives it (REF \n \r \w, STYLEREF): with as much of the paragraphs it is under as
// is asked for. As Word 365 does it, which is not quite as it is documented.
import { entryOf } from '../../core/entries.ts';
import type { WordDocument } from '../model.ts';
import { writeLabel, type Label } from '../resolve/numbering.ts';
import type { ParagraphPlace, Survey } from './survey.ts';

export type Context = 'own' | 'relative' | 'full' | 'plain';
export const CONTEXTS: Readonly<Record<string, Context>> = { n: 'own', r: 'relative', w: 'full' };

interface NumberOptions {
  readonly from?: ParagraphPlace;          // 'relative' to this one: (b) from 2.01(a) if the number is 2.01(b)
  readonly separator?: string | undefined; // between the labels
  readonly digitsOnly?: boolean;           // 'Article 4.1' as '4.1'
}

// '0' for a paragraph without a number.
export function paragraphNumber(document: WordDocument, survey: Survey, place: ParagraphPlace, context: Context, { from, separator, digitsOnly }: NumberOptions = {}): string {
  let to = place;
  while (to.paragraph.mark?.deleted && survey.paragraphs[to.order + 1]?.text === to.text) to = survey.paragraphs[to.order + 1]!; // of which it is a part
  const { label } = to;
  const known = context === 'relative' && from && label ? nearest(document, survey, label, from) : undefined;
  return labelReference(document, label, context, digitsOnly, separator, known);
}

// Header references have a label from the current page, with no enclosing list of their own.
export function labelReference(document: WordDocument, label: Label | undefined, context: Context,
  digitsOnly = false, separator?: string, nearestLabel?: Label): string {
  if (!label) return '0';
  // When the target is a fixed label (usually a bullet), Word uses the full context
  // with zeroes for the levels above, even from a sibling in the same list.
  const fixed = !/%[1-9]/.test(label.level.text);
  const labels: Label[] = [label];
  if (context === 'full' || context === 'relative') {
    const known = new Set(fixed ? [] : lineOf(nearestLabel));
    // 2.01 has the 2 it is under in itself, and is never cut.
    let covered = topOf(label);
    for (const above of lineOf(label.under)) {
      if (known.has(above)) break;
      if (above.numbers.length <= covered) [covered] = [topOf(above), labels.unshift(above)];
    }
  }
  // Word keeps the punctuation of each level, including before a bullet and before a \d
  // delimiter. It drops one period just before a parenthesized level and one at the end.
  const between = separator === '' ? ' ' : separator ?? '';
  const text = labels.map((each) => {
    // \t keeps number placeholders (including letters and Roman numerals) and numbering punctuation.
    let pattern = digitsOnly ? each.level.text.match(/%[1-9]|[.,:;(){}[\]\/\\|–—-]/g)?.join('') ?? '' : each.level.text;
    if (context === 'plain') {
      // STYLEREF \s keeps everything between the first and last number, without their prefix or suffix.
      const places = [...pattern.matchAll(/%[1-9]/g)];
      pattern = places.length ? pattern.slice(places[0]!.index, places.at(-1)!.index + 2) : '';
    }
    const source = fixed ? { ...each, numbers: each.numbers.map(() => 0) } : each;
    return writeLabel(document, source, pattern, true);
  }).reduce((before, own) => {
    const prefix = before + between;
    return (own.startsWith('(') ? prefix.replace(/\.$/, '') : prefix) + own;
  });
  return text.replace(/\.$/, '') || '0';
}

// A label and those it is under.
function* lineOf(label: Label | undefined): Generator<Label> {
  for (let own = label; own; own = own.under) yield own;
}

// How many levels above are not in the label itself.
const topOf = ({ level, numbers }: Label): number => Math.min(numbers.length, ...[...level.text.matchAll(/%([1-9])/g)].map(([, number]) => Number(number))) - 1;

// Text that is not in the list itself is where the last paragraph of the list before it is.
function nearest({ lists }: WordDocument, { paragraphs }: Survey, { list }: Label, from: ParagraphPlace): Label | undefined {
  for (let { order } = from; order >= 0; order--) {
    const { label } = paragraphs[order]!;
    if (label && entryOf(lists, label.list)?.definition === entryOf(lists, list)?.definition) return label;
  }
  return undefined;
}
