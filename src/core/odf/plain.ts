// What text is like where nothing is said. It is needed where something holds for us that does not hold in OpenDocument: the
// styles of a text document for its shapes, or those of a master's outline for a subtitle.
import { entryOf } from '../entries.ts';
import { equal } from '../equal.ts';
import type { CharacterProps, ParagraphProps } from '../text/properties.ts';

// Where nothing is said
export const PLAIN: CharacterProps = {
  size: 12, bold: false, boldComplex: false, italic: false, italicComplex: false, underline: 'none', strike: 'none', color: { auto: true }, caps: 'none', script: 'normal', raise: 0, spacing: 0, scale: 1, kerning: 0,
  hidden: false, emboss: false, engrave: false, shadow: false, emphasis: 'none',
};
export const PLAIN_PARAGRAPH: ParagraphProps = {
  align: 'start', indentStart: 0, indentEnd: 0, indentFirst: 0, spaceBefore: 0, spaceAfter: 0, lineSpacing: { multiple: 1 }, contextualSpacing: false, keepWithNext: false, keepLines: false, pageBreakBefore: false,
  widowControl: false, suppressLineNumbers: false, outlineLevel: 9,
};
// In shapes no words are divided. In text documents that is up to the settings.
export const PLAIN_SHAPE_PARAGRAPH: ParagraphProps = { ...PLAIN_PARAGRAPH, suppressHyphens: true };

type Values = Readonly<Record<string, unknown>>;
const pick = <T extends object>(props: T, keep: (key: string, value: unknown) => boolean): T => Object.fromEntries(Object.entries(props).filter(([key, value]) => keep(key, value))) as T;

// What takes back the things that are said below, where they are not the default anyway.
export const takenBack = <T extends object>(below: T, defaults: T): T => pick(defaults, (key, value) => value !== undefined && entryOf(below as Values, key) !== undefined && !equal(entryOf(below as Values, key), value));

// What is not so already. Of fonts, those for the scripts that have another one.
export function beyond<T extends object>(props: T, below: T): T {
  const found = pick(props, (key, value) => key === 'style' || !equal(value, entryOf(below as Values, key))), { font } = found as Values, there = (below as Values)['font'];
  if (!font || !there) return found;
  const faces = pick(font, (script, face) => face !== entryOf(there as Values, script));
  return Object.keys(faces).length ? { ...found, font: faces } : pick(found, (key) => key !== 'font');
}
