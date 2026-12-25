// Values as DrawingML writes them in attributes, and back. What is absent or makes no sense is undefined, so that it
// falls to the default. Lengths are EMU in the file, or a number with its unit ("1.5in", in strict files); fractions are
// thousandths of a percent, or "50%"; angles are 60,000ths of a degree.
import { entryOf } from '../../entries.ts';
import { emu, fromEmu, parseLength } from '../../units.ts';
import type { XmlElement } from '../../package/xml.ts';
import { isEmpty } from '../../text/text.ts';

type Text = string | undefined;

export function number(text: Text): number | undefined {
  if (text === undefined || text.trim() === '') return undefined;
  const value = Number(text);
  return Number.isFinite(value) ? value : undefined;
}

export const bool = (text: Text): boolean | undefined => (text === undefined ? undefined : text === '1' || text === 'true' || text === 'on' || text === 't');

export function length(text: Text): number | undefined {
  const value = number(text);
  return value === undefined ? parseLength(text) : emu(value);
}

export function fraction(text: Text): number | undefined {
  if (text?.endsWith('%')) {
    const percent = number(text.slice(0, -1));
    return percent === undefined ? undefined : percent / 100;
  }
  const value = number(text);
  return value === undefined ? undefined : value / 100_000;
}

export function angle(text: Text): number | undefined {
  const value = number(text);
  return value === undefined ? undefined : value / 60_000;
}

export function hundredths(text: Text): number | undefined { // of a point: sizes and spacing of text
  const value = number(text);
  return value === undefined ? parseLength(text) : value / 100;
}

type Value = number | undefined;
const written = (convert: (value: number) => number) => (value: Value): number | undefined =>
  value === undefined || !Number.isFinite(value) ? undefined : convert(value) || 0; // never -0

export const toLength = written(fromEmu);
export const toFraction = written((value) => Math.round(value * 100_000));
export const toAngle = written((value) => Math.round(value * 60_000));
export const toHundredths = written((value) => Math.round(value * 100));

// The file's words for something and the model's, both ways.
export interface Words<W extends string> {
  read(word: Text): W | undefined;
  write(word: W | undefined): string | undefined;
}

export function words<const T extends Readonly<Record<string, string>>>(table: T): Words<T[keyof T]> {
  type Word = T[keyof T];
  const back = new Map(Object.entries(table).map(([theirs, ours]) => [ours, theirs]).reverse() as [Word, string][]);
  return {
    read: (word) => (word === undefined ? undefined : entryOf(table, word) as Word | undefined),
    write: (word) => (word === undefined ? undefined : back.get(word)),
  };
}

export const localName = (element: XmlElement): string => element.name.slice(element.name.indexOf(':') + 1);

// An object without the properties that are undefined.
export function defined<T extends object>(object: { [K in keyof T]: T[K] | undefined }): T {
  const result: Record<string, unknown> = {};
  for (const key in object) if (object[key] !== undefined) result[key] = object[key];
  return result as T;
}

// Objects and lists that have something in them.
export const unlessEmpty = <T extends object>(value: T | undefined): T | undefined => (value && !isEmpty(value) ? value : undefined);

// The declarations of namespaces this library does not know, which stay on the element they were on.
export const attributesOfNamespaces = (element: XmlElement): Record<string, string> =>
  Object.fromEntries(Object.entries(element.attributes).filter(([name]) => name.startsWith('xmlns')));
