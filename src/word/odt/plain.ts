// Text in shapes. LibreOffice draws it as its drawing application does: the defaults of the document hold for it, but none
// of its styles, not even the usual one, and what a style says is given by hand. In Word, styles hold there as everywhere.
import { equal } from '../../core/equal.ts';
import type { CharacterProps, ParagraphProps } from '../../core/text/properties.ts';

// Where nothing is said
export const PLAIN: CharacterProps = {
  size: 12, bold: false, boldComplex: false, italic: false, italicComplex: false, underline: 'none', strike: 'none', color: { auto: true }, caps: 'none', script: 'normal', raise: 0, spacing: 0, scale: 1, kerning: 0,
  hidden: false, emboss: false, engrave: false, shadow: false, emphasis: 'none',
};
export const PLAIN_PARAGRAPH: ParagraphProps = {
  align: 'start', indentStart: 0, indentEnd: 0, indentFirst: 0, spaceBefore: 0, spaceAfter: 0, lineSpacing: { multiple: 1 }, contextualSpacing: false, keepWithNext: false, keepLines: false, pageBreakBefore: false,
  widowControl: false, suppressLineNumbers: false, outlineLevel: 9,
};

type Values = Readonly<Record<string, unknown>>;
const pick = <T extends object>(props: T, keep: (key: string, value: unknown) => boolean): T => Object.fromEntries(Object.entries(props).filter(([key, value]) => keep(key, value))) as T;

// What takes back the things that are said below, where they are not the default anyway.
export const takenBack = <T extends object>(below: T, defaults: T): T => pick(defaults, (key, value) => value !== undefined && (below as Values)[key] !== undefined && !equal((below as Values)[key], value));

// What is not so already.
export const beyond = <T extends object>(props: T, below: T): T => pick(props, (key, value) => key === 'style' || !equal(value, (below as Values)[key]));
