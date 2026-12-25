// The fields that say something about the page they are on. All others show the result they were saved with.
import { asNumberFormat } from '../fields/pictures.ts';
import type { PageFacts } from './format.ts';

export const fieldName = (instruction: string): string => /^\s*([^\s\\"]+)/.exec(instruction)?.[1]?.toUpperCase() ?? '';

// Undefined for other fields, and as long as the answer is not known.
export function pageField(instruction: string, facts: PageFacts): string | undefined {
  switch (fieldName(instruction)) {
    case 'PAGE': return formatted(instruction, facts.number.value, facts.number.text);
    case 'NUMPAGES': return formatted(instruction, facts.pages);
    case 'SECTION': return formatted(instruction, facts.section);
    case 'SECTIONPAGES': return formatted(instruction, facts.sectionPages);
    case 'STYLEREF': {
      const [, quoted, bare] = /^\s*\S+\s+(?:"([^"]*)"|([^\s\\]+))/.exec(instruction) ?? [], style = quoted ?? bare;
      return style === undefined ? undefined : facts.styled?.(style, /\\l\b/.test(instruction), /\\[nrws]\b/.test(instruction));
    }
    default: return undefined;
  }
}

function formatted(instruction: string, value: number | undefined, plain = value === undefined ? undefined
  : String(value)): string | undefined {
  if (value === undefined) return undefined;
  for (const [, name] of instruction.matchAll(/\\\*\s*"?(\w+)/g)) {
    const text = asNumberFormat(value, name!, { language: '' });
    if (text !== undefined) return text;
  }
  return plain;
}
