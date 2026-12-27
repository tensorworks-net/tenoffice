// What may be typed into cells: x:dataValidations, and x14:dataValidations for those whose lists are on other sheets.
import type { Warning } from '../../core/document/document.ts';
import { attribute, child, elements, textContent, xml, type XmlElement } from '../../core/package/xml.ts';
import type { Validation } from '../model.ts';
import { asFormula, listItems, listOf, literalList } from '../validation-list.ts';
import { COMPARISONS } from './conditions.ts';
import { flag, plain, readFields, refs, text, textElement, unescape, unless, words, writeFields, type Fields } from './fields.ts';
import { readFormula, writeFormula } from './formula.ts';

export const VALIDATIONS = '{CCE6A557-97BC-4b89-ADB6-D9C93CAAB3DF}';

const TITLE = 32, MESSAGE = 255;            // characters

const RULE: Fields<Validation> = {
  type: ['type', words(['any', 'whole', 'decimal', 'list', 'date', 'time', 'textLength', 'custom'], { any: 'none' })],
  operator: ['operator', unless(COMPARISONS, 'between')],
  allowBlank: ['allowBlank', flag],
  dropdown: [
    'showDropDown',
    { read: (value) => (value === '1' || value === 'true' ? false : undefined), write: (shows) => (shows ? undefined : '1') },
  ], // it says the opposite of its name
  ime: ['imeMode', unless(plain, 'noControl')],
};
const ERROR: Fields<NonNullable<Validation['error']>> = {
  style: ['errorStyle', unless(words(['stop', 'warning', 'information']), 'stop')],
  show: ['showErrorMessage', flag],
  title: ['errorTitle', text],
  message: ['error', text],
};
const PROMPT: Fields<NonNullable<Validation['prompt']>> = {
  show: ['showInputMessage', flag],
  title: ['promptTitle', text],
  message: ['prompt', text],
};

export function readValidations(sheet: XmlElement, extension: XmlElement | undefined): Validation[] {
  const read = (element: XmlElement, ranges: string, formulas: readonly (XmlElement | undefined)[]): Validation => {
    const error = readFields(element, ERROR), prompt = readFields(element, PROMPT);
    return {
      type: 'any',
      ...readFields(element, RULE),
      ranges,
      formulas: formulas.flatMap((formula) => {
        const source = unescape(textContent(formula));
        return source ? [readFormula(source)] : [];
      }),
      ...(Object.keys(error).length && { error }),
      ...(Object.keys(prompt).length && { prompt }),
    };
  };
  return [
    ...[...elements(child(sheet, 'x:dataValidations'), 'x:dataValidation')].map((element) => {
      const alternate = child(element, 'mc:AlternateContent');
      const source = child(alternate, 'mc:Fallback') ?? element;
      const validation = read(element, refs.read(attribute(element, 'sqref') ?? ''), [child(source, 'x:formula1'), child(source, 'x:formula2')]);
      if (validation.type === 'list') {
        for (const choice of elements(alternate, 'mc:Choice')) {
          const list = child(choice, 'x12ac:list');
          if (list) return { ...validation, formulas: [listOf(listItems(unescape(textContent(list))))] };
        }
      }
      return validation;
    }),
    ...[...elements(child(extension, 'x14:dataValidations'), 'x14:dataValidation')].map((element) =>
      read(element, refs.read(textContent(child(element, 'xm:sqref')).trim()), [
        child(element, 'x14:formula1', 'xm:f'),
        child(element, 'x14:formula2', 'xm:f'),
      ]),
    ),
  ].filter(({ ranges }) => ranges);
}

// Excel stores the CSV spelling separately when a choice has a comma. Older
// readers get a single string in which all commas count as separators.
function firstFormula(type: Validation['type'], formula: string): XmlElement {
  const list = type === 'list' && literalList(formula);
  if (!list || !list.csv) return textElement('x:formula1', formula);
  return xml('mc:AlternateContent', null,
    xml('mc:Choice', { Requires: 'x12ac' }, textElement('x12ac:list', list.csv)),
    xml('mc:Fallback', null, textElement('x:formula1', asFormula(list.items.join(',')))),
  );
}

// Excel since 2010 takes formulas about other sheets here as well, so the extension is not needed for writing.
export function writeValidations(
  validations: readonly Validation[] = [],
  warn: (warning: Warning) => void = () => {},
): XmlElement | undefined {
  if (!validations.length) return undefined;
  // Excel repairs a file, which is to say that it leaves out all of this, if a text is longer than its dialog takes
  const cut = <T extends { readonly title?: string; readonly message?: string }>(box: T, { ranges }: Validation): T => {
    const { title = '', message = '' } = box;
    if (title.length <= TITLE && message.length <= MESSAGE) return box;
    warn({
      message: `The text that ${ranges} shows was cut: Excel has room for ${TITLE} characters in its title, and for ${MESSAGE} below`,
    });
    return { ...box, ...(title && { title: title.slice(0, TITLE) }), ...(message && { message: message.slice(0, MESSAGE) }) };
  };
  return xml(
    'x:dataValidations',
    { count: validations.length },
    validations.map((validation) => {
      const { ranges, formulas, error, prompt, type } = validation,
        [first, second] = formulas.map((formula) => writeFormula(formula));
      return xml(
        'x:dataValidation',
        {
          ...writeFields(validation, RULE),
          ...(type === 'any' && { type: undefined }),
          ...(error && writeFields(cut(error, validation), ERROR)),
          ...(prompt && writeFields(cut(prompt, validation), PROMPT)),
          sqref: refs.write(ranges),
        },
        first !== undefined && firstFormula(type, first),
        second !== undefined && textElement('x:formula2', second),
      );
    }),
  );
}
