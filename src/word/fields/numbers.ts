// The number of a paragraph as a reference gives it (REF \n \r \w, STYLEREF): with as much of the paragraphs it is under as
// is asked for. As Word 365 does it, which is not quite as it is documented.
import { entryOf } from '../../core/entries.ts';
import type { WordDocument } from '../model.ts';
import { writeLabel, type Label } from '../resolve/numbering.ts';
import type { ParagraphPlace, Survey } from './survey.ts';

export type Context = 'own' | 'relative' | 'full';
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
  if (!label) return '0';
  const known = new Set(context === 'relative' && from ? lineOf(nearest(document, survey, label, from)) : []), labels: Label[] = [label];
  if (context !== 'own') {
    // 2.01 has the 2 it is under in itself, and is never cut.
    let covered = topOf(label);
    for (const above of lineOf(label.under)) {
      if (known.has(above)) break;
      if (above.numbers.length <= covered) [covered] = [topOf(above), labels.unshift(above)];
    }
  }
  const text = labels.map((each) => writeLabel(document, each, !digitsOnly ? undefined : each.level.format === 'bullet' ? '' : each.level.text.replace(/\p{L}+\s*/gu, ''))).reduce((before, own) =>
    // 1. and a. are 1.a, but 1. and (a) are 1(a).
    (separator !== undefined || !/^[\p{L}\p{N}]/u.test(own) ? before.replace(/(?<!\.)\.+$/, '') : before) + (separator ?? '') + own);
  return text.replace(/(?<![.\s])[.\s]+$/, '').trim() || '0';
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
