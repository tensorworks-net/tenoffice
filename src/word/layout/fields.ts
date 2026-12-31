// Fields that Word updates for printing, with the result saved in the file where a value is unknown.
import type { PageEnvironment } from '../../core/paint/pages.ts';
import { pageValue } from '../fields/context.ts';
import { fieldName, parseInstruction, quotedText } from '../fields/instruction.ts';
import { changeCase, format, moment } from '../fields/pictures.ts';
import type { PageFacts } from './format.ts';

// Undefined for other fields, and as long as the answer is not known.
export function pageField(name: string, instruction: string, facts: PageFacts, { fileName, now }: Pick<PageEnvironment, 'fileName' | 'now'>,
  language = 'en-US', number = facts.number): string | undefined {
  switch (name) {
    case 'FILENAME': {
      // Word 2021 updates it only in headers and footers. A different text size there can move the page breaks.
      if (!facts.styled || !fileName) return undefined;
      const { switches, formats } = parseInstruction(instruction);
      return changeCase(switches.has('p') ? fileName : fileName.split(/[\\/]/).at(-1)!, formats);
    }
    case 'DATE': case 'TIME': {
      if (!now) return undefined;
      const field = parseInstruction(instruction), locale = { language, decimal: '.', group: ',' };
      const value = moment(now, name === 'DATE' ? 'day' : 'time', field.switches, locale);
      return value === undefined ? undefined : format(value, field, locale);
    }
    case 'PAGE': return formatted(instruction, language, number.value, number.text);
    case 'NUMPAGES': return formatted(instruction, language, facts.pages);
    case 'SECTION': return formatted(instruction, language, facts.section);
    case 'SECTIONPAGES': return formatted(instruction, language, facts.sectionPages);
    case 'QUOTE': {
      let complete = true;
      const quote = parseInstruction(instruction, (code, old) => {
        const value = fieldName(code) === 'STYLEREF' ? styleReference(code, facts) : undefined;
        if (value === undefined) complete = false;
        return value ?? old;
      });
      return complete ? format(quotedText(quote), quote, { language, decimal: '.', group: ',' }) : undefined;
    }
    case 'STYLEREF': return styleReference(instruction, facts);
    default: return undefined;
  }
}

function styleReference(instruction: string, facts: PageFacts): string | undefined {
  const { arguments: [style], switches } = parseInstruction(instruction);
  const scope = switches.has('r') || switches.has('w') ? 'full' : switches.has('s') ? 'plain' : undefined;
  return style === undefined ? undefined : facts.styled?.({
    style, last: switches.has('l'), number: !!scope || switches.has('n'),
    ...(scope && { scope }), ...(switches.has('t') && { digitsOnly: true }),
  });
}

function formatted(instruction: string, language: string, value: number | undefined, text = String(value)): string | undefined {
  if (value === undefined) return undefined;
  if (!instruction.includes('\\')) return text;
  const code = parseInstruction(instruction);
  return format(pageValue(code, { value, text }), code, { language, decimal: '.', group: ',' });
}
