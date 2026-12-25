// The fields that say something about the page they are on. All others show the result they were saved with.
import { formatNumber } from '../resolve/index.ts';
import type { PageFacts } from './format.ts';

export const fieldName = (instruction: string): string => /^\s*([^\s\\"]+)/.exec(instruction)?.[1]?.toUpperCase() ?? '';

// Undefined for other fields, and as long as the answer is not known.
export function pageField(instruction: string, facts: PageFacts): string | undefined {
  switch (fieldName(instruction)) {
    case 'PAGE': return formatted(instruction, facts.number.value, facts.number.text);
    case 'NUMPAGES': return formatted(instruction, facts.pages);
    case 'SECTION': return formatted(instruction, facts.section);
    case 'SECTIONPAGES': return formatted(instruction, facts.sectionPages);
    default: return undefined;
  }
}

const FORMATS: Readonly<Record<string, string>> = {
  arabic: 'decimal', roman: 'lowerRoman', ROMAN: 'upperRoman', Roman: 'upperRoman', alphabetic: 'lowerLetter', ALPHABETIC: 'upperLetter', Alphabetic: 'upperLetter',
  Ordinal: 'ordinal', ordinal: 'ordinal', CardText: 'cardinalText', Cardtext: 'cardinalText', OrdText: 'ordinalText', Ordtext: 'ordinalText', Hex: 'hex', ArabicDash: 'numberInDash',
};

function formatted(instruction: string, value: number | undefined, plain = value === undefined ? undefined : String(value)): string | undefined {
  if (value === undefined) return undefined;
  for (const [, name] of instruction.matchAll(/\\\*\s*"?(\w+)/g)) {
    const format = FORMATS[name!] ?? (name === 'Arabic' ? 'decimal' : undefined);
    if (format) return formatNumber(value, format);
  }
  return plain;
}
